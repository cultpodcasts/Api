import type { Auth0JwtPayload } from "./Auth0JwtPayload";
import { isAuth0M2mPayload } from "./verifyAuth0M2mBearer";
import { MCP_USE_PERMISSION } from "./mcpReadAccess";

/**
 * A supervised curator's own MCP sign-in (cultpodcasts/Api#547, backend RPP #2224). It reaches the three discovery
 * tools and the episode read, get_podcast_episode (Api#569), and nothing else:
 *  - on /mcp, only those tools are listed and callable;
 *  - the discovery routes and the one search document route take the sign-in only from the Worker's own in-process
 *    tool dispatch, never from a request that arrived from outside;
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

/** The one read tool a supervised sign-in is offered (Api#569): answered from the search index, so no backend call. */
export const MCP_SUPERVISED_READ_TOOL = "get_podcast_episode";

/** The episode read's requests made inside this Worker, as for the discovery tools' below. */
const episodeReads = new WeakSet<Request>();

export function markMcpEpisodeReadRequest(request: Request): Request {
	episodeReads.add(request);
	return request;
}

/** Only that tool's own GET of one search document: not a search, a lookup or a count. */
export function isSupervisedEpisodeReadRequest(request: Request, path: string): boolean {
	return episodeReads.has(request) && request.method === "GET" && /^\/search\/docs\/[^/]+$/.test(path);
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
