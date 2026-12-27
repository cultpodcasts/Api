import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyJsonCommandToAzure } from "./proxyJsonCommandToAzure";

export async function pushSubscription(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: ["POST", "GET", "OPTIONS"] });
	return proxyJsonCommandToAzure(c, {
		permission: "admin",
		endpoint: Endpoint.pushSubscriptions,
		method: "POST",
		successStatuses: [200],
		logName: "secure-push-subscription-endpoint"
	}, "endpoint, keys", { requireBody: true });
}
