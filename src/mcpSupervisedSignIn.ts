import type { Auth0JwtPayload } from "./Auth0JwtPayload";
import { isAuth0M2mPayload } from "./verifyAuth0M2mBearer";
import { MCP_USE_PERMISSION } from "./mcpReadAccess";

/**
 * A supervised curator's own MCP sign-in (cultpodcasts/Api#547, backend RPP #2224). It reaches the three discovery
 * tools, the three proposal tools (Api#569) and four read tools, the episode read (Api#569), catalogue search, the
 * lookup by service id and the subject list (Api#570), and nothing else:
 *  - on /mcp, only those tools are listed and callable;
 *  - the discovery and proposal routes and those read tools' routes take the sign-in only from the Worker's own in-process tool
 *    dispatch, never from a request that arrived from outside;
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

/**
 * The read tools a supervised sign-in is offered (Api#569, Api#570). Each is answered by the Worker itself, from the
 * search index or the published subject list, so none calls the backend.
 */
export const MCP_SUPERVISED_READ_TOOLS: readonly string[] = [
	"lookup_episode_by_service_id",
	"search_docs",
	"get_podcast_episode",
	"list_subjects"
];

/** The routes those four tools call, and no other: not a count, and not a browse of `/search/docs`. */
const SUPERVISED_READ_PATHS: readonly RegExp[] = [
	/^\/search\/docs\/[^/]+$/,
	/^\/search\/lookup\/docs$/,
	/^\/search\/lookup\/episode\/[^/]+\/[^/]+$/,
	/^\/mcp-lookups\/subjects$/
];

/** The read tools' requests made inside this Worker, as for the discovery tools' below. */
const supervisedReads = new WeakSet<Request>();

export function markMcpSupervisedReadRequest(request: Request): Request {
	supervisedReads.add(request);
	return request;
}

/** Only a read tool's own GET of one of those routes. */
export function isSupervisedReadRequest(request: Request, path: string): boolean {
	return supervisedReads.has(request) && request.method === "GET" && SUPERVISED_READ_PATHS.some((p) => p.test(path));
}

/** True for a supervised sign-in's own read tool call: the MCP read gate admits it, its rate limit still applies. */
export function isSupervisedRead(request: Request, path: string, payload: Auth0JwtPayload | null | undefined): boolean {
	return isSupervisedReadRequest(request, path) && isSupervisedMcpPerson(payload);
}

/** Requests the discovery tools made inside this Worker. Object identity: nothing sent from outside can join. */
const toolRequests = new WeakSet<Request>();

export function markMcpDiscoveryRequest(request: Request): Request {
	toolRequests.add(request);
	return request;
}

/** Marks a call a proposal tool made inside this Worker. */
export const markMcpProposalRequest = markMcpDiscoveryRequest;

/** The proposal tools' calls (Api#569): submit, the caller's list and an episode's edit fields. Never approve or reject. */
export function isSupervisedProposalRequest(request: Request, path: string): boolean {
	if (!toolRequests.has(request)) {
		return false;
	}
	if (request.method === "POST") {
		return path === "/proposals";
	}
	return request.method === "GET" && (
		path === "/proposals" ||
		/^\/proposals\/episode-fields\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(path)
	);
}

/** The only calls a supervised sign-in's token gets permissions for: those the three discovery tools make. */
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
