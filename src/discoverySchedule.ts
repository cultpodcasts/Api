import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyJsonCommandToAzure } from "./proxyJsonCommandToAzure";
import { proxyToAzure } from "./proxyToAzure";

export async function getDiscoverySchedule(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: ["GET", "PUT", "OPTIONS"], omitCacheControlHeader: true });
	c.header("Cache-Control", "no-store");
	return proxyToAzure(c, {
		permission: "admin",
		endpoint: Endpoint.discoverySchedule,
		method: "GET",
		successStatuses: [200],
		passthroughOtherStatuses: true,
		logName: "discovery-schedule-get"
	});
}

export async function putDiscoverySchedule(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: ["GET", "PUT", "OPTIONS"], omitCacheControlHeader: true });
	c.header("Cache-Control", "no-store");
	return proxyJsonCommandToAzure(c, {
		permission: "admin",
		endpoint: Endpoint.discoverySchedule,
		method: "PUT",
		successStatuses: [200, 202],
		emptyAcknowledgement: true,
		passthroughOtherStatuses: true,
		logName: "discovery-schedule-put"
	}, "runTimes, ...", { requireBody: true });
}
