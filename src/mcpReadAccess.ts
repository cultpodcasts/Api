import { Auth0JwtPayload } from "./Auth0JwtPayload";
import { hasPermission } from "./hasPermission";
import { isAuth0M2mPayload } from "./verifyAuth0M2mBearer";

/**
 * The read-only MCP tools' caller gate (cultpodcasts/Api#359). Only an M2M client holding this
 * scope may call; the Terraform module `auth0-mcp-read` (companion PR cultpodcasts/Api#373, ticket Api#359) creates it. Person tokens are refused even when
 * they carry it. Admin and curate are not accepted.
 */
export const MCP_READ_PERMISSION = "read:mcp";

export type McpReadRefusal = { status: 401 | 403; message: string };

/** Null when the token may read; otherwise the status and message to return. */
export function mcpReadRefusal(payload: Auth0JwtPayload | null | undefined): McpReadRefusal | null {
	if (!payload) {
		return { status: 401, message: "Unauthorised" };
	}
	if (!isAuth0M2mPayload(payload)) {
		return { status: 403, message: `Forbidden: an M2M (client_credentials) token with ${MCP_READ_PERMISSION} is required` };
	}
	if (!hasPermission(payload, MCP_READ_PERMISSION)) {
		return { status: 403, message: `Forbidden: an M2M token with ${MCP_READ_PERMISSION} is required` };
	}
	return null;
}
