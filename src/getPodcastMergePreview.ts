import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyToAzure } from "./proxyToAzure";

/** RPP #2036 / #1921: admin-only dry run of merging `sourceId` into `targetId`. A query: nothing is written. */
export async function getPodcastMergePreview(c: Auth0ActionContext): Promise<Response> {
	const targetId = c.req.param("targetId") ?? "";
	AddResponseHeaders(c, { methods: ["GET", "OPTIONS"], omitCacheControlHeader: true });
	c.header("Cache-Control", "no-store");
	return proxyToAzure(c, {
		permission: "admin",
		endpoint: Endpoint.podcast,
		method: "GET",
		pathSuffix: `/${encodeURIComponent(targetId)}/merge-preview`,
		appendRequestSearch: true,
		successStatuses: [200],
		forwardStatuses: [400, 404],
		logName: "secure-podcast-merge-preview-endpoint"
	});
}
