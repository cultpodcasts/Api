import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyJsonCommandToAzure } from "./proxyJsonCommandToAzure";

/**
 * Curator PATCH of a news report (command): 202 on success, forwarding the episode-style
 * `EpisodeUpdateResponse` body (tweetDeleted / blueskyPostDeleted / searchIndexerState) as-is.
 * Forwards 400/401/404/409/500 bodies. 409 is a stale additional-YouTube keep-list.
 */
export async function updateNewsReport(c: Auth0ActionContext): Promise<Response> {
	const id = c.req.param("id");
	AddResponseHeaders(c, { methods: ["PATCH", "GET", "OPTIONS"] });
	return proxyJsonCommandToAzure(c, {
		permission: "curate",
		endpoint: Endpoint.newsReport,
		method: "PATCH",
		pathSuffix: `/${encodeURIComponent(id)}`,
		successStatuses: [202],
		forwardStatuses: [400, 401, 404, 409, 500],
		logName: "secure-newsreport-update-endpoint"
	}, "title, removed, ...", { requireBody: true });
}
