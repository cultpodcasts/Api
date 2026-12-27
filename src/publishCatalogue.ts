import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyJsonCommandToAzure } from "./proxyJsonCommandToAzure";

async function proxyKindPublish(
	c: Auth0ActionContext,
	endpoint: Endpoint.film | Endpoint.newsReport | Endpoint.tvShowEpisode,
	logName: string
): Promise<Response> {
	AddResponseHeaders(c, { methods: ["POST", "GET", "OPTIONS"] });
	const id = c.req.param("id");
	return proxyJsonCommandToAzure(c, {
		permission: "curate",
		endpoint,
		method: "POST",
		pathSuffix: `/${encodeURIComponent(id)}/publish`,
		successStatuses: [200],
		passthroughOtherStatuses: true,
		logName
	}, "post, tweet, blueskyPost", { requireBody: true });
}

/** Kind publish: Film / News / TV (api-infra `FilmPublish` / `NewsReportPublish` / `TvShowEpisodePublish`). */
export async function publishFilm(c: Auth0ActionContext): Promise<Response> {
	return proxyKindPublish(c, Endpoint.film, "secure-film-publish-endpoint");
}

export async function publishNewsReport(c: Auth0ActionContext): Promise<Response> {
	return proxyKindPublish(c, Endpoint.newsReport, "secure-newsreport-publish-endpoint");
}

export async function publishTvShowEpisode(c: Auth0ActionContext): Promise<Response> {
	return proxyKindPublish(c, Endpoint.tvShowEpisode, "secure-tvshowepisode-publish-endpoint");
}
