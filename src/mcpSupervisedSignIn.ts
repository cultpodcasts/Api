import type { Auth0JwtPayload } from "./Auth0JwtPayload";
import { isAuth0M2mPayload } from "./verifyAuth0M2mBearer";
import { MCP_USE_PERMISSION } from "./mcpReadAccess";

/**
 * A supervised curator's own MCP sign-in (cultpodcasts/Api#547, backend RPP #2224). It reaches the three discovery
 * tools and nothing else:
 *  - on /mcp, only those tools are listed and callable;
 *  - the discovery routes take the MCP-audience token only from the Worker's own in-process tool dispatch, never
 *    from a request that arrived from outside;
 *  - every other route keeps refusing it (mcpReadRefusal still needs `admin`).
 * An `admin` sign-in is not supervised, whatever else it holds, and behaves as before.
 */
export const MCP_SUPERVISED_PERMISSIONS: readonly string[] = ["curate", "curate:supervised"];

export function isSupervisedMcpPerson(payload: Auth0JwtPayload | null | undefined): boolean {
	if (!payload || isAuth0M2mPayload(payload) || payload.mcpAudienceToken !== true) {
		return false;
	}
	// The RBAC `permissions` array only, as for the other person path: no `scope` fallback.
	const perms = payload.mcpPermissions;
	return Array.isArray(perms) && !perms.includes("admin") &&
		[MCP_USE_PERMISSION, ...MCP_SUPERVISED_PERMISSIONS].every((p) => perms.includes(p));
}

/** Requests the discovery tools made inside this Worker. Object identity: nothing sent from outside can join. */
const toolRequests = new WeakSet<Request>();

export function markMcpDiscoveryRequest(request: Request): Request {
	toolRequests.add(request);
	return request;
}

/** The only calls a supervised sign-in's token is good for: those the three tools make. */
export function isSupervisedDiscoveryRequest(request: Request, path: string): boolean {
	if (!toolRequests.has(request)) {
		return false;
	}
	if (request.method === "POST") {
		return path === "/discovery-curation";
	}
	return request.method === "GET" && (
		path === "/discovery-curation" ||
		path === "/discovery-curation/session" ||
		path === "/discovery-submissions" ||
		/^\/discovery-submissions\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(path)
	);
}
