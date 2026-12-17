import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyJsonCommandToAzure } from "./proxyJsonCommandToAzure";

/**
 * POST /newsshow/reports/clear - curator clear of the news show on news reports (RPP #1644, rollback for a move).
 * Inverse of POST /newsshow/:id/reports/move: the reports keep their ids and return to the desk. Command outcome: 202,
 * forwarded verbatim from Azure.
 */
export async function clearNewsShowReports(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: ["POST", "OPTIONS"] });
	return proxyJsonCommandToAzure(
		c,
		{
			permission: "curate",
			endpoint: Endpoint.newsShow,
			method: "POST",
			pathSuffix: "/reports/clear",
			successStatuses: [202],
			forwardStatuses: [400, 404, 409, 500],
			logName: "secure-newsshow-reports-clear-endpoint"
		},
		'"reportIds": string[]'
	);
}
