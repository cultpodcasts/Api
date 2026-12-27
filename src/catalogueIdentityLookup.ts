import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyJsonCommandToAzure } from "./proxyJsonCommandToAzure";

/** Edit-time Identity tab probe — does not write Cosmos. */
export async function catalogueIdentityLookup(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: ["POST", "OPTIONS"] });
	return proxyJsonCommandToAzure(c, {
		permission: "curate",
		endpoint: Endpoint.catalogueIdentityLookup,
		method: "POST",
		successStatuses: [200],
		forwardStatuses: [400, 401, 500],
		// TMDB could not be read on a lookup by id (RPP#2121): Azure says retryable, so keep the 503.
		forwardRetryableJsonStatuses: [503],
		logName: "secure-catalogue-identity-lookup-endpoint"
	}, "ids", { requireBody: true });
}
