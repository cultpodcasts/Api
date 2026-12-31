import { Auth0ActionContext } from "./Auth0ActionContext";
import { Auth0JwtPayload } from "./Auth0JwtPayload";
import { mcpReadRefusal } from "./mcpReadAccess";
import { isSupervisedRead } from "./mcpSupervisedSignIn";
import { isMcpRateLimited, MCP_RATE_LIMIT_PERIOD_SECONDS, MCP_RATE_LIMITED_MESSAGE } from "./mcpRateLimit";

/**
 * Read-only search Worker lookups for the MCP read tools (cultpodcasts/Api#359). Each route refuses
 * unless the caller is the read:mcp M2M client or a person with use:mcp (see mcpReadAccess.ts) within its rate limit
 * (mcpRateLimit.ts), then relays the search
 * Worker's answer over the `SEARCH` service binding (status and JSON body, never cached).
 */

/** The MCP read routes' gate: who may read, then the read rate limit. */
export async function mcpReadRouteRefusal(c: Auth0ActionContext, admitted = false): Promise<Response | null> {
	const payload: Auth0JwtPayload | null = c.var.auth0("payload");
	const refusal = admitted ? null : mcpReadRefusal(payload);
	if (refusal) {
		return c.json({ error: refusal.message }, refusal.status);
	}
	if (await isMcpRateLimited(c.env, payload!, "read")) {
		return c.json({ error: MCP_RATE_LIMITED_MESSAGE }, 429, { "Retry-After": String(MCP_RATE_LIMIT_PERIOD_SECONDS) });
	}
	return null;
}

/** A supervised curator's sign-in is admitted to a route only for its own read tool's call (Api#569, Api#570). */
export function admitsSupervisedRead(c: Auth0ActionContext): boolean {
	return isSupervisedRead(c.req.raw, c.req.path, c.var.auth0("payload"));
}

export async function searchLookupRefusal(c: Auth0ActionContext, admitted = false): Promise<Response | null> {
	const refused = await mcpReadRouteRefusal(c, admitted);
	if (refused) return refused;
	if (!c.env.SEARCH) {
		return c.json({ error: { code: "ServiceUnavailable", message: "Search is temporarily unavailable." } }, 503);
	}
	return null;
}

async function relaySearchGet(c: Auth0ActionContext, upstreamPath: string): Promise<Response> {
	let upstream: Response;
	try {
		upstream = await c.env.SEARCH!.fetch(`https://search${upstreamPath}`, { method: "GET" });
	} catch {
		return c.json({ error: { code: "UpstreamSearchError", message: "Upstream search unavailable" } }, 502);
	}
	const body = await upstream.text();
	return new Response(body, {
		status: upstream.status,
		headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
	});
}

export const SEARCH_LOOKUP_SERVICES = ["spotify", "apple", "youtube"] as const;

export async function searchLookupEpisode(c: Auth0ActionContext): Promise<Response> {
	const refused = await searchLookupRefusal(c, admitsSupervisedRead(c));
	if (refused) return refused;
	const service = c.req.param("service") ?? "";
	const id = c.req.param("id") ?? "";
	return relaySearchGet(c, `/lookup/episode/${encodeURIComponent(service)}/${encodeURIComponent(id)}`);
}

export async function searchQueryDocs(c: Auth0ActionContext): Promise<Response> {
	const refused = await searchLookupRefusal(c, admitsSupervisedRead(c));
	if (refused) return refused;
	// The search Worker holds the parameter allow-list and refuses anything else.
	return relaySearchGet(c, `/query/docs${new URL(c.req.url).search}`);
}

export async function searchQueryCounts(c: Auth0ActionContext): Promise<Response> {
	const refused = await searchLookupRefusal(c);
	if (refused) return refused;
	return relaySearchGet(c, "/query/counts");
}

export async function searchDocById(c: Auth0ActionContext): Promise<Response> {
	const refused = await searchLookupRefusal(c, admitsSupervisedRead(c));
	if (refused) return refused;
	const id = c.req.param("id") ?? "";
	const series = new URL(c.req.url).searchParams.get("series");
	const qs = series !== null ? `?series=${encodeURIComponent(series)}` : "";
	return relaySearchGet(c, `/docs/${encodeURIComponent(id)}${qs}`);
}
