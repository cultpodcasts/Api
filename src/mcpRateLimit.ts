import type { Auth0JwtPayload } from "./Auth0JwtPayload";
import type { Env } from "./Env";

/**
 * Per-client rate limit for the MCP read surface (cultpodcasts/Api#364), so a leaked client secret
 * cannot drive unbounded D1 reads. Uses the Workers rate limiting binding `MCP_RATE_LIMITER`
 * (wrangler `ratelimits`): approximate, and counted separately in each Cloudflare location.
 *
 * `mcp` counts requests to `/mcp`; `read` counts requests to the read routes, whether called directly
 * or by a tool call. Separate counters, so a tool call is not charged twice against either.
 */
export type McpRateLimitSurface = "mcp" | "read";

/** The binding's `period`, in seconds (wrangler `ratelimits[].simple.period`). */
export const MCP_RATE_LIMIT_PERIOD_SECONDS = 60;

export const MCP_RATE_LIMITED_MESSAGE = "Too many requests. Try again later.";

/**
 * True when this caller is over the limit. Call only after the token has passed `mcpReadRefusal`.
 * Fails open (logged) when the binding is missing or errors: the route's auth gate still applies.
 */
export async function isMcpRateLimited(
	env: Env,
	payload: Auth0JwtPayload,
	surface: McpRateLimitSurface
): Promise<boolean> {
	if (!env.MCP_RATE_LIMITER) {
		console.error("mcp rate limit: MCP_RATE_LIMITER binding is not configured");
		return false;
	}
	const client = payload.azp || payload.sub;
	try {
		const { success } = await env.MCP_RATE_LIMITER.limit({ key: `${surface}:${client}` });
		if (!success) {
			console.warn(`mcp rate limit: refused client ${client} on ${surface}`);
		}
		return !success;
	} catch (error) {
		console.error("mcp rate limit: limiter call failed", error);
		return false;
	}
}
