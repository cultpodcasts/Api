import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyJsonCommandToAzure } from "./proxyJsonCommandToAzure";

export async function updateTvShowEpisode(c: Auth0ActionContext): Promise<Response> {
	const id = c.req.param("id");
	AddResponseHeaders(c, { methods: ["PATCH", "GET", "OPTIONS"] });
	return proxyJsonCommandToAzure(c, {
		permission: "curate",
		endpoint: Endpoint.tvShowEpisode,
		method: "PATCH",
		pathSuffix: `/${encodeURIComponent(id)}`,
		successStatuses: [202],
		forwardStatuses: [400, 401, 404, 409, 500],
		logName: "secure-tvshowepisode-update-endpoint"
	}, "title, removed, ...", { requireBody: true });
}
