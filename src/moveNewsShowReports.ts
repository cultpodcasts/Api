import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyJsonCommandToAzure } from "./proxyJsonCommandToAzure";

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
