import { ActionContext } from "./ActionContext";
import { LogCollector } from "./LogCollector";
import { oDataSearchModel } from "./oDataSearchModel";
import { GuidService } from "./guid-service";
import { IPageDetails } from "./ipage-details";
import { ShortnerRecord } from "./ShortnerRecord";
import { AddResponseHeaders } from "./AddResponseHeaders";
import {
	buildBrandedOgImageUrl,
	isImageRemovedToken,
	shareImageFromStorage,
	toShareImageStorage,
	type SearchEpisodeImageFields
} from "./episodeShareImage";
import {
	inferOgPlatforms,
	resolveOgPlatformsForCard,
	serializeOgPlatforms,
	type OgPlatformSource
} from "./ogCardPlatforms";
import { formatOgDuration, formatOgReleaseDate } from "./ogShareImageMeta";
import {
	catalogueHubPageDetailsTarget,
	decodePageDetailsSegment,
	getHubPageDetails,
	getNewsShowHubPageDetails,
	isCatalogueIdSegment,
	isNewsPodcastEpisodeOf,
	isWellFormedItemId,
	newsShowMatchesSegment
} from "./hubPageDetails";
import { pageSearchUsesD1, queryPageSearch } from "./pageSearch";
import { playableCardTitle, playableLookupFilters, playableLookupPrefersSeries } from "./playableSearchFields";

/**
 * Page-details for SSR / OG tags.
 * - Existing shortener KV: never rewrite; use image for og:image only if already on the record.
 * - Missing KV: fall back to search, create the record (incl. search-index image encoding), then use it.
 * - When an image exists, `image` is the Api `/og-image` composed-card URL.
 * - OG platform chips are resolved from live search on every request (KV `platforms` is create-time only).
 */
function searchHitToPlatformSource(episode: Record<string, unknown>): OgPlatformSource {
	const str = (key: string): string | undefined => {
		const value = episode[key];
		return typeof value === "string" ? value : undefined;
	};
	return {
		youtube: str("youtube"),
		youtubeId: str("youtubeId") ?? str("youTubeId"),
		youTubeId: str("youTubeId"),
		spotify: str("spotify"),
		spotifyId: str("spotifyId"),
		apple: str("apple"),
		appleId: str("appleId"),
		bbc: str("bbc"),
		image: str("image"),
		svc: str("svc")
	};
}

/**
 * The year to show for a news report dated only by year (`releaseYearOnly`, cultpodcasts/RedditPodcastPoster#2024):
 * its `release` is 1 January of that year, which must not be shown as a date. Undefined for a full date.
 */
function yearOnlyRelease(searchHit?: Record<string, unknown>): string | undefined {
	if (searchHit?.releaseYearOnly !== true || typeof searchHit.release !== "string") {
		return undefined;
	}
	return /^(\d{4})-/.exec(searchHit.release)?.[1];
}

/**
 * Page-details from a shortener KV record (never rewritten). RPP #1500: when the live search hit says a curator
 * removed the image (`-`), the stored KV art is stale, so no share image is returned (site default) — read-only,
 * the KV record is left as it is. Likewise a hit marked year only shows the year, whatever date the record holds
 * (Api#479).
 */
export function pageDetailsFromKv(
	podcastName: string,
	meta: ShortnerRecord,
	requestUrl: string,
	searchHit?: Record<string, unknown>
): IPageDetails {
	const imageRemoved = isImageRemovedToken(typeof searchHit?.image === "string" ? searchHit.image : undefined);
	const share = imageRemoved ? undefined : shareImageFromStorage(meta);
	const platforms = resolveOgPlatformsForCard(
		{
			platforms: meta.platforms,
			youtubeId: meta.youtubeId,
			image: meta.image
		},
		searchHit ? searchHitToPlatformSource(searchHit) : undefined
	);
	const releaseDate = yearOnlyRelease(searchHit) ?? meta.releaseDate;
	const image = share?.image
		? buildBrandedOgImageUrl(requestUrl, share.image, share.imageAspect, {
				title: meta.episodeTitle,
				podcast: podcastName,
				duration: formatOgDuration(meta.duration),
				date: formatOgReleaseDate(releaseDate),
				platforms: platforms || undefined
			})
		: undefined;
	return {
		description: podcastName,
		title: `${meta.episodeTitle} | ${podcastName}`,
		releaseDate,
		duration: meta.duration,
		image,
		imageAspect: imageRemoved ? undefined : share?.imageAspect ?? meta.imageAspect
	};
}

