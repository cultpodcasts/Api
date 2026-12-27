import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyJsonCommandToAzure } from "./proxyJsonCommandToAzure";

/** Reconcile a lost Save response: durable per-item stamps from Azure. */
export async function submitDiscoveryOutcome(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: ["POST", "OPTIONS"] });
	return proxyJsonCommandToAzure(c, {
		permission: "curate",
		endpoint: Endpoint.discoveryCuration,
		method: "POST",
		pathSuffix: "/submit-outcome",
		successStatuses: [200],
		forwardStatuses: [400, 401, 403, 404],
		logName: "secure-discovery-curation-submit-outcome"
	}, "discoveryDocumentIds, ...", { requireBody: true });
}
