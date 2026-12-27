import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyJsonCommandToAzure } from "./proxyJsonCommandToAzure";

export async function submitDiscovery(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: ["POST", "GET", "OPTIONS"] });
	// Worker gates on `curate`. Supervised curators also hold `curate` by design (RPP #1022);
	// Azure sees `curate:supervised` and holds the submit (202) instead of applying it.
	return proxyJsonCommandToAzure(c, {
		permission: "curate",
		endpoint: Endpoint.discoveryCuration,
		method: "POST",
		successStatuses: [200, 202],
		forwardStatuses: [400, 401, 403, 404, 409, 422],
		logName: "secure-discovery-curation-endpoint"
	}, "ids, resultIds", { requireBody: true });
}
