import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyToAzure } from "./proxyToAzure";

/** RPP #2058 / #2186: existing films ranked for one discovery result, best first. A query: nothing is written. */
export async function getDiscoveryFilmCandidates(c: Auth0ActionContext): Promise<Response> {
	const resultId = c.req.param("resultId") ?? "";
	AddResponseHeaders(c, { methods: ["GET", "OPTIONS"], omitCacheControlHeader: true });
	c.header("Cache-Control", "no-store");
	return proxyToAzure(c, {
		permission: "curate",
		endpoint: Endpoint.discoveryCuration,
		method: "GET",
		pathSuffix: `/${encodeURIComponent(resultId)}/film-candidates`,
		appendRequestSearch: true,
		successStatuses: [200],
		forwardStatuses: [404],
		logName: "secure-discovery-film-candidates-endpoint"
	});
}
