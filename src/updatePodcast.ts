import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyJsonCommandToAzure } from "./proxyJsonCommandToAzure";

/** The permission is checked before the body is judged; a permitted caller's non-JSON body is a 400. */
export async function updatePodcast(c: Auth0ActionContext): Promise<Response> {
	const id = c.req.param("id");
	AddResponseHeaders(c, { methods: ["PATCH", "GET", "OPTIONS"] });
	return proxyJsonCommandToAzure(c, {
		permission: "curate",
		endpoint: Endpoint.podcast,
		method: "PATCH",
		pathSuffix: `/${encodeURIComponent(id)}`,
		successStatuses: [202],
		forwardStatuses: [404],
		logName: "secure-podcast-endpoint"
	}, "searchTerms, language, removed, ...");
}
