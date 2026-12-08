import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyJsonCommandToAzure } from "./proxyJsonCommandToAzure";
import { proxyToAzure } from "./proxyToAzure";

/**
 * POST /newsshow - curator create of a news show under a news organisation (RPP #1642, `NewsShowCreate`).
 * Command outcome: 202 on success; 409 refuses a conflicting show.
 */
export async function createNewsShow(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: ["POST", "OPTIONS"] });
	return proxyJsonCommandToAzure(
		c,
		{
			permission: "curate",
			endpoint: Endpoint.newsShow,
			method: "POST",
			pathSuffix: "",
			successStatuses: [202],
			forwardStatuses: [400, 404, 409, 500],
			logName: "secure-newsshow-create-endpoint"
		},
		'"name": string, "newsOrganisationId": string, "description"?: string, "publisher"?: string, "language"?: string, "searchTerms"?: string'
	);
}

/**
 * PATCH /newsshow/:id - curator change of a news show (command): 202 with an empty body on success.
 * Forwards the body unchanged, so omitted fields keep their stored values.
 */
export async function updateNewsShow(c: Auth0ActionContext): Promise<Response> {
	const id = c.req.param("id");
	AddResponseHeaders(c, { methods: ["PATCH", "OPTIONS"] });
	const data: unknown = await c.req.json();
	return proxyToAzure(c, {
		permission: "curate",
		endpoint: Endpoint.newsShow,
		method: "PATCH",
		pathSuffix: `/${encodeURIComponent(id)}`,
		body: JSON.stringify(data),
		successStatuses: [202],
		emptyAcknowledgement: true,
		forwardStatuses: [400, 404, 409, 500],
		logName: "secure-newsshow-update-endpoint"
	});
}

/**
 * POST /newsshow/:id/reports/move - curator move of news reports onto this news show (RPP #1644).
 * Command outcome: 202. Reports from another organisation move organisations first.
 */
export async function moveNewsShowReports(c: Auth0ActionContext): Promise<Response> {
	const id = c.req.param("id");
	AddResponseHeaders(c, { methods: ["POST", "OPTIONS"] });
	return proxyJsonCommandToAzure(
		c,
		{
			permission: "curate",
			endpoint: Endpoint.newsShow,
			method: "POST",
			pathSuffix: `/${encodeURIComponent(id)}/reports/move`,
			successStatuses: [202],
			forwardStatuses: [400, 404, 409, 500],
			logName: "secure-newsshow-reports-move-endpoint"
		},
		'"reportIds": string[]'
	);
}
