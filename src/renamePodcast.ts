import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyJsonCommandToAzure } from "./proxyJsonCommandToAzure";

export async function renamePodcast(c: Auth0ActionContext): Promise<Response> {
	const podcastName = c.req.param("name");
	AddResponseHeaders(c, { methods: ["POST", "GET", "OPTIONS"] });
	return proxyJsonCommandToAzure(c, {
		permission: "admin",
		endpoint: Endpoint.podcast,
		method: "POST",
		pathSuffix: `/name/${encodeURIComponent(podcastName)}`,
		successStatuses: [200],
		forwardStatuses: [400, 404, 409],
		logName: "secure-podcast-endpoint"
	}, "newPodcastName", { requireBody: true });
}
