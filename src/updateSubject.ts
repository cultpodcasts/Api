import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyJsonCommandToAzure } from "./proxyJsonCommandToAzure";

export async function updateSubject(c: Auth0ActionContext): Promise<Response> {
	const id = c.req.param("id");
	AddResponseHeaders(c, { methods: ["PATCH", "GET", "OPTIONS"] });
	return proxyJsonCommandToAzure(c, {
		permission: "curate",
		endpoint: Endpoint.subject,
		method: "PATCH",
		pathSuffix: `/${encodeURIComponent(id)}`,
		successStatuses: [202],
		logName: "secure-subject-endpoint"
	}, "aliases, ...", { requireBody: true });
}
