import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { isPermittedForAzureProxy, proxyToAzure } from "./proxyToAzure";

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

/** RPP #2120: admin-only query, what a retroactive add of the term would mark removed now. */
export async function getEliminationTermMatches(c: Auth0ActionContext): Promise<Response> {
	const term = c.req.param("term");
	AddResponseHeaders(c, { methods: [...adminMethods], omitCacheControlHeader: true });
	c.header("Cache-Control", "no-store");
	return proxyToAzure(c, {
		permission: "admin",
		endpoint: Endpoint.eliminationTerms,
		method: "GET",
		pathSuffix: `/${encodeURIComponent(term)}/matches`,
		successStatuses: [200],
		passthroughOtherStatuses: true,
		logName: "elimination-terms-matches-get"
	});
}

export async function postEliminationTerms(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: [...adminMethods], omitCacheControlHeader: true });
	c.header("Cache-Control", "no-store");
	let body: string | undefined;
	try {
		body = JSON.stringify(await c.req.json());
	} catch {
		// A caller without the permission falls through to proxyToAzure, which answers 401 or 403.
		if (isPermittedForAzureProxy(c.var.auth0("payload"), "admin")) {
			return c.json({ error: "Invalid JSON body" }, 400);
		}
	}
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
