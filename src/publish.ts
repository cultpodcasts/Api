import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyJsonCommandToAzure } from "./proxyJsonCommandToAzure";

async function proxyEpisodePublish(c: Auth0ActionContext, pathSuffix: string): Promise<Response> {
	AddResponseHeaders(c, { methods: ["POST", "GET", "OPTIONS"] });
	return proxyJsonCommandToAzure(c, {
		permission: "curate",
		endpoint: Endpoint.episodePublish,
		method: "POST",
		pathSuffix,
		successStatuses: [200],
		passthroughOtherStatuses: true,
		logName: "secure-episode-endpoint"
	}, "post, tweet, blueskyPost", { requireBody: true });
}

/** Guid-only publish: podcast episodes, plus catalogue fallback until clients use kind publish routes (api-infra EpisodePublish). */
export async function publishEpisode(c: Auth0ActionContext): Promise<Response> {
	const episodeId = c.req.param("episodeId");
	return proxyEpisodePublish(c, `/${encodeURIComponent(episodeId)}`);
}

export async function publishPodcastEpisode(c: Auth0ActionContext): Promise<Response> {
	const podcastId = c.req.param("podcastId");
	const episodeId = c.req.param("episodeId");
	return proxyEpisodePublish(
		c,
		`/${encodeURIComponent(podcastId)}/${encodeURIComponent(episodeId)}`
	);
}
