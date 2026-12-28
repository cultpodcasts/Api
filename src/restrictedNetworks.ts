import type { MiddlewareHandler } from "hono";
import type { Env } from "./Env";
import { MCP_PROTECTED_RESOURCE_MCP_PATH, MCP_PROTECTED_RESOURCE_PATH } from "./mcpProtectedResource";

/**
 * Restricted networks: a caller whose network number (request.cf.asn) is in the RESTRICTED_NETWORK_ASNS secret is
 * served the MCP route and its protected-resource metadata alone. The secret is a comma-separated list of numbers,
 * set on the Worker and never committed. Unset or empty: no change for any caller.
 */

const SERVED_PATHS: ReadonlySet<string> = new Set(["/mcp", MCP_PROTECTED_RESOURCE_PATH, MCP_PROTECTED_RESOURCE_MCP_PATH]);

/** Other discovery probes answer "not there" rather than "forbidden", so a client carries on to the served metadata. */
const isDiscoveryProbe = (path: string): boolean =>
	path.includes("/.well-known/oauth-") || path.includes("/.well-known/openid-configuration");

function listed(secret: string | undefined, asn: unknown): asn is number {
	return typeof asn === "number" &&
		(secret ?? "").split(",").some((entry) => entry.trim() !== "" && Number(entry) === asn);
}

export const restrictedNetworks: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
	const asn = (c.req.raw as { cf?: { asn?: unknown } }).cf?.asn;
	if (!listed(c.env?.RESTRICTED_NETWORK_ASNS, asn)) {
		return next();
	}
	const path = new URL(c.req.url).pathname;
	if (SERVED_PATHS.has(path)) {
		return next();
	}
	console.warn("restricted network: request refused", { method: c.req.method, path, asn });
	return isDiscoveryProbe(path) ? c.text("Not Found", 404) : c.text("Forbidden", 403);
};
