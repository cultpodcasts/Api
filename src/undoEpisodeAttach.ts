import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { isPermittedForAzureProxy, proxyToAzure } from "./proxyToAzure";

const permission = "admin";

/**
 * POST /episode/:podcastId/:episodeId/undo-attach — admin single-episode undo of an episode-to-catalogue attach
 * (RPP #1876). The body carries the episode's raw downloader-dump JSON, so it is validated as JSON but forwarded
 * as the exact text received (never re-serialised: numbers, dates and spacing must reach Azure untouched).
 * Azure's 202 / 400 / 404 / 409 / 500 bodies are forwarded as sent.
 */
export async function undoEpisodeAttach(c: Auth0ActionContext): Promise<Response> {
	const podcastId = c.req.param("podcastId");
	const episodeId = c.req.param("episodeId");
	AddResponseHeaders(c, { methods: ["POST", "OPTIONS"] });
	const options = {
		permission,
		endpoint: Endpoint.episode,
		method: "POST" as const,
		pathSuffix: `/${encodeURIComponent(podcastId)}/${encodeURIComponent(episodeId)}/undo-attach`,
		successStatuses: [202],
		forwardStatuses: [400, 404, 409, 500],
		logName: "secure-episode-undo-attach-endpoint"
	};
	const text = await c.req.text();
	if (text.trim().length === 0) {
		return proxyToAzure(c, { ...options, body: "{}" });
	}
	try {
		JSON.parse(text);
	} catch {
		if (!isPermittedForAzureProxy(c.var.auth0("payload"), permission)) {
			return proxyToAzure(c, { ...options, body: undefined });
		}
		return c.json(
			{ error: "Body must be JSON: { \"attachKind\": string, \"targetKind\": string, \"targetId\": string, \"episode\": object }" },
			400
		);
	}
	return proxyToAzure(c, { ...options, body: text });
}
