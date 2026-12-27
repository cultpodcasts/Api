import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyJsonCommandToAzure } from "./proxyJsonCommandToAzure";
import { proxyToAzure } from "./proxyToAzure";

const adminMethods = ["GET", "PUT", "OPTIONS"] as const;

/** RPP #1990 / #1947: admin-only. Query returns the stored order (may hold stale entries); the command acknowledges with an empty 202. */
export async function getXPostOrder(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: [...adminMethods], omitCacheControlHeader: true });
	c.header("Cache-Control", "no-store");
	return proxyToAzure(c, {
		permission: "admin",
		endpoint: Endpoint.xPostOrder,
		method: "GET",
		successStatuses: [200],
		passthroughOtherStatuses: true,
		logName: "x-post-order-get"
	});
}

export async function putXPostOrder(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: [...adminMethods], omitCacheControlHeader: true });
	c.header("Cache-Control", "no-store");
	return proxyJsonCommandToAzure(c, {
		permission: "admin",
		endpoint: Endpoint.xPostOrder,
		method: "PUT",
		successStatuses: [200, 202],
		emptyAcknowledgement: true,
		passthroughOtherStatuses: true,
		logName: "x-post-order-put"
	}, "order", { requireBody: true });
}

/** RPP #2034 / #2009: admin-only query of the eligible X posting queue in default order. Changes nothing. */
export async function getXPostQueue(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: ["GET", "OPTIONS"], omitCacheControlHeader: true });
	c.header("Cache-Control", "no-store");
	return proxyToAzure(c, {
		permission: "admin",
		endpoint: Endpoint.xPostQueue,
		method: "GET",
		successStatuses: [200],
		passthroughOtherStatuses: true,
		logName: "x-post-queue-get"
	});
}