function isSameItemId(found: unknown, requested: string): boolean {
	return typeof found === "string" && found.toLowerCase() === requested.toLowerCase();
}

async function lookupSearchEpisode(
	c: ActionContext,
	logCollector: LogCollector,
	podcastName: string,
	episodeId: string
): Promise<{ status: number; episode?: Record<string, unknown> }> {
	const [seriesFilter, legacyFilter] = playableLookupFilters(podcastName, episodeId);
	const bySeries = await runFilter(c, logCollector, seriesFilter);
	// In D1 `podcastName` is the same column as `seriesName`, so asking again could only repeat a failure.
	if (pageSearchUsesD1(c.env) || playableLookupPrefersSeries(bySeries)) {
		return bySeries;
	}
	return runFilter(c, logCollector, legacyFilter);
}

async function runFilter(
	c: ActionContext,
	logCollector: LogCollector,
	filter: string
): Promise<{ status: number; episode?: Record<string, unknown> }> {
	const search: oDataSearchModel = {
		search: "",
		filter,
		orderby: "release desc",
		skip: "0"
	};
	const response = await queryPageSearch(c.env, search, logCollector);
	if (response.status !== 200) {
		return { status: response.status };
	}
	const searchJson = await response.json<{ value?: Record<string, unknown>[] }>();
	if (searchJson.value && searchJson.value.length === 1) {
		return { status: 200, episode: searchJson.value[0] };
	}
	return { status: 200 };
}

function searchUpstreamError(c: ActionContext, logCollector: LogCollector, status: number): Response {
	logCollector.add({ status });
	logCollector.addMessage(`Search-api responded with status '${status}'`);
	logCollector.emitError({ event: "page_details.search_upstream_error", outcome: "error" });
	return c.text(logCollector.message ?? "Search-api error", 400);
}

export async function getPageDetails(c: ActionContext): Promise<Response> {
	const logCollector = new LogCollector();
	logCollector.collectRequest(c);
	logCollector.add({ route: "getPageDetails" });
	AddResponseHeaders(c, { methods: ["GET", "OPTIONS"] });

	const episodeId = c.req.param("episodeId");
	const hub = catalogueHubPageDetailsTarget(c.req.param("podcastName"), episodeId);
	if (hub) {
		return getHubPageDetails(c, logCollector, hub);
	}
	const podcastName = decodeURIComponent(c.req.param("podcastName") ?? "");
	return getEpisodePageDetails(c, logCollector, podcastName, episodeId);
}

function newsOutletSegment(c: ActionContext): string | undefined {
	return decodePageDetailsSegment(c.req.param("outlet")) || undefined;
}

/**
 * `GET /pagedetails/news/{outlet}/{second}` (cultpodcasts/RedditPodcastPoster#1652). One shape, two meanings:
 * - `{second}` is a UUID or catalogue short id: a **desk item** of the outlet (`/news/{outlet}/{id}`), served exactly
 *   as the episode path serves `/pagedetails/{outlet}/{id}`.
 * - anything else: the NewsShow or news podcast hub `/news/{outlet}/{show}` ({@link getNewsShowHubPageDetails}); never the org hub
 *   (that is `/pagedetails/news/{outlet}`) and never a fall-through when the show is unknown.
 */
export async function getNewsNestedPageDetails(c: ActionContext): Promise<Response> {
	const logCollector = new LogCollector();
	logCollector.collectRequest(c);
	logCollector.add({ route: "getNewsNestedPageDetails" });
	AddResponseHeaders(c, { methods: ["GET", "OPTIONS"] });

	const outlet = newsOutletSegment(c);
	const second = decodePageDetailsSegment(c.req.param("second"));
	if (!outlet || !second) {
		logCollector.addMessage(`Missing outlet or show/id from request to api. Outlet: '${outlet}', second: '${second}'`);
		logCollector.emitError({ event: "page_details.missing_params", outcome: "error" });
		return c.text(logCollector.message ?? "Missing outlet or show", 400);
	}
	if (isCatalogueIdSegment(second)) {
		return getEpisodePageDetails(c, logCollector, outlet, second);
	}
	return getNewsShowHubPageDetails(c, logCollector, outlet, second);
}

