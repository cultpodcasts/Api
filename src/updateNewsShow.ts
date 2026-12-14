import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyJsonCommandToAzure } from "./proxyJsonCommandToAzure";

/**
 * PATCH /newsshow/:id - curator change of a news show (command): 202 with an empty body on success.
 * The body is parsed only after the permission gate (proxyJsonCommandToAzure), and forwarded so omitted fields keep
 * their stored values.
 */
export async function updateNewsShow(c: Auth0ActionContext): Promise<Response> {
	const id = c.req.param("id");
	AddResponseHeaders(c, { methods: ["PATCH", "OPTIONS"] });
	return proxyJsonCommandToAzure(
		c,
		{
			permission: "curate",
			endpoint: Endpoint.newsShow,
			method: "PATCH",
			pathSuffix: `/${encodeURIComponent(id)}`,
			successStatuses: [202],
			emptyAcknowledgement: true,
			forwardStatuses: [400, 404, 409, 500],
			logName: "secure-newsshow-update-endpoint"
		},
		'"description"?: string, "publisher"?: string, "youTubeChannelId"?: string, "additionalYouTubeChannels"?: [{ "youTubeChannelId": string }]'
	);
}
