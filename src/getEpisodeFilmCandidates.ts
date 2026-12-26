import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyToAzure } from "./proxyToAzure";

/** RPP #2058 / #2152: existing films ranked for one episode, best first. A query: nothing is written. */
export async function getEpisodeFilmCandidates(c: Auth0ActionContext): Promise<Response> {
	const podcastId = c.req.param("podcastId") ?? "";
	const episodeId = c.req.param("episodeId") ?? "";
	AddResponseHeaders(c, { methods: ["GET", "OPTIONS"], omitCacheControlHeader: true });
	c.header("Cache-Control", "no-store");
	return proxyToAzure(c, {
		permission: "curate",
		endpoint: Endpoint.episode,
		method: "GET",
		pathSuffix: `/${encodeURIComponent(podcastId)}/${encodeURIComponent(episodeId)}/film-candidates`,
		appendRequestSearch: true,
		successStatuses: [200],
		forwardStatuses: [404],
		logName: "secure-episode-film-candidates-endpoint"
	});
}
