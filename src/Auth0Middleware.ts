import { parseJwt } from "@cfworker/jwt";
import { createMiddleware } from "hono/factory";
import { AppContext } from "./AppContext";
import { Auth0JwtPayload } from "./Auth0JwtPayload";
import { Context, Next } from "hono";
import { LogCollector } from "./LogCollector";
import { isMcpAudiencePath, mcpAudience } from "./mcpReadAccess";
import { isSupervisedDiscoveryRequest, isSupervisedMcpPerson, isSupervisedProposalRequest, MCP_SUPERVISED_PERMISSIONS } from "./mcpSupervisedSignIn";

/**
 * Query-string `access_token` is only for the discovery curation WebSocket upgrade
 * (`GET /discovery-curation/session/ws` with `Upgrade: websocket`). Browsers cannot set
 * `Authorization` on WS. `Upgrade` alone is client-spoofable and must not open the query
 * token on other Auth0 routes — tokens in query strings leak via logs/Referer.
 */
export function allowAccessTokenQuery(opts: {
	upgradeHeader?: string | null;
	path: string;
}): boolean {
	const isWsUpgrade = opts.upgradeHeader?.toLowerCase() === "websocket";
	const path = opts.path.split("?")[0] ?? opts.path;
	const isDiscoverySessionWs =
		path === "/discovery-curation/session/ws" ||
		path.endsWith("/discovery-curation/session/ws");
	return isWsUpgrade && isDiscoverySessionWs;
}

export const Auth0Middleware = createMiddleware<AppContext>(async (c: Context<AppContext, any, {}>, next: Next) => {
	const authorization = c.req.header("Authorization");
	const bearer = "Bearer ";
	const logCollector = new LogCollector();
	logCollector.collectRequest(c);
	logCollector.add({ route: "Auth0Middleware" });
	if (!c.env.auth0Issuer || !c.env.auth0Audience) {
		logCollector.emitError({ event: "auth0.not_configured", outcome: "error" });
		return new Response("Configure error (1)", { status: 500 });
	}
	c.set("auth0", (_payload) => { });
	const queryTokenAllowed = allowAccessTokenQuery({
		upgradeHeader: c.req.header("Upgrade"),
		path: c.req.path
	});
	const queryToken = queryTokenAllowed ? c.req.query("access_token") : undefined;
	const token =
		authorization && authorization.startsWith(bearer)
			? authorization.slice(bearer.length)
			: queryToken || undefined;
	if (token) {
		// A person's MCP-audience token (Api#416) is accepted ONLY on the MCP read paths; every other route validates the
		// Api audience alone, so an MCP token (which carries admin as a mirrored permission) cannot reach them.
		// A supervised curator's sign-in (Api#547) is also taken on the discovery routes, but only for the calls the
		// discovery tools make inside this Worker.
		const toolCall = isSupervisedDiscoveryRequest(c.req.raw, c.req.path) || isSupervisedProposalRequest(c.req.raw, c.req.path);
		const mcpAud = toolCall || isMcpAudiencePath(c.req.path) ? mcpAudience(c.env) : "";
		// parseJwt takes one audience, so the MCP audience is a second attempt, made only when the Api audience did not match.
		let result = await parseJwt(token, c.env.auth0Issuer, c.env.auth0Audience);
		let viaMcpAudience = false;
		if (!result.valid && mcpAud) {
			result = await parseJwt(token, c.env.auth0Issuer, mcpAud);
			viaMcpAudience = result.valid;
		}
		if (result.valid) {
			const claims = result.payload as Auth0JwtPayload;
			// An MCP-audience token must not satisfy any other route's permission check: hide its permissions/scope from
			// everything but the MCP gates, which read mcpPermissions (the supervised tool calls below are the one exception).
			const payload: Auth0JwtPayload = viaMcpAudience
				? { ...claims, mcpAudienceToken: true, mcpPermissions: Array.isArray(claims.permissions) ? claims.permissions : [], permissions: [], scope: "" }
				: claims;
			// For such a tool call, a supervised sign-in carries the two curating permissions and nothing else.
			const effective = viaMcpAudience && toolCall && isSupervisedMcpPerson(payload)
				? { ...payload, permissions: [...MCP_SUPERVISED_PERMISSIONS] }
				: payload;
			c.set("auth0", (_payload) => effective);
		} else {
			logCollector.emitError({ event: "auth0.jwt_invalid", outcome: "unauthorised" });
		}
	} else {
		logCollector.emitError({ event: "auth0.no_bearer", outcome: "unauthorised" });
	}
	await next();
});
