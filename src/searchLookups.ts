import { Auth0ActionContext } from "./Auth0ActionContext";
import { Auth0JwtPayload } from "./Auth0JwtPayload";
import { mcpAudience, mcpReadRefusal } from "./mcpReadAccess";

/**
 * Read-only search Worker lookups for the MCP read tools (cultpodcasts/Api#359). Each route refuses
 * unless the caller is the read:mcp M2M client or a person with use:mcp (see mcpReadAccess.ts), then relays the search
 * Worker's answer over the `SEARCH` service binding (status and JSON body, never cached).
 */

export function searchLookupRefusal(c: Auth0ActionContext): Response | null {
	const payload: Auth0JwtPayload | null = c.var.auth0("payload");
	const refusal = mcpReadRefusal(payload, mcpAudience(c.env));
	if (refusal) {
		return c.json({ error: refusal.message }, refusal.status);
	}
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
	const refused = searchLookupRefusal(c);
	if (refused) return refused;
	const service = c.req.param("service") ?? "";
	const id = c.req.param("id") ?? "";
	return relaySearchGet(c, `/lookup/episode/${encodeURIComponent(service)}/${encodeURIComponent(id)}`);
}

export async function searchDocById(c: Auth0ActionContext): Promise<Response> {
	const refused = searchLookupRefusal(c);
	if (refused) return refused;
	const id = c.req.param("id") ?? "";
	const series = new URL(c.req.url).searchParams.get("series");
	const qs = series !== null ? `?series=${encodeURIComponent(series)}` : "";
	return relaySearchGet(c, `/docs/${encodeURIComponent(id)}${qs}`);
}
