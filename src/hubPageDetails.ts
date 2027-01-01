import { odata } from "./odataTag";
import { ActionContext } from "./ActionContext";
import { buildBrandedOgImageUrl, resolveShareImageAspect, resolveShareImageAbsoluteUrl, type SearchEpisodeImageFields } from "./episodeShareImage";
import { GuidService } from "./guid-service";
import { IPageDetails } from "./ipage-details";
import { LogCollector } from "./LogCollector";
import { pageSearchUsesD1, queryPageSearch } from "./pageSearch";

/**
 * `/news/{outlet}` (NewsReport organisation hub), `/news/{outlet}/{show}` (NewsShow hub, see
 * {@link getNewsShowHubPageDetails}) and `/tv/{name}` (TvShowEpisode). Film has no hub.
 */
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
 * A path segment as a name. Same double decode as podcastName: the Worker router decodes once, and the website
 * pre-encodes "'" as %27 before encodeURIComponent, so a second decode yields the apostrophe. Trimmed.
 */
export function decodePageDetailsSegment(raw: string | undefined): string {
	const segment = raw ?? "";
	try {
		return decodeURIComponent(segment).trim();
	} catch {
		return segment.trim();
	}
}

/** True when the segment is an episode UUID or a catalogue short id (the item half of a 2-segment news path). */
export function isCatalogueIdSegment(segment: string): boolean {
	const guids = new GuidService();
	return Boolean(guids.getEpisodeUuid(segment) || guids.parseCatalogueShortId(segment));
}

const hyphenatedGuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 22 characters for an episode, 23 with a kind prefix (`GuidService.toCatalogueShortId`). */
const shortIdText = /^[A-Za-z0-9_-]{22,23}$/;

/**
 * True when an item id may be looked up: a hyphenated GUID of any version (the website decodes short ids into these)
 * or a catalogue short id.
 */
export function isWellFormedItemId(id: string): boolean {
	return hyphenatedGuid.test(id) || (shortIdText.test(id) && new GuidService().parseCatalogueShortId(id) !== null);
}

/**
 * `GET /pagedetails/{news|tv}/{name}` is a hub page, not an episode: the first segment is the hub and
 * the second is the outlet (news organisation) / TV show name. A second segment that is a UUID or a catalogue
 * short id stays on the episode path, so a podcast literally called "news" or "tv" keeps working. For `news`
 * the name is always an organisation: a NewsShow is only reachable nested under its outlet
 * (`/pagedetails/news/{outlet}/{show}`, cultpodcasts/RedditPodcastPoster#1652).
 */
export function catalogueHubPageDetailsTarget(
	firstSegment: string | undefined,
	secondSegment: string | undefined
): { hub: CatalogueHub; name: string } | null {
	if (firstSegment !== "news" && firstSegment !== "tv") {
		return null;
	}
	const name = decodePageDetailsSegment(secondSegment);
	if (!name || isCatalogueIdSegment(name)) {
		return null;
	}
	return { hub: firstSegment, name };
}

/** OData filters for an org / TV hub: seriesName first, podcastName when the live index lacks seriesName. */
export function hubPageDetailsFilters(hub: CatalogueHub, name: string): readonly [string, string] {
	const kind = hubContentKind[hub];
	return [
		odata`(seriesName eq ${name}) and (contentKind eq ${kind})`,
		odata`(podcastName eq ${name}) and (contentKind eq ${kind})`
	];
}

/**
 * OData filter for a NewsShow hub (#1616 slice 5): the show's reports by `newsShowId`, never `seriesName`
 * (which stays the owning organisation on a show's reports).
 */
export function newsShowHubFilter(newsShowId: string): string {
	return odata`(newsShowId eq ${newsShowId}) and (contentKind eq ${hubContentKind.news})`;
}

/**
 * OData filters for the episodes of news podcasts (cultpodcasts/RedditPodcastPoster#1672, ADR 0008). They are
 * ordinary `Episode` documents that carry the organisation.
 *
 * The shape decides which D1 index is read, so there is **no `contentKind eq`**: search D1 is never ANALYZEd, and with
 * it SQLite takes the kind index and walks every podcast episode. `contentKind ne 'NewsReport'` cannot pick an index;
 * it keeps a report out, for a podcast named like its organisation.
 */
