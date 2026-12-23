import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyToAzure } from "./proxyToAzure";

const adminMethods = ["GET", "POST", "DELETE", "OPTIONS"] as const;

/** RPP #1975: admin-only. Query returns `{ terms }`; commands acknowledge with an empty 202. */
export async function getEliminationTerms(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: [...adminMethods], omitCacheControlHeader: true });
	c.header("Cache-Control", "no-store");
	return proxyToAzure(c, {
		permission: "admin",
		endpoint: Endpoint.eliminationTerms,
		method: "GET",
		successStatuses: [200],
		passthroughOtherStatuses: true,
		logName: "elimination-terms-get"
	});
}

export async function postEliminationTerms(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: [...adminMethods], omitCacheControlHeader: true });
	c.header("Cache-Control", "no-store");
	const data: unknown = await c.req.json();
	const body = JSON.stringify(data);
	return proxyToAzure(c, {
		permission: "admin",
		endpoint: Endpoint.eliminationTerms,
		method: "POST",
		body,
		successStatuses: [200, 202],
		emptyAcknowledgement: true,
		passthroughOtherStatuses: true,
		logName: "elimination-terms-post"
	});
}

export async function deleteEliminationTerms(c: Auth0ActionContext): Promise<Response> {
	const term = c.req.param("term");
	AddResponseHeaders(c, { methods: [...adminMethods], omitCacheControlHeader: true });
	c.header("Cache-Control", "no-store");
	return proxyToAzure(c, {
		permission: "admin",
		endpoint: Endpoint.eliminationTerms,
		method: "DELETE",
		pathSuffix: `/${encodeURIComponent(term)}`,
		successStatuses: [200, 202],
		emptyAcknowledgement: true,
		passthroughOtherStatuses: true,
		logName: "elimination-terms-delete"
	});
}
