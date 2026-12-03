import { ActionContext } from "./ActionContext";
import { buildBrandedOgImageUrl, resolveShareImageAspect, resolveShareImageAbsoluteUrl, type SearchEpisodeImageFields } from "./episodeShareImage";
import { GuidService } from "./guid-service";
import { IPageDetails } from "./ipage-details";
import { LogCollector } from "./LogCollector";
import { oDataSearchModel } from "./oDataSearchModel";

/** `/news/{name}` (NewsReport) and `/tv/{name}` (TvShowEpisode). Film has no hub. */
export type CatalogueHub = "news" | "tv";

const hubContentKind: Record<CatalogueHub, string> = {
	news: "NewsReport",
	tv: "TvShowEpisode"
};

const hubItemNoun: Record<CatalogueHub, string> = {
	news: "report",
	tv: "episode"
};

/**
 * `GET /pagedetails/{news|tv}/{name}` is a hub page, not an episode: the first segment is the hub and
 * the second is the outlet / show name. A second segment that is a UUID or a catalogue short id stays
 * on the episode path, so a podcast literally called "news" or "tv" keeps working.
 */
export function catalogueHubPageDetailsTarget(
	firstSegment: string | undefined,
	secondSegment: string | undefined
): { hub: CatalogueHub; name: string } | null {
	if (firstSegment !== "news" && firstSegment !== "tv") {
		return null;
	}
	const raw = secondSegment ?? "";
	let name = raw;
	try {
		// Same double decode as podcastName: the website pre-encodes "'" as %27 before encodeURIComponent.
		name = decodeURIComponent(raw);
	} catch {
		name = raw;
	}
	name = name.trim();
	if (!name) {
		return null;
	}
	const guids = new GuidService();
	if (guids.getEpisodeUuid(name) || guids.parseCatalogueShortId(name)) {
		return null;
	}
	return { hub: firstSegment, name };
}

/** OData filters for an org / TV hub: seriesName first, podcastName when the live index lacks seriesName. */
export function hubPageDetailsFilters(hub: CatalogueHub, name: string): readonly [string, string] {
	const escaped = name.replaceAll("'", "''");
	const kind = `contentKind eq '${hubContentKind[hub]}'`;
	return [`(seriesName eq '${escaped}') and (${kind})`, `(podcastName eq '${escaped}') and (${kind})`];
}

/**
 * OData filter for a NewsShow hub (#1616 slice 5): the show's reports by `newsShowId`, never `seriesName`
 * (which stays the owning organisation on a show's reports).
 */
export function newsShowHubFilter(newsShowId: string): string {
	return `(newsShowId eq '${newsShowId.replaceAll("'", "''")}') and (contentKind eq '${hubContentKind.news}')`;
}

/**
 * Port of RPP `FileKeyFactory.GetFileKey(name)`: ASCII letters, digits and spaces survive, a double space is
 * dropped, the rest of the spaces become `_`, lower-cased. The `/news/{slug}` of a show is this value.
 */
export function newsShowNameSlug(name: string): string {
	return name.replace(/[^a-zA-Z0-9 ]/g, "").replaceAll("  ", "").replaceAll(" ", "_").toLowerCase();
}

/** RPP `FileKeyFactory.IsUsableSlug`: an ASCII letter or digit remains once trailing `_N` suffixes are removed. */
function isUsableSlug(slug: string): boolean {
	return /[a-zA-Z0-9]/.test(slug.replace(/(_\d+)+$/, ""));
}

/** The slug RPP stores for a show (`newsshow-{slug}.json`): the name's slug, else `id_` + 12 hex digits of its id. */
export function newsShowSlug(name: string, id: string): string {
	const slug = newsShowNameSlug(name);
	return isUsableSlug(slug) ? slug : `id_${id.replaceAll("-", "").slice(0, 12).toLowerCase()}`;
}

/** What a `/news/{name}` segment may mean as a show slug: the segment itself, or its words re-joined RPP-style. */
function newsShowSlugInputs(input: string): string[] {
	return [
		...new Set([
			input.trim().toLowerCase(),
			newsShowNameSlug(input),
			newsShowNameSlug(input.replace(/[-_]+/g, " "))
		])
	].filter((slug) => slug.length > 0);
}

export type NewsShowIdentity = { id: string; name: string };

export type NewsShowResolution =
	| { outcome: "found"; show: NewsShowIdentity }
	| { outcome: "none" }
	| { outcome: "ambiguous"; shows: NewsShowIdentity[] }
	| { outcome: "unavailable"; status: number };

/**
 * Resolves the `/news/{name}` segment to a NewsShow by slug or name before the org hub is tried.
 *
 * The Worker has no read path to the public `newsshow-{slug}.json` files (RPP's PublicDatabasePublisher writes them
 * to a git folder, not R2/KV) and the Azure `GET /newsshow/{id}` is curator-only. The search index is the one source
 * the Worker already reads: `NewsReport` documents carry `newsShowId` + `newsShowName`. The words of the segment are
 * matched full-text against `newsShowName` (searchable, not filterable), then each distinct hit show is accepted
 * only when its RPP slug ({@link newsShowSlug}) equals the segment. Exactly one show wins; two shows with the same
 * slug on this lookup (same name under two organisations) are ambiguous and are not guessed at.
 */