/**
 * `GET /pagedetails/news/{outlet}/{show}/{id}`: a report that sits under a NewsShow. The item is looked up under
 * the outlet (the episode path) and must belong to the show in the path: its `newsShowId`/`newsShowName` has to match
 * `{show}` (name or RPP slug, {@link newsShowMatchesSegment}). **A mismatch is 400 "No item found"**, so a report
 * is only ever served under its own outlet and show (a desk report under a show path, a report of another show, or
 * another outlet's report); the website's moved-kind canonicalisation sends the reader to the right path instead
 * of this endpoint guessing. `{id}` that is not a UUID / short id is "No item found" too.
 *
 * The same path is a news podcast episode, `/news/{outlet}/{podcast}/{id}` (#1672, ADR 0008): its id has no kind
 * prefix, it is looked up under the podcast and its `newsOrganisationName` must be the outlet. D1 only.
 */
export async function getNewsShowItemPageDetails(c: ActionContext): Promise<Response> {
	const logCollector = new LogCollector();
	logCollector.collectRequest(c);
	logCollector.add({ route: "getNewsShowItemPageDetails" });
	AddResponseHeaders(c, { methods: ["GET", "OPTIONS"] });

	const outlet = newsOutletSegment(c);
	const show = decodePageDetailsSegment(c.req.param("show"));
	const id = decodePageDetailsSegment(c.req.param("id"));
	if (!outlet || !show || !id) {
		logCollector.addMessage(
			`Missing outlet, show or id from request to api. Outlet: '${outlet}', show: '${show}', id: '${id}'`
		);
		logCollector.emitError({ event: "page_details.missing_params", outcome: "error" });
		return c.text(logCollector.message ?? "Missing outlet, show or id", 400);
	}
	if (!isCatalogueIdSegment(id)) {
		logCollector.addMessage(`'${id}' is not an episode id or short id`);
		logCollector.emitError({ event: "page_details.search_empty", outcome: "error" });
		return c.text("No item found", 400);
	}
	// A report's short id carries its kind; a GUID or an unprefixed short id may be a podcast episode.
	const parsed = new GuidService().parseCatalogueShortId(id);
	if (pageSearchUsesD1(c.env) && isWellFormedItemId(id) && !parsed?.contentKind) {
		const guid = (parsed?.id ?? id).toLowerCase();
		const underPodcast = await lookupSearchEpisode(c, logCollector, show, guid);
		// A 400 is an index without the field: nothing there is a news podcast episode.
		if (underPodcast.status !== 200 && underPodcast.status !== 400) {
			return searchUpstreamError(c, logCollector, underPodcast.status);
		}
		if (underPodcast.episode && isNewsPodcastEpisodeOf(underPodcast.episode, outlet)) {
			return getEpisodePageDetails(c, logCollector, show, id, undefined, underPodcast);
		}
	}
	return getEpisodePageDetails(c, logCollector, outlet, id, (episode) => {
		const showId = episode["newsShowId"];
		const showName = episode["newsShowName"];
		return (
			typeof showId === "string" &&
			typeof showName === "string" &&
			newsShowMatchesSegment({ id: showId, name: showName }, show)
		);
	});
}

/**
 * The episode / playable lookup shared by `/pagedetails/{podcastName}/{episodeId}` and the nested news item routes.
 * `accept` (nested show items) is checked against the live search hit before anything is served, including a KV hit;
 * a missing hit or a refusal is "No item found".
 */
