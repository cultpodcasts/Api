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
 * dropped, the rest of the spaces become `_`, lower-cased. The `/news/{slug}` of a show is this value, unless RPP
 * stored a different key (a `_2` collision suffix, or a key kept after a rename), which this copy cannot know:
 * see cultpodcasts/RedditPodcastPoster#1651.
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
 * The words of a `/news/{name}` segment as full-text query terms. Punctuation and separators become spaces, but a
 * straight apostrophe between two letters or digits stays, so `Don't` is queried as `don't` (what `en.lucene`
 * indexes). `Today's` is indexed as `today`; the lookup uses `searchMode: any`, so it still finds that.
 */
function newsShowSearchTerms(input: string): string {
	return input
		.replace(/[^\p{L}\p{N}']+/gu, " ")
		.replace(/(?<![\p{L}\p{N}])'+|'+(?![\p{L}\p{N}])/gu, " ")
		.replace(/\s+/g, " ")
		.trim();
}

/**
 * Resolves the `/news/{name}` segment to a NewsShow by name or slug before the org hub is tried.
 *
 * The Worker has no read path to the public `newsshow-{slug}.json` files (RPP's PublicDatabasePublisher writes them
 * to a git folder, not R2/KV) and the Azure `GET /newsshow/{id}` is curator-only. The search index is the one source
 * the Worker already reads: `NewsReport` documents carry `newsShowId` + `newsShowName`.
 *
 * 1. Candidates: the segment's words are matched full-text against `newsShowName` (searchable, not filterable) with
 *    `searchMode: any`. `en.lucene` drops possessives (`Today's` is indexed as `today`) and keeps `Don't` as
 *    `don't`, while the slug form of a name has lost its punctuation and accents (`dont`, `todays`, `caf` from
 *    `Café`). Requiring every word (`all`) would miss those names. Loose recall is safe: step 2 is the gate,
 *    and BM25 field-length normalisation keeps the exact show's reports at the top of `top: 100`.
 * 2. Gate: a candidate show is accepted when its name equals the segment (trimmed, case-insensitive) or its RPP slug
 *    ({@link newsShowSlug}) is one of the segment's slug forms. The name match is what makes non-Latin names work
 *    (`新聞` has an `id_…` slug, so `/news/新聞` can never match by slug). RPP keeps show names unique
 *    case-insensitively across all organisations (`NewsShowService.CreateAsync` rejects a duplicate), so a name match
 *    is exact and wins over slug matches.
 * 3. Exactly one show wins. The ambiguous case is two **different** names with the same slug, for example
 *    `Evening Brief` and `Evening Brief!` (both `evening_brief`; RPP stores the second as `evening_brief_2`): a slug
 *    segment that fits both is not guessed at. The same name under two organisations cannot happen.
 *
 * Known limit (cultpodcasts/RedditPodcastPoster#1651): {@link newsShowSlug} is a TypeScript copy of RPP's
 * `FileKeyFactory` rule, so it cannot know the `_2` collision suffix or a key RPP kept after a rename. The durable fix
 * is a filterable `newsShowSlug` on the search document; this lookup then becomes one exact filter and the port,
 * the full-text query and the ambiguity case can go.
 *
 * Cost: this is one extra Azure AI Search call per `/news/{name}` render, and it is **not cached**. Cloudflare's
 * edge cache stores only GET and HEAD, so `cf.cacheEverything` / `cacheTtl` on {@link postSearch} do nothing for these
 * POST subrequests. Every organisation hub render therefore makes 2 uncached calls (this lookup + the `seriesName`
 * hub query; 3 with the legacy `podcastName` fallback). Accepted for now on the search Free tier; #1651 makes the
 * lookup a single exact filter.
 */
export async function resolveNewsShow(c: ActionContext, input: string): Promise<NewsShowResolution> {
	const words = newsShowSearchTerms(input);
	const wanted = newsShowSlugInputs(input);
	const wantedName = input.trim().toLowerCase();
	if (!words || wanted.length === 0) {
		return { outcome: "none" };
	}
	const response = await postSearch(c, {
		search: words,
		searchFields: "newsShowName",
		searchMode: "any",
		filter: `(contentKind eq '${hubContentKind.news}') and (newsShowId ne null)`,
		select: "newsShowId,newsShowName",
		skip: "0",
		top: 100
	});
	if (response.status !== 200) {
		return { outcome: "unavailable", status: response.status };
	}
	const json = await response.json<{ value?: { newsShowId?: unknown; newsShowName?: unknown }[] }>();
	const byName = new Map<string, NewsShowIdentity>();
	const bySlug = new Map<string, NewsShowIdentity>();
	for (const hit of json.value ?? []) {
		if (typeof hit.newsShowId !== "string" || typeof hit.newsShowName !== "string") {
			continue;
		}
		const show = { id: hit.newsShowId, name: hit.newsShowName };
		if (hit.newsShowName.trim().toLowerCase() === wantedName) {
			byName.set(show.id, show);
		}
		if (wanted.includes(newsShowSlug(hit.newsShowName, hit.newsShowId))) {
			bySlug.set(show.id, show);
		}
	}
	// A name match is exact (RPP show names are unique case-insensitively) so it outranks slug matches.
	const matched = [...(byName.size > 0 ? byName : bySlug).values()];
	if (matched.length === 1) {
		return { outcome: "found", show: matched[0] };
	}
	return matched.length === 0 ? { outcome: "none" } : { outcome: "ambiguous", shows: matched };
}

type HubSearch = { status: number; count: number; latest?: Record<string, unknown> };

/**
 * POSTs one Azure AI Search query. The `cf` cache options are kept for parity with `getPageDetails`, but Cloudflare's
 * edge cache stores only GET and HEAD responses, so they have no effect on this POST: every call reaches Azure.
 */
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
 * `/news/{name}` resolves a NewsShow first (name or slug, see {@link resolveNewsShow}) and filters
 * `contentKind=NewsReport AND newsShowId={show}`. Anything else stays the org hub (`seriesName`, with the legacy
 * `podcastName` fallback). TV hubs are untouched.
 *
 * **The show wins.** RPP allocates file keys per kind (`news-x` and `newsshow-x` are separate claims), so a news
 * organisation and a show can share a name or slug. Because the show is tried first, that organisation's hub page
 * details are not reachable on `/news/{name}` while the show exists. This matches the website's `/news/{name}`
 * precedence; whether RPP should prevent the overlap is raised in cultpodcasts/RedditPodcastPoster#1651.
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