export async function resolveNewsShow(c: ActionContext, input: string): Promise<NewsShowResolution> {
	const words = input.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
	const wanted = newsShowSlugInputs(input);
	if (!words || wanted.length === 0) {
		return { outcome: "none" };
	}
	const response = await postSearch(c, {
		search: words,
		searchFields: "newsShowName",
		searchMode: "all",
		filter: `(contentKind eq '${hubContentKind.news}') and (newsShowId ne null)`,
		select: "newsShowId,newsShowName",
		skip: "0",
		top: 100
	});
	if (response.status !== 200) {
		return { outcome: "unavailable", status: response.status };
	}
	const json = await response.json<{ value?: { newsShowId?: unknown; newsShowName?: unknown }[] }>();
	const shows = new Map<string, NewsShowIdentity>();
	for (const hit of json.value ?? []) {
		if (typeof hit.newsShowId !== "string" || typeof hit.newsShowName !== "string") {
			continue;
		}
		if (wanted.includes(newsShowSlug(hit.newsShowName, hit.newsShowId))) {
			shows.set(hit.newsShowId, { id: hit.newsShowId, name: hit.newsShowName });
		}
	}
	const matched = [...shows.values()];
	if (matched.length === 1) {
		return { outcome: "found", show: matched[0] };
	}
	return matched.length === 0 ? { outcome: "none" } : { outcome: "ambiguous", shows: matched };
}

type HubSearch = { status: number; count: number; latest?: Record<string, unknown> };

function postSearch(c: ActionContext, search: oDataSearchModel): Promise<Response> {
	return fetch(`${c.env.apihost}`, {
		cf: { cacheEverything: true, cacheTtl: 600 },
		headers: {
			"api-key": c.env.apikey,
			"content-type": "application/json;charset=UTF-8"
		},
		body: JSON.stringify(search),
		method: "POST"
	});
}

async function searchHub(c: ActionContext, filter: string): Promise<HubSearch> {
	const response = await postSearch(c, {
		search: "",
		filter,
		orderby: "release desc",
		skip: "0",
		top: 1,
		count: true
	});
	if (response.status !== 200) {
		return { status: response.status, count: 0 };
	}
	const json = await response.json<{ "@odata.count"?: number; value?: Record<string, unknown>[] }>();
	const latest = json.value?.[0];
	const count = typeof json["@odata.count"] === "number" ? json["@odata.count"] : json.value?.length ?? 0;
	return { status: 200, count, latest };
}

export function hubPageDetails(
	hub: CatalogueHub,
	name: string,
	count: number,
	requestUrl: string,
	latest?: Record<string, unknown>
): IPageDetails {
	const noun = count === 1 ? hubItemNoun[hub] : `${hubItemNoun[hub]}s`;
	const details: IPageDetails = {
		title: name,
		description: `${name} has ${count} ${noun} found by CultPodcasts.com`
	};
	const art = latest ? resolveShareImageAbsoluteUrl(latest as SearchEpisodeImageFields) : undefined;
	if (art && latest) {
		const aspect = resolveShareImageAspect(art, latest as SearchEpisodeImageFields);
		details.image = buildBrandedOgImageUrl(requestUrl, art, aspect, { title: name });
		details.imageAspect = aspect;
	}
	return details;
}

/**
 * Page details for a news hub (a NewsShow, else a news organisation) or a TV show hub. Read-only: no shortener KV
 * record (hubs have no short id). 400 "No item found" when the hub has no items, matching the episode path.
 *
 * `/news/{name}` resolves a NewsShow first (slug or name, see {@link resolveNewsShow}) and filters
 * `contentKind=NewsReport AND newsShowId={show}`. Anything else stays the org hub (`seriesName`, with the legacy
 * `podcastName` fallback). TV hubs are untouched.
 */
export async function getHubPageDetails(
	c: ActionContext,
	logCollector: LogCollector,
	target: { hub: CatalogueHub; name: string }
): Promise<Response> {
	let displayName = target.name;
	let result: HubSearch | undefined;
	if (target.hub === "news") {
		const resolution = await resolveNewsShow(c, target.name);
		if (resolution.outcome === "found") {
			displayName = resolution.show.name;
			logCollector.addMessage(`news hub '${target.name}' resolved to show '${resolution.show.id}'`);
			result = await searchHub(c, newsShowHubFilter(resolution.show.id));
		} else if (resolution.outcome === "ambiguous") {
			logCollector.addMessage(
				`news hub '${target.name}' matches ${resolution.shows.length} shows; using the organisation hub`
			);
		} else if (resolution.outcome === "unavailable") {
			logCollector.addMessage(
				`news show lookup for '${target.name}' got status '${resolution.status}'; using the organisation hub`
			);
		}
	}
	if (!result) {
		const [seriesFilter, legacyFilter] = hubPageDetailsFilters(target.hub, target.name);
		result = await searchHub(c, seriesFilter);
		if (result.status !== 200) {
			result = await searchHub(c, legacyFilter);
		}
	}
	if (result.status !== 200) {
		logCollector.add({ status: result.status });
		logCollector.addMessage(`Search-api responded with status '${result.status}'`);
		logCollector.emitError({ event: "page_details.hub_search_upstream_error", outcome: "error" });
		return c.text(logCollector.message ?? "Search-api error", 400);
	}
	if (!result.latest || result.count === 0) {
		logCollector.addMessage(`No item for ${target.hub} hub '${target.name}'`);
		logCollector.emitError({ event: "page_details.hub_search_empty", outcome: "error" });
		return c.text(logCollector.message ?? "No item found", 400);
	}
	logCollector.emit({ event: "page_details.hub_hit", outcome: "success" });
	return c.json(hubPageDetails(target.hub, displayName, result.count, c.req.url, result.latest));
}