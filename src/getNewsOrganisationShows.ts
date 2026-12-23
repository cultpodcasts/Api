import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyToAzure } from "./proxyToAzure";

/**
 * Curator GET of the shows of a news organisation by guid (Azure `NewsOrganisationShowsGet`, curate):
 * a bare array of news show DTOs. Forwards 401/404/500 bodies (Api #411).
 */
export async function getNewsOrganisationShows(c: Auth0ActionContext): Promise<Response> {
	const id = c.req.param("id");
	AddResponseHeaders(c, {
		omitCacheControlHeader: true,
		methods: ["GET", "OPTIONS"]
	});
	return proxyToAzure(c, {
		permission: "curate",
		endpoint: Endpoint.newsOrganisation,
		method: "GET",
		pathSuffix: `/${encodeURIComponent(id)}/shows`,
		successStatuses: [200],
		forwardStatuses: [401, 404, 500],
		logName: "secure-newsorganisation-shows-endpoint"
	});
}