const notAReport = odata`(contentKind ne ${"NewsReport"})`;

/** One podcast of the organisation, read by its `seriesName`. */
export function newsPodcastFilter(organisation: string, podcastName: string): string {
	return `${odata`(seriesName eq ${podcastName}) and (newsOrganisationName eq ${organisation})`} and ${notAReport}`;
}

/**
 * Every podcast of the organisation, **only to count or facet**: there is no index on the name, so
 * `newsOrganisationId ne null` reads just the rows that have an organisation. A page of it in release order would not:
 * SQLite walks the release index instead. Read items with {@link newsOrganisationEpisodesFilter}.
 */
export function newsOrganisationLookupFilter(organisation: string): string {
	return `(newsOrganisationId ne null) and ${odata`(newsOrganisationName eq ${organisation})`} and ${notAReport}`;
}

/** Every podcast episode of the organisation, by id: its index is in release order. */
export function newsOrganisationEpisodesFilter(newsOrganisationId: string): string {
	return `${odata`(newsOrganisationId eq ${newsOrganisationId})`} and ${notAReport}`;
}

/** True when the search hit is a news podcast episode of that organisation. */
export function isNewsPodcastEpisodeOf(episode: Record<string, unknown>, organisation: string): boolean {
	const owner = episode["newsOrganisationName"];
	return typeof owner === "string" && owner.trim().toLowerCase() === organisation.trim().toLowerCase();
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
 * True when `segment` names the show: its name equals the segment (trimmed, case-insensitive) or its RPP slug
 * ({@link newsShowSlug}) is one of the segment's slug forms. Shared by the show lookup and the item path check.
 */
export function newsShowMatchesSegment(show: NewsShowIdentity, segment: string): boolean {
	return (
		show.name.trim().toLowerCase() === segment.trim().toLowerCase() ||
		newsShowSlugInputs(segment).includes(newsShowSlug(show.name, show.id))
	);
}

/**
 * Resolves the `{show}` segment of `/news/{outlet}/{show}` to a NewsShow **within the organisation `organisation`**
 * (cultpodcasts/RedditPodcastPoster#1652). The flat `/news/{show}` form is gone: a show is only reachable under its
 * outlet, so a show that exists under another organisation resolves to `none` and is never leaked.
 *
 * The Worker has no read path to the public `newsshow-{slug}.json` files (RPP's PublicDatabasePublisher writes them
 * to a git folder, not R2/KV) and the Azure `GET /newsshow/{id}` is curator-only. The search index is the one source
 * the Worker already reads: `NewsReport` documents carry `newsShowId` + `newsShowName`.
 *
 * 1. Candidates, on D1: every show with a report under the organisation ({@link organisationShowsFromD1}).
 *    On Azure: the segment's words are matched full-text against `newsShowName` (searchable, not filterable) with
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
 * Organisation scope: the candidate query is also filtered on the outlet (`seriesName eq '{outlet}'`; on Azure then
 * `podcastName` when the live index lacks `seriesName`, as the org hub does), so only that organisation's shows are
 * candidates. Slug ambiguity is therefore judged inside one organisation.
 *
 * Cost: this is one extra search query per nested show hub render, and it is **not cached**. A show hub render
 * therefore makes 2 uncached queries (this lookup + the `newsShowId` hub query).
 */
export async function resolveNewsShow(
	c: ActionContext,
	input: string,
	organisation: string,
	logCollector?: LogCollector
): Promise<NewsShowResolution> {
	const words = newsShowSearchTerms(input);
	const wanted = newsShowSlugInputs(input);
	const wantedName = input.trim().toLowerCase();
	if (!words || wanted.length === 0 || !organisation.trim()) {
		return { outcome: "none" };
	}
	const candidates = pageSearchUsesD1(c.env)
		? await organisationShowsFromD1(c, organisation, logCollector)
		: await matchingShowsFromAzure(c, words, organisation);
	if (candidates.status !== 200) {
		return { outcome: "unavailable", status: candidates.status };
	}
	const byName = new Map<string, NewsShowIdentity>();
	const bySlug = new Map<string, NewsShowIdentity>();
	for (const hit of candidates.hits) {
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

type ShowHit = { newsShowId?: unknown; newsShowName?: unknown };

type ShowCandidates = { status: number; hits: ShowHit[] };

/** The most documents one D1 query returns. */
export const NEWS_SHOW_PAGE_SIZE = 1000;
/**
 * Bounds the queries one page makes (a Worker request may call a service binding only 32 times), so a show is looked
 * for among the newest 10,000 show reports of the organisation.
 */
export const NEWS_SHOW_MAX_PAGES = 10;

/**
 * The shows with reports under the organisation, from D1. `news_show_name` is not in the D1 full-text index and the
 * search Worker ignores `searchFields`, so the reports are listed by filter and the names matched here. The filter
 * is the same for every page (`skip` moves through it), so its bound parameters do not grow with the shows.
 */
async function organisationShowsFromD1(
	c: ActionContext,
	organisation: string,
	logCollector?: LogCollector
): Promise<ShowCandidates> {
	const filter = odata`(contentKind eq ${hubContentKind.news}) and (newsShowId ne null) and (seriesName eq ${organisation})`;
	const hits: ShowHit[] = [];
	for (let page = 0; page < NEWS_SHOW_MAX_PAGES; page++) {
		const response = await queryPageSearch(
			c.env,
			{
				search: "",
				filter,
				select: "newsShowId,newsShowName",
				skip: String(page * NEWS_SHOW_PAGE_SIZE),
				top: NEWS_SHOW_PAGE_SIZE
			},
			logCollector
		);
		if (response.status !== 200) {
			return { status: response.status, hits: [] };
		}
		const value = (await response.json<{ value?: ShowHit[] }>()).value ?? [];
		hits.push(...value);
		if (value.length < NEWS_SHOW_PAGE_SIZE) {
			break;
		}
	}
	return { status: 200, hits };
}

async function matchingShowsFromAzure(c: ActionContext, words: string, organisation: string): Promise<ShowCandidates> {
	const lookup = (organisationField: "seriesName" | "podcastName") =>
		queryPageSearch(c.env, {
			search: words,
			searchFields: "newsShowName",
			searchMode: "any",
			// Two templates: the tag quotes every value put into it, so a field name cannot be one.
			filter:
				organisationField === "seriesName"
					? odata`(contentKind eq ${hubContentKind.news}) and (newsShowId ne null) and (seriesName eq ${organisation})`
					: odata`(contentKind eq ${hubContentKind.news}) and (newsShowId ne null) and (podcastName eq ${organisation})`,
			select: "newsShowId,newsShowName",
			skip: "0",
			top: 100
		});
	let response = await lookup("seriesName");
	if (response.status !== 200) {
		response = await lookup("podcastName");
	}
	if (response.status !== 200) {
		return { status: response.status, hits: [] };
	}
	const json = await response.json<{ value?: ShowHit[] }>();
	return { status: 200, hits: json.value ?? [] };
}

type HubSearch = { status: number; count: number; latest?: Record<string, unknown> };

async function searchHub(c: ActionContext, logCollector: LogCollector, filter: string): Promise<HubSearch> {
	const response = await queryPageSearch(
		c.env,
		{ search: "", filter, orderby: "release desc", skip: "0", top: 1, count: true },
		logCollector
	);
	if (response.status !== 200) {
		return { status: response.status, count: 0 };
	}
	const json = await response.json<{ "@odata.count"?: number; value?: Record<string, unknown>[] }>();
	const latest = json.value?.[0];
	const count = typeof json["@odata.count"] === "number" ? json["@odata.count"] : json.value?.length ?? 0;
	return { status: 200, count, latest };
}

/**
 * The news podcast half of a hub. Only D1 carries the organisation on an episode, so on Azure there is nothing to ask.
 * A 400 is an index that does not know the field yet, which holds no news podcasts: the hub behaves as without them.
 */
async function searchNewsPodcast(
	c: ActionContext,
	logCollector: LogCollector,
	organisation: string,
	podcastName?: string
): Promise<HubSearch> {
	const nothing: HubSearch = { status: 200, count: 0 };
	if (!pageSearchUsesD1(c.env)) {
		return nothing;
	}
	let filter: string;
	if (podcastName === undefined) {
		const found = await findNewsOrganisationId(c, logCollector, organisation);
		if (found.status !== 200) {
			return found.status === 400 ? nothing : { status: found.status, count: 0 };
		}
		if (!found.id) {
			return nothing;
		}
		filter = newsOrganisationEpisodesFilter(found.id);
	} else {
		filter = newsPodcastFilter(organisation, podcastName);
	}
	const result = await searchHub(c, logCollector, filter);
	return result.status === 400 ? nothing : result;
}

/** The id the organisation's podcast episodes carry, if it has any. `top: 0` reads no page of them. */
async function findNewsOrganisationId(
	c: ActionContext,
	logCollector: LogCollector,
	organisation: string
): Promise<{ status: number; id?: string }> {
	const response = await queryPageSearch(
		c.env,
		{
			search: "",
			filter: newsOrganisationLookupFilter(organisation),
			skip: "0",
			top: 0,
			facets: ["newsOrganisationId,count:1"]
		},
		logCollector
	);
	if (response.status !== 200) {
		return { status: response.status };
	}
	const json = await response.json<{ "@search.facets"?: { newsOrganisationId?: { value?: unknown }[] } }>();
	const id = json["@search.facets"]?.newsOrganisationId?.[0]?.value;
	return { status: 200, id: typeof id === "string" ? id : undefined };
}

function counted(count: number, noun: string): string {
	return `${count} ${count === 1 ? noun : `${noun}s`}`;
}

function releasedAt(item?: Record<string, unknown>): string {
	return typeof item?.release === "string" ? item.release : "";
}

export function hubPageDetails(
	hub: CatalogueHub,
	name: string,
	count: number,
	requestUrl: string,
	latest?: Record<string, unknown>,
	contents: string = counted(count, hubItemNoun[hub])
): IPageDetails {
	const details: IPageDetails = {
		title: name,
		description: `${name} has ${contents} found by CultPodcasts.com`
	};
	const art = latest ? resolveShareImageAbsoluteUrl(latest as SearchEpisodeImageFields) : undefined;
	if (art && latest) {
		const aspect = resolveShareImageAspect(art, latest as SearchEpisodeImageFields);
		details.image = buildBrandedOgImageUrl(requestUrl, art, aspect, { title: name });
		details.imageAspect = aspect;
	}
	return details;
}


/** Shared tail of every hub response: upstream error and empty hub are 400 plain text, otherwise the hub details. */
function respondHub(
	c: ActionContext,
	logCollector: LogCollector,
	hub: CatalogueHub,
	label: string,
	displayName: string,
	result: HubSearch,
	contents?: string
): Response {
	if (result.status !== 200) {
		logCollector.add({ status: result.status });
		logCollector.addMessage(`Search-api responded with status '${result.status}'`);
		logCollector.emitError({ event: "page_details.hub_search_upstream_error", outcome: "error" });
		return c.text(logCollector.message ?? "Search-api error", 400);
	}
	if (!result.latest || result.count === 0) {
		logCollector.addMessage(`No item for ${hub} hub '${label}'`);
		logCollector.emitError({ event: "page_details.hub_search_empty", outcome: "error" });
		return c.text(logCollector.message ?? "No item found", 400);
	}
	logCollector.emit({ event: "page_details.hub_hit", outcome: "success" });
	return c.json(hubPageDetails(hub, displayName, result.count, c.req.url, result.latest, contents));
}

/**
 * Page details for a news organisation hub (`/news/{outlet}`) or a TV show hub (`/tv/{name}`). Read-only: no shortener
 * KV record (hubs have no short id). 400 "No item found" when the hub has no items, matching the episode path.
 *
 * The hub is `seriesName` (on Azure with the legacy `podcastName` fallback) and the kind. **A news name here is only ever an
 * organisation**: the flat `/news/{show}` route is dropped (cultpodcasts/RedditPodcastPoster#1652), so a show name
 * on its own has no reports under any organisation and returns "No item found". Shows resolve only through
 * {@link getNewsShowHubPageDetails}. TV hubs are untouched.
 *
 * An organisation with no reports but with news podcasts still has a hub (ADR 0008), described by their episodes.
 */
export async function getHubPageDetails(
	c: ActionContext,
	logCollector: LogCollector,
	target: { hub: CatalogueHub; name: string }
): Promise<Response> {
	const [seriesFilter, legacyFilter] = hubPageDetailsFilters(target.hub, target.name);
	let result = await searchHub(c, logCollector, seriesFilter);
	if (result.status !== 200 && !pageSearchUsesD1(c.env)) {
		result = await searchHub(c, logCollector, legacyFilter);
	}
	if (target.hub === "news" && result.status === 200 && result.count === 0) {
		const podcasts = await searchNewsPodcast(c, logCollector, target.name);
		if (podcasts.status !== 200 || podcasts.count > 0) {
			const contents = counted(podcasts.count, "episode");
			return respondHub(c, logCollector, target.hub, target.name, target.name, podcasts, contents);
		}
	}
	return respondHub(c, logCollector, target.hub, target.name, target.name, result);
}

/**
 * Page details for a NewsShow or news podcast hub `GET /pagedetails/news/{outlet}/{show}`
 * (cultpodcasts/RedditPodcastPoster#1652, #1672).
 *
 * A news podcast uses the same address as a show (ADR 0008). Its hub is the episodes with that `seriesName` under the
 * organisation. When a show and a podcast of the organisation share the name, the one page counts both, is titled with
 * the show's name and takes its art from the newest item of either.
 *
 * `{outlet}` is the organisation's display name (matched exactly on `seriesName`, then `podcastName`, as the org hub
 * does). `{show}` is resolved **within that organisation** ({@link resolveNewsShow}); exactly one show is a hit and
 * its hub filters `contentKind=NewsReport AND newsShowId={show}`, titled with the show's name.
 *
 * With no news podcast of the name, everything else is 400 "No item found", never a fall-through to the organisation hub (that is `/news/{outlet}`
 * alone): an unknown show, a show that lives under a different organisation (not leaked), or a slug that fits two
 * different shows of the organisation (not guessed at). A failing show lookup is 400 "Search-api error".
 */
export async function getNewsShowHubPageDetails(
	c: ActionContext,
	logCollector: LogCollector,
	outlet: string,
	show: string
): Promise<Response> {
	const label = `${outlet}/${show}`;
	const resolution = await resolveNewsShow(c, show, outlet, logCollector);
	if (resolution.outcome === "unavailable") {
		logCollector.add({ status: resolution.status });
		logCollector.addMessage(`news show lookup for '${label}' got status '${resolution.status}'`);
		logCollector.emitError({ event: "page_details.hub_search_upstream_error", outcome: "error" });
		return c.text(logCollector.message ?? "Search-api error", 400);
	}
	if (resolution.outcome !== "found") {
		const podcast = await searchNewsPodcast(c, logCollector, outlet, show);
		if (podcast.status !== 200 || podcast.count > 0) {
			const title = typeof podcast.latest?.seriesName === "string" ? podcast.latest.seriesName : show;
			const contents = counted(podcast.count, "episode");
			return respondHub(c, logCollector, "news", label, title, podcast, contents);
		}
		logCollector.addMessage(
			resolution.outcome === "ambiguous"
				? `news show '${label}' matches ${resolution.shows.length} shows of the organisation; not guessing`
				: `No news show '${show}' in organisation '${outlet}'`
		);
		logCollector.emitError({ event: "page_details.hub_search_empty", outcome: "error" });
		return c.text("No item found", 400);
	}
	logCollector.addMessage(`news show hub '${label}' resolved to show '${resolution.show.id}'`);
	const result = await searchHub(c, logCollector, newsShowHubFilter(resolution.show.id));
	if (result.status !== 200) {
		return respondHub(c, logCollector, "news", label, resolution.show.name, result);
	}
	// A failed podcast lookup does not take the show's page down with it.
	// By the show's own name: the segment may be its slug or differ in case, and `seriesName` is matched exactly.
	const podcast = await searchNewsPodcast(c, logCollector, outlet, resolution.show.name);
	if (podcast.count === 0) {
		return respondHub(c, logCollector, "news", label, resolution.show.name, result);
	}
	const both: HubSearch = {
		status: 200,
		count: result.count + podcast.count,
		latest: releasedAt(podcast.latest) > releasedAt(result.latest) ? podcast.latest : result.latest
	};
	const contents = [
		...(result.count > 0 ? [counted(result.count, "report")] : []),
		counted(podcast.count, "episode")
	].join(" and ");
	return respondHub(c, logCollector, "news", label, resolution.show.name, both, contents);
}
