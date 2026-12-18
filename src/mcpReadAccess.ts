import { Auth0JwtPayload } from "./Auth0JwtPayload";
import { hasPermission } from "./hasPermission";
import { isAuth0M2mPayload } from "./verifyAuth0M2mBearer";

/**
 * The read-only MCP tools' caller gate (cultpodcasts/Api#359). An M2M client holding this
 * scope may call; a PERSON's token is allowed only with use:mcp (Api#416), and a person's read:mcp alone is
 * refused. The Terraform module `auth0-mcp-read` creates both. Admin and curate are not accepted.
 */
export const MCP_READ_PERMISSION = "read:mcp";

/**
 * The permission a PERSON's token must carry to call the MCP tools (cultpodcasts/Api#416, connector sign-in).
 * M2M tokens still need read:mcp; a person's read:mcp, admin or curate do not grant access.
 */
export const MCP_USE_PERMISSION = "use:mcp";

export type McpReadRefusal = { status: 401 | 403; message: string };

/** Null when the token may read; otherwise the status and message to return. */
export function mcpReadRefusal(payload: Auth0JwtPayload | null | undefined): McpReadRefusal | null {
	if (!payload) {
		return { status: 401, message: "Unauthorised" };
	}
	if (!isAuth0M2mPayload(payload)) {
		if (hasPermission(payload, MCP_USE_PERMISSION)) {
			return null;
		}
		return { status: 403, message: `Forbidden: ${MCP_USE_PERMISSION} (person) or an M2M token with ${MCP_READ_PERMISSION} is required` };
	}
	if (!hasPermission(payload, MCP_READ_PERMISSION)) {
		return { status: 403, message: `Forbidden: an M2M token with ${MCP_READ_PERMISSION} is required` };
	}
	return null;
}