async function getEpisodePageDetails(
	c: ActionContext,
	logCollector: LogCollector,
	podcastName: string,
	requestedId: string | undefined,
	accept?: (episode: Record<string, unknown>) => boolean,
	found?: { status: number; episode?: Record<string, unknown> }
): Promise<Response> {
	if (!requestedId || !podcastName) {
		logCollector.addMessage(
			`Missing episode-id or podcast-name from request to api. Podcast-name: '${podcastName}', episode-id '${requestedId}'`
		);
		logCollector.emitError({ event: "page_details.missing_params", outcome: "error" });
		return c.text(logCollector.message ?? "Missing episode-id or podcast-name", 400);
	}
	if (!isWellFormedItemId(requestedId)) {
		logCollector.addMessage("The id is not an episode id or short id");
		logCollector.emitError({ event: "page_details.search_empty", outcome: "error" });
		return c.text("No item found", 400);
	}
	// Search, the link key and the stored link all use the GUID: a short id is only another spelling of it.
	// Lower case, because search matches the id exactly.
	const episodeId = (new GuidService().parseCatalogueShortId(requestedId)?.id ?? requestedId).toLowerCase();

	let lookupResult = found;
	const lookupOnce = async () => (lookupResult ??= await lookupSearchEpisode(c, logCollector, podcastName, episodeId));
	if (accept) {
		const checked = await lookupOnce();
		if (checked.status !== 200) {
			return searchUpstreamError(c, logCollector, checked.status);
		}
		if (!checked.episode || !accept(checked.episode)) {
			logCollector.addMessage(
				`No item for episode-id '${episodeId}' under outlet '${podcastName}' that belongs to the requested show`
			);
			logCollector.emitError({ event: "page_details.search_empty", outcome: "error" });
			return c.text("No item found", 400);
		}
	}

	const key = new GuidService().toBase64(episodeId);
	const episodeKvWithMetaData = await c.env.shortner.getWithMetadata<ShortnerRecord>(key);
	const kvMeta = episodeKvWithMetaData?.metadata;
	const kvTitle = kvMeta?.episodeTitle;
	const kvExists = episodeKvWithMetaData != null && episodeKvWithMetaData.value != null;
	const requestUrl = c.req.url;

	if (kvExists && kvTitle && kvMeta) {
		logCollector.addMessage(
			`Found kv-meta-data with key '${key}'. podcast-name: '${podcastName}', episode-title: '${kvTitle}', episode-id: '${episodeId}', hasShareImage=${!!shareImageFromStorage(kvMeta)}.`
		);
		const lookup = await lookupOnce();
		if (lookup.episode) {
			logCollector.addMessage("Resolved OG platforms from live search (KV metadata left unchanged).");
		}
		logCollector.emit({ event: "page_details.kv_hit", outcome: "success" });
		return c.json(pageDetailsFromKv(podcastName, kvMeta, requestUrl, lookup.episode));
	}

	if (kvExists) {
		logCollector.addMessage(`KV key '${key}' exists but metadata incomplete; leaving unchanged and not recreating.`);
		if (kvMeta) {
			const lookup = await lookupOnce();
			logCollector.emit({ event: "page_details.kv_incomplete", outcome: "success" });
			return c.json(pageDetailsFromKv(podcastName, kvMeta, requestUrl, lookup.episode));
		}
		logCollector.emitError({ event: "page_details.kv_missing_title", outcome: "error" });
		return c.text(logCollector.message ?? "Missing kv-meta-data", 400);
	}

	const lookup = await lookupOnce();
	if (lookup.status == 200) {
		// A link is only stored for the item that was asked for.
		if (lookup.episode && isSameItemId(lookup.episode.id, episodeId)) {
			const episode = lookup.episode;
			const releaseRaw = typeof episode.release === "string" ? episode.release : "";
			const dateComponents = releaseRaw.split("T")[0].split("-");
			const releaseDate =
				yearOnlyRelease(episode) ??
				(dateComponents.length === 3
					? `${dateComponents[2]}/${dateComponents[1]}/${dateComponents[0]}`
					: releaseRaw);
			const storage = toShareImageStorage(episode as SearchEpisodeImageFields);
			const fromSearch = searchHitToPlatformSource(episode);
			const platforms = serializeOgPlatforms(
				inferOgPlatforms({
					...fromSearch,
					youtubeId: fromSearch.youtubeId ?? storage?.youtubeId,
					image: storage?.image
				})
			);
			const shortnerRecord: ShortnerRecord = {
				episodeTitle: playableCardTitle(episode),
				releaseDate: releaseDate,
				duration: typeof episode.duration === "string" ? episode.duration : undefined,
				image: storage?.image,
				youtubeId: storage?.youtubeId,
				imageAspect: storage?.imageAspect,
				platforms: platforms || undefined
			};
			logCollector.addMessage(
				"Found item-in-search; creating new shortener KV (incl. share image when available)."
			);
			const encodedPodcastName = encodeURIComponent(podcastName)
				.replaceAll("(", "%28")
				.replaceAll(")", "%29");
			await c.env.shortner.put(key, `${encodedPodcastName}/${episodeId}`, { metadata: shortnerRecord });
			logCollector.addMessage(`Stored kv item with key '${key}'`);
			logCollector.emit({ event: "page_details.search_hit", outcome: "success" });
			return Response.json(pageDetailsFromKv(podcastName, shortnerRecord, requestUrl, episode));
		}
		logCollector.addMessage(
			`No item for episode-uuid '${episodeId}' and podcast-name '${podcastName}'`
		);
		logCollector.emitError({ event: "page_details.search_empty", outcome: "error" });
		return c.text(logCollector.message ?? "No item found", 400);
	}

	return searchUpstreamError(c, logCollector, lookup.status);
}
