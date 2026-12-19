/**
 * OAuth 2.0 Protected Resource Metadata (RFC 9728) for POST /mcp, so an MCP client (Claude's connector)
 * can discover that Auth0 is the authorization server (cultpodcasts/Api#416). See docs/mcp-connector-signin.md.
 */
import { MCP_PERSON_ALLOWED_ROLES, MCP_USE_PERMISSION } from "./mcpReadAccess";

export const MCP_PROTECTED_RESOURCE_PATH = "/.well-known/oauth-protected-resource";
/** RFC 9728 s3.1 path-suffixed form for the resource at /mcp. */
export const MCP_PROTECTED_RESOURCE_MCP_PATH = `${MCP_PROTECTED_RESOURCE_PATH}/mcp`;

/**
 * Auth0's openid-configuration `issuer` ends with a slash, and the JWT `iss` matches it; the config value may or
 * may not, so normalise to exactly one slash (never a double slash) so discovery clients get the identical string.
 */
function withTrailingSlash(issuer: string | undefined): string {
	const t = (issuer ?? "").trim();
	return t && !t.endsWith("/") ? `${t}/` : t;
}

export function mcpProtectedResourceMetadata(auth0Issuer: string | undefined, mcpResourceAudience: string | undefined) {
	return {
		resource: (mcpResourceAudience ?? "").trim(),
		authorization_servers: [withTrailingSlash(auth0Issuer)],
		scopes_supported: [MCP_USE_PERMISSION, ...MCP_PERSON_ALLOWED_ROLES],
		bearer_methods_supported: ["header"],
		resource_name: "Cult Podcasts API (read-only MCP tools)"
	};
}

/**
 * The 401 challenge (RFC 9728 s5.1; RFC 6750 s3). The metadata URL is built from the MCP audience (the `resource`), so the
 * challenge and the document agree on every host; the request origin is only the fallback when no audience is configured.
 * `error="invalid_token"` is added when a token was presented but rejected, so a client refreshes instead of re-discovering.
 */
export function mcpWwwAuthenticate(requestUrl: string, mcpResourceAudience?: string, tokenPresented = false): string {
	let origin: string;
	try {
		origin = new URL((mcpResourceAudience ?? "").trim()).origin;
	} catch {
		origin = new URL(requestUrl).origin;
	}
	const error = tokenPresented ? `error="invalid_token", ` : "";
	return `Bearer ${error}resource_metadata="${origin}${MCP_PROTECTED_RESOURCE_MCP_PATH}"`;
}
