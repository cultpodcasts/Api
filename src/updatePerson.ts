import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyJsonCommandToAzure } from "./proxyJsonCommandToAzure";

export async function updatePerson(c: Auth0ActionContext): Promise<Response> {
	const id = c.req.param("id");
	AddResponseHeaders(c, { methods: ["PATCH", "GET", "OPTIONS"] });
	return proxyJsonCommandToAzure(c, {
		permission: "curate",
		endpoint: Endpoint.person,
		method: "PATCH",
		pathSuffix: `/${encodeURIComponent(id)}`,
		successStatuses: [202],
		forwardStatuses: [404],
		logName: "secure-person-endpoint"
	}, "name, aliases, ...", { requireBody: true });
}
