/**
 * The gate a machine writer route runs before Auth0 (cultpodcasts/RedditPodcastPoster#1918).
 * Only routes whose OpenAPI auth names an `entraRole` call it (openapiRouteFactory.ts), so an Entra
 * token is just an invalid Auth0 token everywhere else.
 */
import type { Context } from "hono";
import { claimsEntraIssuer, entraConfig, verifyEntraToken } from "./entraToken";
import type { EntraWriterRole } from "./entraWriterRoles";
import { LogCollector } from "./LogCollector";

const BEARER = "Bearer ";

/**
 * `"not_entra"`: no Entra config, or not a token from the configured tenant; Auth0 decides, as before.
 * A `Response`: 401 for an invalid Entra token, 403 for a valid one without `role`.
 * `allowConsole` also accepts a person's console token (entraToken.ts).
 * `"accepted"`: the request is this route's Entra writer. `auth0` is left with no payload, so the
 * token carries no Auth0 permission; the handler checks `entraWriterRole`.
 */
export async function authenticateEntraWriter(
	c: Context<any, any, any>,
	role: EntraWriterRole,
	{ allowConsole = false } = {}
): Promise<"not_entra" | "accepted" | Response> {
	const config = entraConfig(c.env);
	const authorization = c.req.header("Authorization");
	if (!config || !authorization?.startsWith(BEARER)) return "not_entra";
	const token = authorization.slice(BEARER.length);
	if (!claimsEntraIssuer(token, config)) return "not_entra";

	const result = await verifyEntraToken(token, config, { allowConsole });
	const log = new LogCollector();
	log.collectRequest(c as any);
	log.add({ route: "entraWriterAuth" });
	if (result.ok && result.roles.includes(role)) {
		c.set("auth0", () => undefined);
		c.set("entraWriterRole", role);
		// The only proof a write came in on Entra: the handler's own success line is the same for Auth0.
		log.addMessage(`role=${role} ${c.req.method} ${c.req.path}${result.isConsole ? " caller=console" : ""}`);
		log.emit({ event: "entra.accepted", outcome: "success" });
		return "accepted";
	}

	if (!result.ok) {
		log.addMessage(`reason=${result.reason}`);
		log.emitError({
			event: result.reason === "keys_unavailable" ? "entra.keys_unavailable" : "entra.jwt_invalid",
			outcome: "unauthorised",
			status: 401
		});
		return c.json({ error: "Unauthorised" }, 401);
	}
	log.addMessage(`reason=missing_role role=${role}`);
	log.emitError({ event: "entra.forbidden", outcome: "forbidden", status: 403 });
	return c.json({ error: "Forbidden" }, 403);
}
