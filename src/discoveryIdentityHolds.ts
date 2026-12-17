import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyToAzure } from "./proxyToAzure";

/**
 * Discovery identity holds (RPP #1703): an ambiguous shared-channel YouTube video is held for a curator's podcast choice.
 * The Worker gates on `curate` (same scope as GET /discovery-curation) and passes everything else through.
 * Azure alone refuses resolve (403) for a caller who also holds `curate:supervised`, so the Worker never second-guesses it
 * and forwards that 403 body unchanged. Holds change while curators work: never cached.
 */

/** Query: open holds oldest first, `{ count, holds[] }`. Changes nothing. */
export async function getDiscoveryIdentityHolds(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { omitCacheControlHeader: true, methods: ["GET", "OPTIONS"] });
	return proxyToAzure(c, {
		permission: "curate",
		endpoint: Endpoint.discoveryCuration,
		method: "GET",
		pathSuffix: "/holds",
		successStatuses: [200],
		forwardStatuses: [400, 401, 403, 404],
		logName: "secure-discovery-identity-holds-endpoint"
	});
}

/** Command: ingest the held result with the chosen podcast `{ podcastId }`. Azure answers an empty 202. */
export async function resolveDiscoveryIdentityHold(c: Auth0ActionContext): Promise<Response> {
	const holdId = c.req.param("id") ?? "";
	AddResponseHeaders(c, { omitCacheControlHeader: true, methods: ["POST", "OPTIONS"] });
	const body = await c.req.text();
	return proxyToAzure(c, {
		permission: "curate",
		endpoint: Endpoint.discoveryCuration,
		method: "POST",
		pathSuffix: `/holds/${encodeURIComponent(holdId)}/resolve`,
		body,
		successStatuses: [202],
		emptyAcknowledgement: true,
		forwardStatuses: [400, 401, 403, 404, 409, 500],
		logName: "secure-discovery-identity-hold-resolve-endpoint"
	});
}

/** Command: close the hold without ingesting. Azure answers an empty 202. */
export async function dismissDiscoveryIdentityHold(c: Auth0ActionContext): Promise<Response> {
	const holdId = c.req.param("id") ?? "";
	AddResponseHeaders(c, { omitCacheControlHeader: true, methods: ["POST", "OPTIONS"] });
	return proxyToAzure(c, {
		permission: "curate",
		endpoint: Endpoint.discoveryCuration,
		method: "POST",
		pathSuffix: `/holds/${encodeURIComponent(holdId)}/dismiss`,
		successStatuses: [202],
		emptyAcknowledgement: true,
		forwardStatuses: [400, 401, 403, 404, 409, 500],
		logName: "secure-discovery-identity-hold-dismiss-endpoint"
	});
}
