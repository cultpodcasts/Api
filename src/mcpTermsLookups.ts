import { Auth0ActionContext } from "./Auth0ActionContext";
import { Auth0JwtPayload } from "./Auth0JwtPayload";
import { Endpoint } from "./Endpoint";
import { mcpReadRefusal } from "./mcpReadAccess";
import { KNOWN_TERM_LANGUAGES } from "./mcpReadTools";
import { isMcpRateLimited, MCP_RATE_LIMIT_PERIOD_SECONDS, MCP_RATE_LIMITED_MESSAGE } from "./mcpRateLimit";
import { proxyToAzure } from "./proxyToAzure";

/**
 * Read routes behind the `get_elimination_terms` and `get_known_terms` MCP tools (cultpodcasts/Api#455,
 * slice of #420). The terms are not in the search index, so these proxy Azure with the caller's own token
 * (Azure must also accept the MCP callers on those two GETs). Same gate as the other MCP read routes.
 */

async function termsReadRefusal(c: Auth0ActionContext): Promise<Response | null> {
	c.header("Cache-Control", "no-store");
	const payload: Auth0JwtPayload | null = c.var.auth0("payload");
	const refusal = mcpReadRefusal(payload);
	if (refusal) {
		return c.json({ error: refusal.message }, refusal.status);
	}
	if (await isMcpRateLimited(c.env, payload!, "read")) {
		return c.json({ error: MCP_RATE_LIMITED_MESSAGE }, 429, { "Retry-After": String(MCP_RATE_LIMIT_PERIOD_SECONDS) });
	}
	return null;
}

export async function getMcpEliminationTerms(c: Auth0ActionContext): Promise<Response> {
	const refused = await termsReadRefusal(c);
	if (refused) return refused;
	// No `permission`: the MCP gate above is the permission check; Azure checks the forwarded token again.
	return proxyToAzure(c, {
		endpoint: Endpoint.eliminationTerms,
		method: "GET",
		successStatuses: [200],
		passthroughOtherStatuses: true,
		logName: "mcp-elimination-terms-get"
	});
}

export async function getMcpKnownTerms(c: Auth0ActionContext): Promise<Response> {
	const refused = await termsReadRefusal(c);
	if (refused) return refused;
	const language = c.req.param("language") ?? "";
	if (!(KNOWN_TERM_LANGUAGES as readonly string[]).includes(language)) {
		return c.json({ error: `language must be one of: ${KNOWN_TERM_LANGUAGES.join(", ")}.` }, 400);
	}
	const upstream = await proxyToAzure(c, {
		endpoint: Endpoint.titleCasingRules,
		method: "GET",
		pathSuffix: `/${encodeURIComponent(language)}`,
		successStatuses: [200],
		passthroughOtherStatuses: true,
		logName: "mcp-known-terms-get"
	});
	if (upstream.status !== 200) {
		return upstream;
	}
	// Only the known terms are agent-readable: the rest of the rules document is dropped here.
	let rules: { language?: unknown; knownTerms?: unknown; isDefault?: unknown } | null = null;
	try {
		rules = await upstream.json();
	} catch {
		rules = null;
	}
	if (!rules || !Array.isArray(rules.knownTerms)) {
		return c.json({ error: "Unexpected title-casing rules response" }, 502);
	}
	return c.json({ language: rules.language, knownTerms: rules.knownTerms, isDefault: rules.isDefault });
}
