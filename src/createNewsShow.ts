import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyJsonCommandToAzure } from "./proxyJsonCommandToAzure";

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
