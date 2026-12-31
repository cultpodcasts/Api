import { Auth0JwtPayload } from "./Auth0JwtPayload";
import { hasPermission } from "./hasPermission";
import { isAuth0M2mPayload } from "./verifyAuth0M2mBearer";

/**
 * The read-only MCP tools' caller gate (cultpodcasts/Api#359, #416). A supervised curator's sign-in does not pass
 * it: `/mcp` lets that one in for the discovery tools and four read tools
 * alone (mcpSupervisedSignIn.ts, Api#547, Api#569, Api#570). Two paths here:
 *  - an M2M client holding this scope (unchanged; a later, separate step drops it once the connector has worked a while);
 *  - a PERSON's token, which needs ALL of: the MCP audience (marked by Auth0Middleware), `use:mcp` and one of the API roles in
 *    `MCP_PERSON_ALLOWED_ROLES`. An ordinary API token (audience = the Api) is refused even when it carries
 *    admin/curate, so it cannot be replayed on /mcp; a person's read:mcp alone is refused.
 */
export const MCP_READ_PERMISSION = "read:mcp";

/** The MCP-specific permission a PERSON's token must carry (cultpodcasts/Api#416, connector sign-in). */
export const MCP_USE_PERMISSION = "use:mcp";

/**
 * Which API roles let a person use the READ tools and routes (Jon, 19 Dec 2026: admin to start, curate later).
 * The token must carry at least one of these API roles (as a permission, the way `admin` / `curate` are checked
 * everywhere else) IN ADDITION to `use:mcp`. Do NOT add "curate" without deciding it for supervised curators too:
 * their sign-in holds `curate`, so they would get every read tool and read route, not just the ones offered to them.
 */
export const MCP_PERSON_ALLOWED_ROLES: readonly string[] = ["admin"];

/** Path of the MCP resource under the Api origin: the canonical MCP resource URI is `<api origin>/mcp`. */
export const MCP_RESOURCE_PATH = "/mcp";

/**
 * The audience of a person's MCP token (RFC 8707 resource = the MCP server's canonical URI): the explicit
 * `auth0McpAudience` setting, else the Api audience plus `/mcp` (no double slash), e.g. https://api.cultpodcasts.com/mcp.
 */
export function mcpAudience(env: { auth0Audience?: string; auth0McpAudience?: string }): string {
	const explicit = (env.auth0McpAudience ?? "").trim();
	if (explicit) {
		return explicit;
	}
	const api = (env.auth0Audience ?? "").trim().replace(/\/+$/, "");
	return api ? `${api}${MCP_RESOURCE_PATH}` : "";
}

/** Paths on which a person's MCP-audience token is accepted: /mcp and the read routes its tools call. */
export function isMcpAudiencePath(path: string): boolean {
	const p = (path.split("?")[0] ?? path).replace(/\/+$/, "");
	return (
		p === MCP_RESOURCE_PATH ||
		p === "/mcp-audit/recent" ||
		p.startsWith("/search/lookup/") ||
		p.startsWith("/search/docs/") ||
		p === "/mcp-lookups/elimination-terms" ||
		p === "/mcp-lookups/subjects" ||
		/^\/mcp-lookups\/(known-terms|newsshow|film|tvshow)\/[^/]+$/.test(p)
	);
}

export type McpReadRefusal = { status: 401 | 403; message: string };

/** Null when the token may read; otherwise the status and message to return. */
export function mcpReadRefusal(payload: Auth0JwtPayload | null | undefined): McpReadRefusal | null {
	if (!payload) {
		return { status: 401, message: "Unauthorised" };
	}
	if (!isAuth0M2mPayload(payload)) {
		// Person path: Auth0Middleware accepted the token on the MCP audience (mcpAudienceToken) and only the RBAC
		// `permissions` array counts (no `scope` fallback), so a person token without it fails closed.
		const perms = payload.mcpPermissions;
		if (
			payload.mcpAudienceToken === true &&
			Array.isArray(perms) &&
			perms.includes(MCP_USE_PERMISSION) &&
			MCP_PERSON_ALLOWED_ROLES.some((role) => perms.includes(role))
		) {
			return null;
		}
		return {
			status: 403,
			message: `Forbidden: a person needs an MCP-audience token with ${MCP_USE_PERMISSION} and one of ${MCP_PERSON_ALLOWED_ROLES.join(", ")}, or an M2M token with ${MCP_READ_PERMISSION}`
		};
	}
	if (!hasPermission(payload, MCP_READ_PERMISSION)) {
		return { status: 403, message: `Forbidden: an M2M token with ${MCP_READ_PERMISSION} is required` };
	}
	return null;
}
