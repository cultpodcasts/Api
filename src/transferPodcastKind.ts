import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyJsonCommandToAzure } from "./proxyJsonCommandToAzure";

export async function transferPodcastKind(c: Auth0ActionContext): Promise<Response> {
	const id = c.req.param("id");
	AddResponseHeaders(c, { methods: ["GET", "POST", "OPTIONS"] });
	return proxyJsonCommandToAzure(c, {
		permission: "curate",
		endpoint: Endpoint.podcast,
		method: "POST",
		pathSuffix: "/" + encodeURIComponent(id) + "/kind",
		successStatuses: [202],
		forwardStatuses: [400, 404, 409],
		logName: "secure-podcast-kind-transfer-endpoint"
	}, "targetKind", { requireBody: true });
}
