import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyJsonCommandToAzure } from "./proxyJsonCommandToAzure";
import { proxyToAzure } from "./proxyToAzure";

/** RPP #2180 / #1921: admin only. A command: Azure queues the merge and answers 202 `{ mergeId, statusPath }`. */
export async function postPodcastMerge(c: Auth0ActionContext): Promise<Response> {
	const targetId = c.req.param("targetId") ?? "";
	AddResponseHeaders(c, { methods: ["POST", "OPTIONS"] });
	return proxyJsonCommandToAzure(c, {
		permission: "admin",
		endpoint: Endpoint.podcast,
		method: "POST",
		pathSuffix: `/${encodeURIComponent(targetId)}/merge`,
		successStatuses: [202],
		forwardStatuses: [400, 404, 409],
		logName: "secure-podcast-merge-endpoint"
	}, "sourceId", { requireBody: true });
}

/** RPP #2180: admin only. A query: the merge job's state and counts. */
export async function getPodcastMergeStatus(c: Auth0ActionContext): Promise<Response> {
	const targetId = c.req.param("targetId") ?? "";
	const mergeId = c.req.param("mergeId") ?? "";
	AddResponseHeaders(c, { methods: ["GET", "OPTIONS"], omitCacheControlHeader: true });
	c.header("Cache-Control", "no-store");
	return proxyToAzure(c, {
		permission: "admin",
		endpoint: Endpoint.podcast,
		method: "GET",
		pathSuffix: `/${encodeURIComponent(targetId)}/merge/${encodeURIComponent(mergeId)}`,
		successStatuses: [200],
		forwardStatuses: [404],
		logName: "secure-podcast-merge-status-endpoint"
	});
}
