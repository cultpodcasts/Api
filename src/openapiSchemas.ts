// pragma: allowlist secret
import { z } from "zod";
import {
	episodeDtoPersonMatchSchema,
	episodeDtoSchema as generatedEpisodeDtoSchema,
	episodeUpdateResponseSchema,
	personDtoSchema,
	publicEpisodeDtoSchema as generatedPublicEpisodeDtoSchema,
	searchIndexerStateSchema,
	serviceLinkDtoSchema,
	subjectMatchDtoSchema
} from "@cultpodcasts/contracts/zod";
import { CatalogueParentKind } from "./catalogueParentKind";
import { SearchEngine } from "./searchEngine";
import { DiscoverySubmitOutcomeState } from "./discoverySubmitOutcomeState";
import { streamingServiceKeys } from "../tests/fixtures/streaming-submit-contract";

/** Generated schemas used elsewhere in the worker, re-exported under the same package names (no rename aliases). */
export {
	episodeUpdateResponseSchema,
	personDtoSchema,
	searchIndexerStateSchema,
	serviceLinkDtoSchema
};

/**
 * OpenAPI/Zod contracts for the Cloudflare Api worker.
 * Known Azure/DTO / R2 / Search shapes are strict objects (no `.passthrough()` /
 * open records) so Swagger examples show real fields instead of additionalProp1/2/3.
 *
 * Azure Functions DTOs that RPP exports (`[ExportContract]`) come from `@cultpodcasts/contracts/zod`
 * and are generated from the C# (RedditPodcastPoster#1502). Do not copy them here; add OpenAPI
 * metadata by extending the generated schema. Everything else below is still hand-written
 * (docs/openapi-schemas-from-csharp.md).
 */

export const errorSchema = z.object({
	error: z.string().optional(),
	message: z.string().optional()
});

/**
 * ISO-8601 UTC instant ending in `Z` (e.g. `2026-10-08T21:30:00Z`).
 * Documented contract: the API emits only `Z` (zone-less and offset forms such as `+00:00` / `+01:00` do not match).
 * Enforced at runtime only where a handler `safeParse`s a request (hero-curation `expectedUpdatedAt`); everywhere else
 * this documents values proxied from RPP. OpenAPI: `format: date-time`, `pattern: Z$` and a `Z` example.
 */
const isoDateTime = z.string().datetime().meta({ example: "2026-10-08T21:30:00Z", pattern: "Z$" });

/**
 * EXCEPTION to UTC-only: ISO-8601 local date-time WITH its numeric offset, matching RPP's
 * `LocalOffsetDateTimeOffsetConverter`: `+01:00` in BST and `+00:00` in GMT, never `Z`.
 * Only for the discovery schedule's `slotStartUk`. Curators set discovery run times in their own local time,
 * and the UTC instant of a local run time moves when the clocks change, so the API keeps the local offset.
 * OpenAPI: `format: date-time`, an offset `pattern` and a `+01:00` example; the field description lives on `slotStartUk`.
 */
const localOffsetDateTime = z.string().datetime({ offset: true })
	.refine((value) => !/z$/i.test(value), { message: "Expected a numeric UTC offset (e.g. +01:00 or +00:00), not Z." })
	.meta({ example: "2026-10-08T22:30:00+01:00", pattern: "[+-]\\d{2}:\\d{2}$" });

/** Simple `{ message }` success/error bodies (bookmarks, etc.). */
export const messageResponseSchema = z.object({
	message: z.string()
});

export function jsonBody(schema: z.ZodType) {
	return {
		content: {
			"application/json": {
				schema
			}
		},
		required: true
	} as const;
}

/** Same as {@link jsonBody} but the body may be omitted (empty POST → Azure treats as `{}`). */
export function optionalJsonBody(schema: z.ZodType) {
	return {
		content: {
			"application/json": {
				schema
			}
		},
		required: false
	} as const;
}

export const searchRequestSchema = z.object({
	search: z.string().optional(),
	filter: z.string().optional(),
	skip: z.string().optional(),
	orderby: z.string().optional()
});

/**
 * UUID list returned on ambiguous GET-by-name 409 for podcast, TV show, and film
 * (Azure `Conflict(AmbiguousIds)`). POST /submit uses the same array shape.
 */
export const ambiguousIdsSchema = z.array(z.string().uuid());
export const ambiguousPodcastIdsSchema = ambiguousIdsSchema;

export const submitUrlRequestSchema = z.object({
	url: z.string().url(),
	podcastId: z.string().uuid().optional().nullable(),
	podcastName: z.string().optional().nullable(),
	parentKind: z
		.string()
		.regex(/^(NewsOrganisation|TvShow)$/i)
		.optional()
		.nullable()
		.describe("Attach to a news organisation or TV show instead of a podcast (RPP #1054): `NewsOrganisation` or `TvShow`, case-insensitive. Requires `submit` or `curate`; never combined with `podcastId` / `podcastName` (400)."),
	parentId: z.string().uuid().optional().nullable().describe("Guid of the `parentKind` row (404 when it is not one)."),
	parentName: z.string().optional().nullable().describe("Parent name, a check and log aid; `parentId` decides the target."),
	serviceLinkConflictDecision: z.enum(["overwrite", "create-new", "cancel"])
		.optional()
		.nullable()
		.describe(
			"Answer to a `serviceLinkConflict` hold (RPP #1416). Absent on the first submit. `overwrite` moves the stored episode's old links to a new episode with `approvalStatus: AwaitingApproval`, hidden until a curator approves it via the episode edit API (RPP #1484); `create-new` adds a separate episode; `cancel` writes nothing."
		),
	serviceLinkConflictEpisodeId: z.string().uuid()
		.optional()
		.nullable()
		.describe("With `overwrite`: the `serviceLinkConflict.episodeId` the curator answered for. Azure holds again if it no longer matches.")
});

export const submitUrlPrepareRequestSchema = z.object({
	url: z.string().url()
});

export const htmlFetchModeSchema = z.enum(["directHttp", "browserRendering"]);

/** Query `url` is validated by Azure SubmitUrl (absolute http/https), not Worker z.url(). */
export const submitUrlLookupQuerySchema = z.object({
	url: z.string()
});

/** Azure UrlMembershipLookupKinds / website SubmitUrlLookupKind. */
export const submitUrlLookupKindSchema = z.enum([
	"podcast-service",
	"streaming",
	"unrecognised"
]);

/**
 * Streaming ServiceKeys wire values (podcast-service platforms excluded).
 * Derived from the contract fixture so OpenAPI cannot drift from website/RPP copies.
 */
export const streamingServiceKeySchema = z.enum(streamingServiceKeys);

export const submitUrlPrepareResponseSchema = z.object({
	service: streamingServiceKeySchema,
	htmlFetchMode: htmlFetchModeSchema,
	podcastName: z.string().nullable(),
	title: z.string().nullable()
});

/**
 * Content-type fields Azure adds to any GET /submit/lookup arm (RPP SubmitUrlLookupResponse, epic RPP #1211 / G5-reject
 * RPP #1357). Each is omitted when null / false.
 */
const submitUrlLookupContentFields = {
	contentKind: z
		.string()
		.optional()
		.describe("Catalogue content kind the URL resolves to (e.g. `Episode`, `NewsReport`, `TvShowEpisode`, `Film`)."),
	parentName: z.string().optional().describe("Name of the matched news organisation / TV show, when the kind has a parent."),
	rejected: z
		.boolean()
		.optional()
		.describe("True when Azure would reject this URL on submit (e.g. a BBC News page with `submitContentTypes` on); a POST /submit returns 400."),
	message: z.string().optional().describe("Why the URL is rejected, for the submitter (with `rejected: true`)."),
	staged: z
		.object({
			id: z.string().uuid(),
			kind: z.string().optional().describe("The staged guess's content kind (`Episode`, `TvShowEpisode`, `Film`, `NewsReport`); omitted when the item has no guess.")
		})
		.optional()
		.describe(
			"RPP #1813, only with `submitStaging:Enabled`: the active staged item for this URL, shown only to its own submitter or a curator. " +
			"Per caller, so the response is `Cache-Control: private, no-store`. GET `/staged-submissions/{id}` for the item."
		),
	owner: z
		.object({
			title: z.string().nullable().optional().describe("The YouTube channel title; null or omitted for Spotify and Apple owners."),
			ids: z.object({
				spotifyShowId: z.string().optional(),
				applePodcastId: z.number().int().optional(),
				youTubeChannelId: z.string().optional()
			})
		})
		.optional()
		.describe(
			"RPP #1813, only with `submitStaging:Enabled`: the server-derived channel / show owner of an unknown Spotify, Apple or YouTube link that no podcast, news organisation or TV show claims, so the client can offer to create one."
		)
};

/**
 * GET /submit/lookup 200 — Cosmos URL membership (passthrough of Azure SubmitUrlLookupResponse).
 * Three arms match website SubmitUrlLookupResponse:
 * unique known / unknown (kind required) / ambiguous (not 409).
 * Streaming arms include `service` (ServiceKeys).
 */
export const submitUrlLookupKnownSchema = z
	.object({
		known: z.literal(true),
		podcastId: z.string().uuid(),
		podcastName: z.string(),
		kind: submitUrlLookupKindSchema.optional(),
		service: streamingServiceKeySchema.optional().nullable(),
		...submitUrlLookupContentFields
	})
	.strict();

export const submitUrlLookupUnknownSchema = z
	.object({
		known: z.literal(false),
		kind: submitUrlLookupKindSchema,
		ambiguous: z.literal(false).optional(),
		podcastName: z.string().optional().nullable(),
		service: streamingServiceKeySchema.optional().nullable(),
		...submitUrlLookupContentFields
	})
	.strict();

export const submitUrlLookupAmbiguousSchema = z
	.object({
		known: z.literal(false),
		ambiguous: z.literal(true),
		podcastIds: z.array(z.string().uuid()).min(1),
		kind: submitUrlLookupKindSchema.optional(),
		service: streamingServiceKeySchema.optional().nullable(),
		...submitUrlLookupContentFields
	})
	.strict();

/**
 * POST /submit 400 body. Validation failures carry `{ message }` (or `{ error }`); a content-type rejection
 * (RPP SubmitDispositionResponse, `SubmitUrlStatus.Rejected`) carries `{ contentKind?, rejected: true, message? }`.
 */
export const submitUrlBadRequestSchema = errorSchema.extend({
	contentKind: z.string().optional().describe("Content kind Azure classified the URL as (rejections only)."),
	rejected: z.boolean().optional().describe("True when Azure rejected the URL by content type (e.g. a BBC News page).")
});

/**
 * POST /submit 503 body: the backend refused because its name-redirect check was unavailable
 * (RPP #1800). Forwarded by the Worker only when `retryable` is `true`; bare gateway 502/503
 * stay a Worker 500 `{ error }`.
 */
export const submitUrlRetryableRefusalSchema = z.object({
	message: z.string().optional(),
	retryable: z.literal(true).describe("Always true on a forwarded 503: retry the submit shortly.")
}).passthrough();

export const submitUrlLookupResponseSchema = z.union([
	submitUrlLookupAmbiguousSchema,
	submitUrlLookupKnownSchema,
	submitUrlLookupUnknownSchema
]);

const discoveryDecisionMapSchema = z.record(z.string().uuid(), z.string()).optional().nullable();
const discoverySelectedKeyMapSchema = z.record(z.string().uuid(), z.string()).optional().nullable();

/** Discovery accept language/kind/identity re-POST fields shared by submit, apply and retry. */
const discoveryCreateDecisionFields = {
	languageDecisions: discoveryDecisionMapSchema.describe(
		"Discovery result id to add or continue after an unsupported-language prompt."
	),
	kindDecisions: discoveryDecisionMapSchema.describe(
		"Discovery result id to select, continue or cancel after a suggest-only kind prompt. continue keeps the item as a podcast. cancel drops it."
	),
	selectedKindKeys: discoverySelectedKeyMapSchema.describe(
		"Candidate key when kindDecisions is select (catalogue:film:{filmId}, catalogue:tvshow:{showId}, catalogue:newsreport:{organisationId}:{reportId}, tmdb:{id}, imdb:{id})."
	),
	identityDecisions: discoveryDecisionMapSchema.describe(
		"Discovery result id to select or continue after an ambiguous identity prompt."
	),
	selectedIdentityKeys: discoverySelectedKeyMapSchema.describe(
		"Candidate key when identityDecisions is select (e.g. tmdb:123)."
	)
};

/** Api.Dtos.DiscoverySubjectSuggestionInputDto: an advisory subject suggestion sent with a supervised submit (RPP #1995 / #1984). */
export const discoverySubjectSuggestionInputSchema = z.object({
	resultId: z.string().uuid().describe("A result in the submitted reports (accepted or not)."),
	subject: z.string().describe("Required, non-blank, max 200 characters (trimmed)."),
	reason: z.string().describe("Required, non-blank, max 1000 characters (trimmed)."),
	matchedTerms: z.array(z.string()).describe("Terms matched in the source material. [] allowed; max 20, each non-blank and max 200 characters; stored trimmed and de-duplicated (case-insensitive).")
});

/** Api.Dtos.DiscoverySubjectSuggestionDto: a stored advisory subject suggestion on a held result (RPP #1995 / #1984). */
export const discoverySubjectSuggestionSchema = z.object({
	id: z.string().uuid().describe("Server-assigned; used to remove the suggestion."),
	subject: z.string(),
	reason: z.string(),
	matchedTerms: z.array(z.string())
});

export const discoverySubmitRequestSchema = z.object({
	ids: z.array(z.string().uuid()),
	resultIds: z.array(z.string().uuid()),
	subjectSuggestions: z.array(discoverySubjectSuggestionInputSchema).optional().nullable().describe(
		"Advisory subject suggestions; honoured only on a curate:supervised submit (ignored otherwise). Max 10 per result, 100 per submission, no duplicate subject (case-insensitive) per result. Any rule failure is 400 { message } and nothing is held."
	),
	...discoveryCreateDecisionFields
});

export const discoveryScheduleUpdateRequestSchema = z.object({
	runTimes: z.array(z.string()),
	timeZoneId: z.string().optional().nullable(),
	enabled: z.boolean().optional().nullable()
});

export const discoveryScheduleResponseSchema = z.object({
	runTimes: z.array(z.string()),
	timeZoneId: z.string(),
	enabled: z.boolean(),
	isDefault: z.boolean(),
	nextRuns: z.array(z.object({
		slotId: z.string().describe("Display label such as `2026-10-08 22:30 UK`. Not an ISO-8601 timestamp."),
		slotStartUtc: isoDateTime.describe("Slot start as a UTC instant ending in `Z`."),
		slotStartUk: localOffsetDateTime.describe(
			"Same slot start as UK local wall-clock time with its UK offset (`+01:00` BST, `+00:00` GMT). Exception to UTC-only: run times are set in local time and move against UTC with daylight saving."
		)
	}))
});

/** Api.Dtos.SupportedLanguagesResponse */
const supportedLanguageSchema = z.object({
	code: z.string(),
	name: z.string()
});

export const supportedLanguageAddRequestSchema = z.object({
	name: z.string().min(1)
});

/**
 * Api.Dtos.EliminationTermsResponse (RPP #1975). Hand-written until the contracts package that exports it is adopted.
 * Lower-cased, de-duplicated, ordinal-sorted terms the indexer drops episodes for.
 */
export const eliminationTermsResponseSchema = z.object({
	terms: z.array(z.string())
});

/**
 * Api.Dtos.EliminationTermMatchesResponse (RPP #2120). Hand-written until the contracts package that exports it is
 * adopted.
 */
export const eliminationTermMatchesResponseSchema = z.object({
	term: z.string().describe("The term as it would be stored (trimmed, lower-cased)"),
	episodes: z.number().int(),
	tvShowEpisodes: z.number().int(),
	newsReports: z.number().int()
});

/** Api.Dtos.AddEliminationTermRequest (RPP #1975). Trimmed, 3-100 characters, stored lower-cased. */
export const eliminationTermAddRequestSchema = z.object({
	term: z.string().min(1),
	applyRetroactively: z.boolean().nullable().optional()
		.describe("True also marks removed, in the background, stored podcast episodes, TV episodes and news reports of any age that match (RPP #2072). Absent or false: the term applies only within the index period.")
});

/** Api.Dtos.ContentKindDto (RPP #1990): the catalogue content kinds an X post order can reference. */
export const xPostOrderKindSchema = z.enum(["Episode", "TvShowEpisode", "Film", "NewsReport"]);

/**
 * Api.Dtos.XPostOrderResponse (RPP #1990 / #1947). Hand-written until the contracts package that exports it is adopted.
 * The stored order, or an empty list when none was written. Entries may be stale (tweeted or aged out).
 */
export const xPostOrderResponseSchema = z.object({
	items: z.array(z.object({
		id: z.string().uuid(),
		kind: xPostOrderKindSchema,
		rank: z.number().int()
	})),
	updatedUtc: z.string().datetime().nullable().optional()
});

/**
 * Api.Dtos.XPostQueueResponse (RPP #2034 / #2009). Hand-written until the contracts package that exports it is adopted.
 * What is eligible for an X post now, in default order; the saved order is read from GET /x-post-order.
 */
export const xPostQueueResponseSchema = z.object({
	items: z.array(z.object({
		id: z.string().uuid(),
		kind: xPostOrderKindSchema,
		title: z.string(),
		parentName: z.string().describe("The podcast, TV show, news organisation or news show; a film's own name for a film."),
		release: isoDateTime,
		reason: z.enum(["Hero", "Release"]).describe("`Hero` ranks ahead of everything; `Release` is newest first."),
		fitsTodaysBudget: z.boolean().describe("A forecast: the item fits what is left of today's X budget, posting in this order.")
	}))
});

/** Api.Dtos.XPostOrderUpdateRequest (RPP #1990): the complete ordered list, first item posts first, at most 100. */
export const xPostOrderUpdateRequestSchema = z.object({
	items: z.array(z.object({
		id: z.string().uuid(),
		kind: xPostOrderKindSchema
	})).max(100)
});

export const supportedLanguagesResponseSchema = z.object({
	languages: z.array(supportedLanguageSchema),
	isDefault: z.boolean()
});

export const neutralCulturesResponseSchema = z.object({
	cultures: z.array(supportedLanguageSchema)
});

/** Api.Dtos.LanguageTitleCasingRulesResponse */
const knownTermSchema = z.object({
	literal: z.string(),
	pattern: z.string(),
	options: z.string().optional().nullable()
});

export const titleCasingRulesAddLowerCaseTermRequestSchema = z.object({
	term: z.string().min(1)
});

export const titleCasingRulesKnownTermRequestSchema = z.object({
	pattern: z.string(),
	options: z.string().optional().nullable()
});

export const titleCasingRulesAddIgnoredSubjectRequestSchema = z.object({
	term: z.string().min(1)
});

export const languageTitleCasingRulesResponseSchema = z.object({
	language: z.string(),
	lowerCaseTerms: z.array(z.string()),
	knownTerms: z.array(knownTermSchema),
	ignoredSubjects: z.array(z.string()).optional(),
	isDefault: z.boolean()
});

/** GET /mcp-lookups/known-terms/{language} (cultpodcasts/Api#455): the known terms only. */
export const mcpKnownTermsLanguageParam = z.object({ language: z.enum(["*", "en"]) });
export const mcpKnownTermsResponseSchema = z.object({
	language: z.string(),
	knownTerms: z.array(knownTermSchema),
	isDefault: z.boolean()
});

const heroEpisodeIdList = z.array(z.string().uuid()).min(1);

/**
 * PUT /hero-curation command. Omit a list to leave that list stored.
 * At least one of episodeIds or railSubjects is required.
 */
export const heroCurationUpdateRequestSchema = z.object({
	episodeIds: z.array(z.string().uuid()).optional().describe(
		"Ordered episode UUIDs. Omit to leave the stored hero list unchanged. Duplicates are removed. The list is capped at 50."
	),
	railSubjects: z.array(z.string().min(1).max(200)).optional().describe(
		"Ordered homepage rails. Each entry is a subject name or a relative day slot (day:0 is newest). Omit to leave the stored rails unchanged. Subject names are capped at 12. Day slots are kept."
	),
	expectedUpdatedAt: isoDateTime.optional().nullable().describe(
		"Compare-and-swap token from GET /hero-curation updatedAt (ISO-8601 UTC ending in `Z`). A non-null value that is not the same instant as updatedAt is 409 with an empty body. Fractional-second precision does not matter, but the value must be ISO-8601 UTC ending in `Z`. Omit this field or send null to write without compare-and-swap."
	)
});

/** POST /hero-curation/episodes command. No compare-and-swap. */
export const heroCurationAppendRequestSchema = z.object({
	episodeIds: heroEpisodeIdList.describe(
		"Episode UUIDs to add. An id already in the list stays in place. New ids are inserted at the front."
	)
});

/** DELETE /hero-curation/episodes command. Same JSON shape as append. No compare-and-swap. */
export const heroCurationDeleteEpisodesRequestSchema = z.object({
	episodeIds: heroEpisodeIdList.describe(
		"Episode UUIDs to remove. An id that is not in the list is ignored."
	)
});

/** GET /hero-curation query. The read model for this resource. */
export const heroCurationResponseSchema = z.object({
	episodeIds: z.array(z.string().uuid()).describe("Ordered hero episode UUIDs."),
	railSubjects: z.array(z.string()).describe(
		"Ordered homepage rails: subject names and relative day slots (day:0 is newest)."
	),
	updatedAt: isoDateTime.nullable().describe(
		"ISO-8601 compare-and-swap token for PUT /hero-curation. Null when the store has no timestamp."
	)
});

/** GET /hero-curation/episodes query (curate). */
export const heroCurationEpisodesResponseSchema = z.object({
	episodeIds: z.array(z.string().uuid()).describe("Ordered hero episode UUIDs.")
});

/** GET /discovery-curation — mirrors Api.Dtos.DiscoveryResponse. */
const discoveryResultUrlsSchema = z.object({
	spotify: z.string().url().optional().nullable(),
	apple: z.string().url().optional().nullable(),
	youtube: z.string().url().optional().nullable()
});

const discoverServiceSchema = z.enum(["Spotify", "ListenNotes", "YouTube", "Taddy"]);

const discoveryMatchingPodcastSchema = z.object({
	id: z.string().uuid().optional(),
	name: z.string(),
	visible: z.boolean(),
	visibleEpisodes: z.number(),
	kind: z.string().optional().nullable()
});

/**
 * Api.Dtos.SubjectMatchDto (generated). `source` is a C# string holding the PlayableSubjectMatch source enum name
 * (`Title`, `Description`, `PodcastDefault`), so the contract types it as a plain string.
 */
const episodeSubjectMatchSchema = subjectMatchDtoSchema
	.describe("Why a subject matched: the subject, the term (subject name or alias) that matched, and where it matched (`Title`, `Description` or `PodcastDefault`).");

const discoveryCurationItemSchema = z.object({
	id: z.string().uuid(),
	episodeName: z.string().optional().nullable(),
	showName: z.string().optional().nullable(),
	episodeDescription: z.string().optional().nullable(),
	showDescription: z.string().optional().nullable(),
	released: isoDateTime,
	duration: z.string().optional().nullable(),
	urls: discoveryResultUrlsSchema,
	subjects: z.array(z.string()),
	subjectMatches: z.array(episodeSubjectMatchSchema).optional().nullable().describe(
		"Why each subject matched. null = historic result recorded before match reasons existed; [] = no subject matches."
	),
	youTubeViews: z.number().optional().nullable(),
	youTubeChannelMembers: z.number().optional().nullable(),
	imageUrl: z.string().url().optional().nullable(),
	discoverService: z.array(discoverServiceSchema),
	enrichedTimeFromApple: z.boolean(),
	enrichedUrlFromSpotify: z.boolean(),
	youTubeChannelId: z.string().optional().nullable(),
	spotifyId: z.string().optional().nullable(),
	appleId: z.number().optional().nullable(),
	matchingPodcasts: z.array(discoveryMatchingPodcastSchema).optional().nullable(),
	acceptProbability: z.number().optional().nullable(),
	autoHidden: z.boolean(),
	needsCurator: z.boolean().optional().describe("A supervised submitter picked the card but it was not staged; omitted otherwise."),
	containsSyntheticMedia: z.boolean().optional().nullable(),
	guests: z.array(z.string()).optional().nullable(),
	subjectSuggestions: z.array(discoverySubjectSuggestionSchema).optional().nullable().describe(
		"Advisory subjects suggested for this result by the supervised submitter (GET /discovery-submissions/{id} only; omitted when none). Never applied to subjects or subjectMatches."
	)
});

/**
 * Api.Dtos.DiscoveryIdentityHoldCandidateDto (RPP #1703). Hand-written until the contracts package that exports the hold
 * DTOs is installed here; swap for the generated schemas then.
 */
export const discoveryIdentityHoldCandidateSchema = z.object({
	podcastId: z.string().uuid(),
	name: z.string().optional()
});

/** Api.Dtos.DiscoveryIdentityHoldDto: one ambiguous shared-channel video waiting for a podcast choice. `id` is the discovery result id. */
export const discoveryIdentityHoldSchema = z.object({
	id: z.string().uuid().describe("The discovery result id; use it in the resolve and dismiss routes."),
	discoveryResultsDocumentId: z.string().uuid().describe("The discovery report that holds the result."),
	createdUtc: isoDateTime,
	videoId: z.string().optional(),
	videoUrl: z.string().url().optional(),
	title: z.string().optional(),
	thumbnailUrl: z.string().url().optional(),
	channelId: z.string().optional(),
	channelTitle: z.string().optional(),
	candidates: z.array(discoveryIdentityHoldCandidateSchema).describe("The podcasts that share the channel; the curator's choice is one of these."),
	preselectedPodcastId: z.string().uuid().optional().describe("The candidate to select by default; omitted when none is obvious.")
});

/** Api.Dtos.DiscoveryIdentityHoldsResponse: open holds oldest first; `count` is the Discovery tab badge. */
export const discoveryIdentityHoldsResponseSchema = z.object({
	count: z.number().int(),
	holds: z.array(discoveryIdentityHoldSchema)
});

/** Api.Dtos.DiscoveryIdentityHoldResolveRequest: the chosen candidate podcast. */
export const discoveryIdentityHoldResolveRequestSchema = z.object({
	podcastId: z.string().uuid()
});

/** Api.Dtos.DiscoveryAwaitingReviewDto — a report held for supervisor review. */
export const discoveryAwaitingReviewSchema = z.object({
	id: z.string().uuid(),
	discoveryBegan: isoDateTime,
	resultCount: z.number().int()
}).describe("A discovery report held by a supervised curator's submission (state PendingSupervisor). Its results are excluded from `results`.");

export const discoveryCurationResponseSchema = z.object({
	ids: z.array(z.string().uuid()),
	results: z.array(discoveryCurationItemSchema),
	hiddenCount: z.number(),
	awaitingReview: z.array(discoveryAwaitingReviewSchema).optional().describe(
		"Reports held for supervisor review (PendingSupervisor). Their results are excluded from `results`."
	)
});

/** GET /flairs — R2 map keyed by Reddit flair template id (Guid). */
export const flairSchema = z.object({
	text: z.string(),
	textEditable: z.boolean(),
	textColour: z.string(),
	backgroundColour: z.string()
});

export const flairsResponseSchema = z.record(z.string().uuid(), flairSchema);

/** GET /languages — R2 map of ISO 639-1 code → English display name. */
export const languagesResponseSchema = z.record(z.string(), z.string());

/** GET /bookmarks — episode ids for the authenticated user. */
export const bookmarksListResponseSchema = z.array(z.string().uuid());

export const catalogueParentKindSchema = z.nativeEnum(CatalogueParentKind);

export const podcastKindTransferRequestSchema = z.object({
	targetKind: catalogueParentKindSchema
});

/** POST 202/409 enqueue outcome statuses (RPP #1162). NotFound is HTTP 404, not a body status. */
export const podcastKindTransferEnqueueStatusSchema = z.enum(["Queued", "AlreadyRunning"]);

/** GET 200 job-status statuses (RPP #1162). Azure maps NotFound to HTTP 404. */
export const podcastKindTransferJobStatusSchema = z.enum([
	"Idle",
	"Queued",
	"Running",
	"Completed",
	"Failed",
	"Incomplete"
]);

/** POST /podcast/:id/kind — enqueue outcome (RPP #1162). Transfer runs on a queue; poll GET. */
export const podcastKindTransferEnqueueResponseSchema = z.object({
	status: podcastKindTransferEnqueueStatusSchema,
	parentId: z.string().uuid().optional().nullable(),
	targetKind: catalogueParentKindSchema.optional().nullable(),
	enqueuedUtc: z.string().datetime({ offset: true }).optional().nullable(),
	statusPath: z.string().optional().nullable().describe("Relative path for GET status, e.g. podcast/{id}/kind")
});

/** GET /podcast/:id/kind — job status query (RPP #1162). */
export const podcastKindTransferJobStatusResponseSchema = z.object({
	status: podcastKindTransferJobStatusSchema,
	parentId: z.string().uuid().optional().nullable(),
	targetKind: catalogueParentKindSchema.optional().nullable(),
	playableCount: z.number().int().optional(),
	failureIndexingPlayables: z.boolean().optional(),
	failureReason: z.string().optional().nullable(),
	enqueuedUtc: z.string().datetime({ offset: true }).optional().nullable(),
	startedUtc: z.string().datetime({ offset: true }).optional().nullable(),
	completedUtc: z.string().datetime({ offset: true }).optional().nullable()
});

/** Legacy alias — same shape as the enqueue command outcome after RPP #1162. */
export const podcastKindTransferResponseSchema = podcastKindTransferEnqueueResponseSchema;

/** EpisodeTvShowMoveRequest — RedditPodcastPoster Api.Dtos.EpisodeTvShowMoveRequest. Exactly one of tvShowId / tvShowName. */
export const episodeTvShowMoveRequestSchema = z.object({
	tvShowId: z.string().uuid().optional().nullable().describe("An existing TV show, by id."),
	tvShowName: z.string().optional().nullable().describe("A TV show by name (case-insensitive). Must not contain '/'."),
	createShow: z.boolean().optional().nullable().describe("With tvShowName: create the show when no show has the name (otherwise 404). An existing show with the name is joined."),
	publisher: z.string().optional().nullable().describe("Publisher of a show this move creates. Only valid with createShow."),
	title: z.string().optional().nullable().describe("TV episode title. Blank or missing keeps the episode title.")
});

/** EpisodeTvShowMoveResponse — command outcome (not the TV show read model). GET /tvshow/:id for the show. */
export const episodeTvShowMoveResponseSchema = z.object({
	tvShowId: z.string().uuid().optional().nullable().describe("The show that now holds the episode. On 409, the show the episode is already in."),
	tvShowName: z.string().optional().nullable().describe("Show name; the /tv/{name}/{shortId} slug."),
	episodeId: z.string().uuid().optional().nullable().describe("The TV episode id (same as the episode id)."),
	createdShow: z.boolean().optional().describe("True when this move created the show."),
	error: z.string().optional(),
	failureIndexing: z.boolean().optional(),
	emptiedNewsOrganisationId: z
		.string()
		.uuid()
		.optional()
		.nullable()
		.describe("Move of a news report only (POST /newsreport/:id/tvshow or /film): the source news organisation when the move took its last report, so the client can offer to retire it (PATCH /newsorganisation/:id with removed: true). Omitted when reports remain, the organisation is already removed or missing, the count failed, or on a re-send of a completed move."),
	retryable: z
		.boolean()
		.optional()
		.describe("True on a 409 whose cause is transient (the redirect store could not be read; nothing was written): re-send shortly. Omitted otherwise."),
	redirectKey: z
		.string()
		.optional()
		.describe("On a 409: the live `tv/{name}` redirect that blocked creating the TV show (RPP #1794). Nothing was written; pick another name or remove the redirect."),
	redirectTarget: z
		.string()
		.optional()
		.describe("Where `redirectKey` currently redirects to. Only with redirectKey.")
});

/**
 * EpisodePodcastMoveRequest — RedditPodcastPoster Api.Dtos.EpisodePodcastMoveRequest (RPP #1670).
 * Exactly one of targetPodcastId / targetPodcastName.
 */
export const episodePodcastMoveRequestSchema = z.object({
	targetPodcastId: z.string().uuid().optional().nullable().describe("An existing podcast, by id."),
	targetPodcastName: z
		.string()
		.optional()
		.nullable()
		.describe("A podcast by name (case-insensitive, trimmed). Must not contain '/'. Only podcasts are matched.")
});

/** EpisodePodcastMoveResponse — command outcome (not the episode read model). GET the episode under the target podcast. */
export const episodePodcastMoveResponseSchema = z.object({
	targetPodcastId: z.string().uuid().optional().nullable().describe("The podcast that now holds the episode."),
	targetPodcastName: z.string().optional().nullable().describe("Target podcast name; the /podcast/{name}/{shortId} slug."),
	episodeId: z.string().uuid().optional().nullable().describe("The episode id (unchanged; same public shortId)."),
	sitePath: z
		.string()
		.optional()
		.nullable()
		.describe("Canonical site path, e.g. `/podcast/New%20Name/{shortId}`."),
	error: z.string().optional(),
	failureIndexing: z.boolean().optional()
});

/** EpisodeNewsMoveRequest - RedditPodcastPoster Api.Dtos.EpisodeNewsMoveRequest. Exactly one of newsOrganisationId / newsOrganisationName. */
export const episodeNewsMoveRequestSchema = z.object({
	newsOrganisationId: z.string().uuid().optional().nullable().describe("An existing news organisation, by id."),
	newsOrganisationName: z
		.string()
		.optional()
		.nullable()
		.describe("A news organisation by name (case-insensitive, trimmed). Must not contain '/'. Only news organisations are matched."),
	createOrganisation: z
		.boolean()
		.optional()
		.nullable()
		.describe("With newsOrganisationName: create the organisation when no news organisation has the name (otherwise 404). An existing organisation with the name is joined and its publisher is not changed."),
	publisher: z.string().optional().nullable().describe("Publisher of an organisation this move creates. Only valid with createOrganisation; omitted means none.")
});

/** PodcastNewsMoveRequest - RedditPodcastPoster Api.Dtos.PodcastNewsMoveRequest: the episode ids to move plus the organisation target. */
export const podcastNewsMoveRequestSchema = episodeNewsMoveRequestSchema.extend({
	episodeIds: z
		.array(z.string().uuid())
		.min(1)
		.max(500)
		.describe("Episode ids of this podcast to move (1-500). Only these move; the podcast and its other episodes are kept.")
});

/** NewsReportOrganisationMoveRequest - RedditPodcastPoster Api.Dtos.NewsReportOrganisationMoveRequest (RPP #1397). */
export const newsReportOrganisationMoveRequestSchema = z.object({
	targetNewsOrganisationId: z.string().uuid().describe("The news organisation that receives the reports. Must exist, differ from the source and not be removed."),
	reportIds: z
		.array(z.string().uuid())
		.min(1)
		.max(500)
		.optional()
		.nullable()
		.describe("Report ids of the source organisation to move (1-500). Omitted moves the next 500; repeat until remainingReportCount is 0."),
	moveYouTubeChannels: z
		.boolean()
		.optional()
		.nullable()
		.describe("Also move the source's main and additional YouTube channels into the target's additionalYouTubeChannels (channels the target already has are skipped; the source's YouTube fields are cleared).")
});

/** NewsReportOrganisationMoveResponse - command outcome (RPP #1397). GET /newsorganisation/:id for either organisation. */
export const newsReportOrganisationMoveResponseSchema = z.object({
	sourceNewsOrganisationId: z.string().uuid().optional().nullable(),
	targetNewsOrganisationId: z.string().uuid().optional().nullable(),
	targetNewsOrganisationName: z.string().optional().nullable(),
	movedReportIds: z.array(z.string().uuid()).optional().describe("Report ids moved by this request (same ids, now in the target)."),
	alreadyMovedReportIds: z.array(z.string().uuid()).optional().describe("Requested ids already in the target only (a re-send)."),
	notFoundReportIds: z.array(z.string().uuid()).optional().describe("Requested ids not found anywhere. Any of these refuses the whole request (404)."),
	conflictReportIds: z
		.array(z.string().uuid())
		.optional()
		.describe("Requested ids that are a report of a third organisation, a TV episode or a film, or whose YouTube video the target already has as another report. Any of these refuses the whole request (409)."),
	remainingReportCount: z.number().int().optional().nullable().describe("Reports (removed included) still in the source after this request."),
	emptiedNewsOrganisationId: z
		.string()
		.uuid()
		.optional()
		.nullable()
		.describe("The source, when it now has no reports and is not removed, so the client can offer DELETE /newsorganisation/:id (admin)."),
	movedYouTubeChannelIds: z.array(z.string()).optional().nullable().describe("YouTube channel ids added to the target's additionalYouTubeChannels."),
	youTubeChannelMoveFailed: z
		.boolean()
		.optional()
		.describe("The reports moved but the channel move failed or was refused. Usually the source's channels were restored: re-send with moveYouTubeChannels to retry. When error says so (a main channel indexing another channel's playlist, or a failed restore), set the channels with PATCH /newsorganisation/:id."),
	error: z.string().optional().nullable(),
	failureIndexing: z.boolean().optional(),
	retryable: z
		.boolean()
		.optional()
		.describe("True on a 409 when an organisation is being indexed (nothing written): re-send shortly. Omitted for id conflicts (conflictReportIds), which a re-send cannot fix.")
});

/** Azure 409 body for DELETE /newsorganisation/:id while reports remain or it is being indexed (RPP #1397). */
export const newsOrganisationDeleteConflictSchema = z.object({
	message: z.string(),
	remainingReportCount: z.number().int().optional().describe("Reports still in the organisation. Omitted when the 409 is because it is being indexed."),
	retryable: z.boolean().optional().describe("True when the organisation is being indexed: retry shortly. Omitted while reports remain.")
});

/** Query of DELETE /newsorganisation/:id (RPP #1397). */
export const newsOrganisationDeleteQuerySchema = z.object({
	redirectToNewsOrganisationId: z
		.string()
		.uuid()
		.optional()
		.describe("The organisation the reports went to. When its name differs, the deleted organisation's name route redirects to it.")
});
/** EpisodeNewsMoveResponse - command outcome (not the news organisation read model). GET /newsorganisation/:id for the organisation. */
export const episodeNewsMoveResponseSchema = z.object({
	newsOrganisationId: z.string().uuid().optional().nullable().describe("The news organisation that now holds the reports."),
	newsOrganisationName: z.string().optional().nullable().describe("News organisation name."),
	createdOrganisation: z.boolean().optional().describe("True when this move created the news organisation."),
	episodeId: z.string().uuid().optional().nullable().describe("The moved episode id (the news report keeps it). Only on the single-episode route."),
	movedEpisodeIds: z.array(z.string().uuid()).optional().describe("Episode ids moved by this request (each is now a news report with the same id)."),
	alreadyMovedEpisodeIds: z.array(z.string().uuid()).optional().describe("Episode ids an earlier request already moved to this organisation (a re-send)."),
	notFoundEpisodeIds: z.array(z.string().uuid()).optional().describe("Requested ids that are not episodes of the podcast. Any of these refuses the whole request (404)."),
	conflictEpisodeIds: z
		.array(z.string().uuid())
		.optional()
		.describe("Requested ids that are already a TV episode, a film, or a news report of another organisation. Any of these refuses the whole request (409)."),
	error: z.string().optional(),
	failureIndexing: z.boolean().optional(),
	retryable: z
		.boolean()
		.optional()
		.describe("True on a 409 whose cause is transient (the redirect store could not be read; nothing was written): re-send shortly. Omitted otherwise."),
	redirectKey: z
		.string()
		.optional()
		.describe("On a 409: the live `news/{name}` redirect that blocked creating the news organisation (RPP #1788). Nothing was written; pick another name or remove the redirect."),
	redirectTarget: z
		.string()
		.optional()
		.describe("Where `redirectKey` currently redirects to. Only with redirectKey.")
});

export const podcastRenameRequestSchema = z.object({
	newPodcastName: z.string().min(1)
});

export const pushSubscriptionRequestSchema = z.object({
	endpoint: z.string().url(),
	expirationTime: z.number().optional().nullable(),
	keys: z.object({
		auth: z.string(),
		p256dh: z.string()
	})
});

/** ServiceUrls — RedditPodcastPoster.Models.Podcasts.ServiceUrls (response / absolute URIs). */
export const serviceUrlsSchema = z.object({
	spotify: z.string().url().optional().nullable(),
	apple: z.string().url().optional().nullable(),
	youtube: z.string().url().optional().nullable(),
	internetArchive: z.string().url().optional().nullable(),
	bbc: z.string().url().optional().nullable()
});

/** ServiceImageUrls — RedditPodcastPoster.Models.Podcasts.ServiceImageUrls */
export const serviceImageUrlsSchema = z.object({
	spotify: z.string().url().optional().nullable(),
	apple: z.string().url().optional().nullable(),
	youtube: z.string().url().optional().nullable(),
	other: z.string().url().optional().nullable()
});

/** @deprecated Prefer serviceImageUrlsSchema */
export const episodeImagesSchema = serviceImageUrlsSchema;

export const episodeServiceLinkSchema = z.object({ // pragma: allowlist secret
	url: z.string().url().optional().nullable(),
	image: z.string().url().optional().nullable()
});

export const episodeServicesSchema = z.record(z.string(), episodeServiceLinkSchema); // pragma: allowlist secret

/** Nested platform ids — presence of Spotify / Apple / YouTube, not a named URL slot. */
export const episodeIdsSchema = z.object({
	spotify: z.string().optional().nullable(),
	apple: z.number().optional().nullable(),
	youtube: z.string().optional().nullable()
});

/**
 * Patch URI: absolute URL, empty string (Angular clears with ''), or null.
 * Mirrors System.Uri? JSON on EpisodeChangeRequest.urls / images.
 */
const patchUriSchema = z.union([z.string().url(), z.literal(""), z.null()]).optional();

const serviceUrlsChangeSchema = z.object({
	spotify: patchUriSchema,
	apple: patchUriSchema,
	youtube: patchUriSchema,
	internetArchive: patchUriSchema,
	bbc: patchUriSchema
});

const serviceImageUrlsChangeSchema = z.object({
	spotify: patchUriSchema,
	apple: patchUriSchema,
	youtube: patchUriSchema,
	other: patchUriSchema
});

/** JsonStringEnumConverter — RedditPodcastPoster.Models.Podcasts.Service */
export const serviceEnumSchema = z.enum(["Spotify", "Apple", "YouTube", "Other"]);

/** JsonStringEnumConverter — RedditPodcastPoster.Models.Subjects.SubjectType */
export const subjectTypeSchema = z.enum(["Unset", "Canonical", "Meta"]);

/** Api.Models.ApprovalDecision (RPP #1484): a curator's decision on an episode held for approval. */
export const approvalDecisionSchema = z.enum(["Approve", "Reject"]);

/** Api.Dtos.YouTubeAlternateDto: one additional YouTube upload (RPP #1411). */
export const youTubeAlternateDtoSchema = z.object({
	youTubeId: z.string(),
	url: z.string().url(),
	image: z.string().url().optional().nullable(),
	title: z.string().optional().nullable(),
	channelId: z.string().optional().nullable(),
	channelName: z.string().optional().nullable(),
	release: z.string().optional().nullable(),
	duration: z.string().optional().nullable(),
	sourceEpisodeId: z.string().uuid().optional().nullable()
});

/** Api.Dtos.YouTubeAlternateChangeRequest: keep an existing upload or add one from a YouTube url. */
export const youTubeAlternateChangeSchema = z.object({
	youTubeId: z.string().optional().nullable(),
	url: z.string().optional().nullable(),
	title: z.string().optional().nullable(),
	channelName: z.string().optional().nullable()
});

/**
 * Additional YouTube keep-list on a playable PATCH (film already inlines the same fields; news report, TV episode
 * and podcast episode share this shape, RPP #1526).
 */
const additionalYouTubeChangeShape = {
	additionalYouTube: z.array(youTubeAlternateChangeSchema).optional().nullable()
		.describe("Additional YouTube uploads to keep, in display order (RPP #1411). Existing entries are identified by youTubeId; a new entry is added from a YouTube url. Omitted entries are removed; [] removes all. Send expectedAdditionalYouTubeIds with this field."),
	expectedAdditionalYouTubeIds: z.array(z.string()).optional().nullable()
		.describe("Additional YouTube ids the client last saw. When additionalYouTube is sent, a stored id not in this list is a 409 and nothing is saved."),
	promoteYouTubeId: z.string().optional().nullable()
		.describe("The YouTube id of an additional upload to swap into the primary services.youtube link. The previous primary becomes an additional upload.")
};

/** Extra YouTube uploads on a playable GET. Omitted when there are none. */
const additionalYouTubeDtoField = z.array(youTubeAlternateDtoSchema).optional().nullable()
	.describe("Extra YouTube uploads in display order (RPP #1411). Omitted when there are none.");

/** Api.Models.EpisodeChangeRequest */
export const episodeChangeRequestSchema = z.object({
	title: z.string().optional().nullable(),
	description: z.string().optional().nullable(),
	posted: z.boolean().optional().nullable(),
	tweeted: z.boolean().optional().nullable(),
	/**
	 * RPP #1934: clears the tweeted state and the stored tweet post id WITHOUT calling X (for a tweet already deleted
	 * on X, or when X's delete quota is exhausted). Idempotent; wins over `tweeted: false`; Posted and Bluesky are untouched.
	 */
	markUnTweeted: z.boolean().optional(),
	/** Same as tweeted: true sets the legacy Bluesky posted flag; true → false deletes the Bluesky post. */
	blueskyPosted: z.boolean().optional().nullable(),
	/** `unBluesky: true` is a backward-compat Bluesky delete alias for `blueskyPosted: false`. */
	unBluesky: z.boolean().optional().nullable(),
	ignored: z.boolean().optional().nullable(),
	removed: z.boolean().optional().nullable(),
	explicit: z.boolean().optional().nullable(),
	release: isoDateTime.optional().nullable(),
	duration: z.string().optional().nullable(),
	urls: serviceUrlsChangeSchema.optional().nullable(),
	images: serviceImageUrlsChangeSchema.optional().nullable(),
	services: episodeServicesSchema.optional().nullable(), // pragma: allowlist secret
	subjects: z.array(z.string()).optional().nullable(),
	searchTerms: z.string().optional().nullable(),
	hashTag: z.string().optional().nullable(),
	lang: z.string().optional().nullable(),
	guests: z.array(z.string()).optional().nullable(),
	approvalDecision: approvalDecisionSchema.optional().nullable()
		.describe(
			"Curator decision on an episode held for approval, e.g. a split-off (RPP #1484). `Approve` clears its `approvalStatus` (absent means approved): it becomes public and the posting jobs may post it under their usual rules (an old release falls outside the posting window and is not posted); approving an episode that is not held changes nothing. `Reject` sets `approvalStatus: Rejected`: it stays hidden, is never posted, and its search entry is removed. " +
			"400 when rejecting an episode that is not held, or when the decision contradicts `removed` (Approve with `removed: true`, Reject with `removed: false`). An episode held for approval cannot be made public with `removed: false`: approve it instead (400)."
		),
	...additionalYouTubeChangeShape
});

/** Api.Models.PersonChangeRequest */
export const personChangeRequestSchema = z.object({
	id: z.string().uuid().optional().nullable(),
	name: z.string().optional().nullable(),
	sortName: z.string().optional().nullable(),
	isOrganization: z.boolean().optional().nullable(),
	aliases: z.array(z.string()).optional().nullable(),
	twitterHandle: z.string().optional().nullable(),
	blueskyHandle: z.string().optional().nullable()
});

/** Api.Models.SubjectChangeRequest */
export const subjectChangeRequestSchema = z.object({
	id: z.string().uuid().optional().nullable(),
	aliases: z.array(z.string()).optional().nullable(),
	associatedSubjects: z.array(z.string()).optional().nullable(),
	name: z.string().optional().nullable(),
	enrichmentHashTags: z.array(z.string()).optional().nullable(),
	hashTag: z.string().optional().nullable(),
	redditFlairTemplateId: z.string().uuid().optional().nullable(),
	redditFlareText: z.string().optional().nullable(),
	subjectType: subjectTypeSchema.optional().nullable(),
	knownTerms: z.array(z.string()).optional().nullable()
});

/** Api.Models.PodcastChangeRequest */
export const podcastChangeRequestSchema = z.object({
	id: z.string().uuid().optional().nullable(),
	name: z.string().optional().nullable(),
	lang: z.string().optional().nullable(),
	removed: z.boolean().optional().nullable(),
	indexAllEpisodes: z.boolean().optional().nullable(),
	bypassShortEpisodeChecking: z.boolean().optional().nullable(),
	alwaysPromoteAsHero: z.boolean().optional().nullable(),
	releaseAuthority: serviceEnumSchema.optional().nullable(),
	unsetReleaseAuthority: z.boolean().optional().nullable(),
	primaryPostService: serviceEnumSchema.optional().nullable(),
	unsetPrimaryPostService: z.boolean().optional().nullable(),
	spotifyId: z.string().optional().nullable(),
	appleId: z.number().int().optional().nullable(),
	nullAppleId: z.boolean().optional().nullable(),
	youTubePublicationDelay: z.string().optional().nullable(),
	skipEnrichingFromYouTube: z.boolean().optional().nullable(),
	twitterHandle: z.string().optional().nullable(),
	blueskyHandle: z.string().optional().nullable(),
	enrichmentHashTags: z.array(z.string()).optional().nullable(),
	hashTag: z.string().optional().nullable(),
	titleRegex: z.string().optional().nullable(),
	descriptionRegex: z.string().optional().nullable(),
	episodeMatchRegex: z.string().optional().nullable(),
	episodeIncludeTitleRegex: z.string().optional().nullable(),
	defaultSubject: z.string().optional().nullable(),
	ignoreAllEpisodes: z.boolean().optional().nullable(),
	carriesFilms: z
		.boolean()
		.optional()
		.nullable()
		.describe(
			"Podcast carries films: discovery offers an existing film on an exact title match for results held by this podcast (suggestion only)"
		),
	declinedFilmIds: z
		.array(z.string().uuid())
		.optional()
		.nullable()
		.describe("Films never offered to this podcast again (Keep as podcast). Replaces the list; an empty list clears it; omitted or null leaves it unchanged."),
	youTubeChannelId: z.string().optional().nullable(),
	youTubePlaylistId: z.string().optional().nullable(),
	clearYouTubeIndexingHints: z
		.boolean()
		.optional()
		.nullable()
		.describe(
			"`true` clears indexer-owned `youTubeIndexingHints` so the next indexing pass does a full playlist walk. Omitting or `false` leaves hints alone."
		),
	ignoredAssociatedSubjects: z.array(z.string()).optional().nullable(),
	ignoredSubjects: z.array(z.string()).optional().nullable(),
	knownTerms: z.array(z.string()).optional().nullable(),
	minimumDuration: z.string().optional().nullable()
});

/** Api.Models.EpisodePublishRequest */
export const episodePublishRequestSchema = z.object({
	post: z.boolean(),
	tweet: z.boolean(),
	blueskyPost: z.boolean()
});

// --- Azure Functions response DTOs (Cloud/Api/Dtos) ---

export const peopleListResponseSchema = z.array(personDtoSchema);

/**
 * Api.Dtos.EpisodeDto (generated). TimeSpan `duration` serialises as a string (e.g. "01:30:00"); `release` is a UTC
 * instant ending in `Z`. OpenAPI descriptions are added here, plus `additionalYouTube` (RPP #1526) until the generated contract includes it.
 */
export const episodeDtoSchema = generatedEpisodeDtoSchema.extend({
	contentKind: generatedEpisodeDtoSchema.shape.contentKind
		.describe("Kind of playable: `Episode`, `TvShowEpisode`, `Film` or `NewsReport`. Podcast episodes are `Episode`. Omitted outside the GET-by-id reads."),
	parentId: generatedEpisodeDtoSchema.shape.parentId
		.describe("Podcast, news organisation or TV show id. Absent for a film (no parent)."),
	parentName: generatedEpisodeDtoSchema.shape.parentName
		.describe("Podcast, news organisation or TV show name. Absent for a film."),
	slug: generatedEpisodeDtoSchema.shape.slug
		.describe("Site route segment: the parent name, or a film's own name (unencoded)."),
	path: generatedEpisodeDtoSchema.shape.path
		.describe("Site path with the kind's short id, e.g. `/news/NBC%20News/<shortId>`, `/tv/…`, `/film/…`, `/podcast/…`."),
	approvalStatus: generatedEpisodeDtoSchema.shape.approvalStatus
		.describe("Only on an episode held for curator approval (RPP #1484): `AwaitingApproval` or `Rejected`, both hidden and never posted. Omitted means approved (every ordinary episode, and a split-off once approved)."),
	alternativeTitles: generatedEpisodeDtoSchema.shape.alternativeTitles
		.describe("Film only: other titles the film is known by (RedditPodcastPoster#1431). Omitted when the film has none or when the playable is not a film."),
	additionalYouTube: additionalYouTubeDtoField
});

export const episodeListResponseSchema = z.array(episodeDtoSchema);

/**
 * Api.Dtos.PublicEpisodeDto (generated) — `GET /public/episode/:id`. Every non-optional key is present; unset values
 * are null. `image` is already coalesced across services and is null when a curator removed it, which also sets
 * `imageRemoved` (RPP #1500). Only OpenAPI descriptions are added here.
 */
export const publicEpisodeDtoSchema = generatedPublicEpisodeDtoSchema.extend({
	contentKind: generatedPublicEpisodeDtoSchema.shape.contentKind
		.describe("Kind of playable: `Episode`, `TvShowEpisode`, `Film` or `NewsReport`. Podcast episodes are `Episode`."),
	parentId: generatedPublicEpisodeDtoSchema.shape.parentId
		.describe("Podcast, news organisation or TV show id. Absent for a film (no parent)."),
	parentName: generatedPublicEpisodeDtoSchema.shape.parentName
		.describe("Podcast, news organisation or TV show name. Absent for a film."),
	slug: generatedPublicEpisodeDtoSchema.shape.slug
		.describe("Site route segment: the parent name, or a film's own name (unencoded)."),
	path: generatedPublicEpisodeDtoSchema.shape.path
		.describe("Site path with the kind's short id, e.g. `/news/NBC%20News/<shortId>`, `/tv/…`, `/film/…`, `/podcast/…`."),
	alternativeTitles: generatedPublicEpisodeDtoSchema.shape.alternativeTitles
		.describe("Film only: other titles the film is known by (RedditPodcastPoster#1431). Omitted when the film has none or when the playable is not a film."),
	imageRemoved: generatedPublicEpisodeDtoSchema.shape.imageRemoved
		.describe("`true` when a curator deliberately removed the episode's image (RPP #1500): show no art, not a YouTube thumbnail fallback. Omitted otherwise.")
});

/** Api.Dtos.EpisodePublishResponse */
export const episodePublishResponseSchema = z.object({
	posted: z.boolean().optional().nullable(),
	tweeted: z.boolean().optional().nullable(),
	blueskyPosted: z.boolean().optional().nullable(),
	failedTweetContent: z.string().optional().nullable(),
	tweetFailureReason: z.literal("usage-capped").optional().nullable()
		.describe("When failedTweetContent is set: `usage-capped` means X credits are exhausted (402); show the X console link (website#744)."),
	podcastId: z.string().uuid().optional().nullable(),
	message: z.string().optional()
		.describe("Why nothing was published, on a refused 400. For example, an episode awaiting approval or rejected (RPP #1484) must be approved before it can be posted.")
});

/** Api.Dtos.SubjectDto */
export const subjectDtoSchema = z.object({
	id: z.string().uuid().optional().nullable(),
	aliases: z.array(z.string()).optional().nullable(),
	associatedSubjects: z.array(z.string()).optional().nullable(),
	name: z.string().optional().nullable(),
	enrichmentHashTags: z.array(z.string()).optional().nullable(),
	hashTag: z.string().optional().nullable(),
	redditFlairTemplateId: z.string().uuid().optional().nullable(),
	redditFlareText: z.string().optional().nullable(),
	subjectType: subjectTypeSchema.optional().nullable(),
	knownTerms: z.array(z.string()).optional().nullable()
});

/**
 * Api.Dtos / RedditPodcastPoster.Models.Podcasts.YouTubeIndexingHints — indexer-owned playlist walk state
 * (website #541). Read-only on GET; clear via PATCH `clearYouTubeIndexingHints: true`.
 */
export const youTubeIndexingHintsDtoSchema = z
	.object({
		playlistId: z.string().optional().nullable(),
		lastFullWalk: isoDateTime.optional().nullable().describe("UTC ISO-8601 timestamp of the last full playlist walk."),
		playlistItemCount: z.number().int().optional().nullable(),
		uploadsCheckedThrough: isoDateTime
			.optional()
			.nullable()
			.describe("UTC ISO-8601 publish time of the newest channel upload already checked."),
		uploadsCheckedThroughVideoId: z.string().optional().nullable()
	})
	.describe("Indexer-owned YouTube playlist walk hints. Null/omitted when none (next pass does a full walk).");

/** Api.Dtos.PodcastDto */
export const podcastDtoSchema = z.object({
	id: z.string().uuid().optional().nullable(),
	name: z.string().optional().nullable(),
	lang: z.string().optional().nullable(),
	removed: z.boolean().optional().nullable(),
	indexAllEpisodes: z.boolean().optional().nullable(),
	bypassShortEpisodeChecking: z.boolean().optional().nullable(),
	alwaysPromoteAsHero: z.boolean().optional().nullable(),
	releaseAuthority: serviceEnumSchema.optional().nullable(),
	unsetReleaseAuthority: z.boolean().optional().nullable(),
	primaryPostService: serviceEnumSchema.optional().nullable(),
	unsetPrimaryPostService: z.boolean().optional().nullable(),
	spotifyId: z.string().optional().nullable(),
	appleId: z.number().optional().nullable(),
	nullAppleId: z.boolean().optional().nullable(),
	youTubePublicationDelay: z.string().optional().nullable(),
	skipEnrichingFromYouTube: z.boolean().optional().nullable(),
	twitterHandle: z.string().optional().nullable(),
	blueskyHandle: z.string().optional().nullable(),
	enrichmentHashTags: z.array(z.string()).optional().nullable(),
	hashTag: z.string().optional().nullable(),
	titleRegex: z.string().optional().nullable(),
	descriptionRegex: z.string().optional().nullable(),
	episodeMatchRegex: z.string().optional().nullable(),
	episodeIncludeTitleRegex: z.string().optional().nullable(),
	defaultSubject: z.string().optional().nullable(),
	ignoreAllEpisodes: z.boolean().optional().nullable(),
	carriesFilms: z
		.boolean()
		.optional()
		.nullable()
		.describe(
			"Podcast carries films: discovery offers an existing film on an exact title match for results held by this podcast (suggestion only)"
		),
	declinedFilmIds: z
		.array(z.string().uuid())
		.optional()
		.nullable()
		.describe("Films never offered to this podcast again (Keep as podcast). Omitted when there are none."),
	youTubeChannelId: z.string().optional().nullable(),
	youTubePlaylistId: z.string().optional().nullable(),
	youTubePlaylistIdHistory: z
		.array(z.object({ id: z.string(), replacedAt: z.string() }))
		.optional()
		.nullable(),
	youTubeIndexingHints: youTubeIndexingHintsDtoSchema.optional().nullable(),
	ignoredAssociatedSubjects: z.array(z.string()).optional().nullable(),
	ignoredSubjects: z.array(z.string()).optional().nullable(),
	knownTerms: z.array(z.string()).optional().nullable(),
	minimumDuration: z.string().optional().nullable()
});

/** Api.Dtos.DiscoverySubmitResponse */
/** Api.Dtos.DiscoverySubmissionHeldResponse — 202 command outcome for a `curate:supervised` caller. */
export const discoverySubmissionHeldResponseSchema = z.object({
	submissionId: z.string().uuid(),
	status: z.literal("Pending")
}).describe("Submission held for supervisor review; nothing was applied.");

/** Api.Dtos.DiscoveryErrorResponse — `{message}` for missing subject (400), forbidden (403), not found (404), failure (500). */
export const discoveryErrorResponseSchema = z.object({
	message: z.string()
});

/** 409 body from POST /discovery-curation (camelCase DTO per RPP #1023). */
export const discoverySubmitConflictSchema = z.object({
	message: z.string(),
	documentIds: z.array(z.string().uuid()).optional().describe(
		"Report ids not available for curation (e.g. PendingSupervisor or already processed). Sent on both the normal and supervised submit paths."
	)
});

/** 400 body from POST /discovery-curation (camelCase DTO per RPP #1023). */
export const discoverySubmitBadRequestSchema = z.object({
	message: z.string(),
	resultIds: z.array(z.string().uuid()).optional().describe(
		"Supervised hold path: result ids that are not in the named reports."
	)
});

/** Api.Dtos.SubmitUrlResponse.IdentityCandidateBody — ambiguous identity picker row. */
export const catalogueIdentityCandidateSchema = z.object({
	key: z.string(),
	title: z.string(),
	year: z.number().int().nullable().optional(),
	kind: z.string(),
	source: z.string(),
	tmdbId: z.number().int().nullable().optional(),
	tvdbId: z.number().int().nullable().optional(),
	pageUrl: z.string().nullable().optional()
		.describe("Absolute provider page URL when Azure supplies one; not Zod-.url()-validated."),
	thumbnailUrl: z.string().nullable().optional()
		.describe("Absolute thumbnail URL when Azure supplies one; not Zod-.url()-validated."),
	description: z.string().nullable().optional()
});

/** Api.Dtos.SubmitUrlResponse.IdentityDecisionBody */

export const discoveryLanguageSignalSchema = z.object({
	field: z.string(),
	label: z.string(),
	excerpt: z.string(),
	reason: z.string()
});

export const discoveryLanguageDecisionSchema = z.object({
	discoveryItemId: z.string().uuid(),
	code: z.string(),
	name: z.string(),
	signals: z.array(discoveryLanguageSignalSchema)
});

export const discoveryIdentityDecisionSchema = z.object({
	discoveryItemId: z.string().uuid(),
	target: z.string(),
	query: z.string(),
	candidates: z.array(catalogueIdentityCandidateSchema)
});

export const discoverySubmitResponseSchema = z.object({
	message: z.string(),
	errorsOccurred: z.boolean(),
	results: z.array(z.object({
		discoveryItemId: z.string().uuid(),
		podcastId: z.string().uuid().optional().nullable(),
		episodeId: z.string().uuid().optional().nullable(),
		message: z.string(),
		error: z.string().nullable().optional().describe("Why the item failed (exception type and message), or needs a curator. null on success."),
		contentKind: z.string().optional().describe("NewsReport or TvShowEpisode; omitted for podcasts."),
		stagedSubmissionId: z.string().uuid().optional().describe("The staged submission for this item (Staged or AlreadyStaged).")
	})),
	searchIndexerState: searchIndexerStateSchema.optional(),
	conflict: z.literal("KindTargetConflict").optional()
		.describe("Why the response is a 409: a selected film holds a different link, and each item's `error` says which. Omitted otherwise."),
	languageDecisionsRequired: z.array(discoveryLanguageDecisionSchema).optional().nullable()
		.describe("Items whose detected language is not supported yet. Empty results accompany this. Re-POST with languageDecisions."),
	kindDecisionsRequired: z.array(discoveryIdentityDecisionSchema).optional().nullable()
		.describe("Unmapped items with a suggest-only kind hint. Empty results accompany this. Re-POST with kindDecisions; continue keeps the item as a podcast. Gates run language → kind → identity; a re-POST may return the next hold."),
	identityDecisionsRequired: z.array(discoveryIdentityDecisionSchema).optional().nullable()
		.describe("Items whose authority search is ambiguous. Empty results accompany this. Re-POST with identityDecisions.")
});

const nullableUuidArray = z.array(z.string().uuid()).nullable().optional();

export const discoverySubmissionStatusSchema = z.enum(["Pending", "Applied", "PartiallyApplied", "ApplyFailed", "Applying", "Released"]);

/** Api.Models.DiscoverySubmitOutcomeState — POST /discovery-curation/submit-outcome wire `state`. */
export const discoverySubmitOutcomeStateSchema = z.nativeEnum(DiscoverySubmitOutcomeState);

export const discoverySubmitOutcomeResponseSchema = z.object({
	results: z.array(
		z.object({
			discoveryItemId: z.string().uuid(),
			state: discoverySubmitOutcomeStateSchema,
			podcastId: z.string().uuid().nullable().optional(),
			episodeId: z.string().uuid().nullable().optional(),
			message: z.string().nullable().optional(),
			episodeName: z.string().nullable().optional(),
			showName: z.string().nullable().optional()
		})
	)
});

/** Client snapshot vote row from `toClientSnapshot` / DiscoverySessionClientSnapshot. */
export const discoverySessionVoteSchema = z.object({
	userId: z.string(),
	role: z.string(),
	at: z.string()
});

export const discoverySessionResultVotesSchema = z.object({
	votes: z.array(discoverySessionVoteSchema),
	rev: z.number(),
	provisional: z.boolean()
});

export const discoverySessionSnapshotSchema = z.object({
	includedDocumentIds: z.array(z.string()),
	pendingDocumentIds: z.array(z.string()),
	selectedResultIds: z.array(z.string()),
	votesByResultId: z.record(z.string(), discoverySessionResultVotesSchema),
	presence: z.record(z.string(), z.string()),
	rev: z.number(),
	updatedAt: z.string()
});

/** Api.Dtos.DiscoverySubmissionSummaryDto */
export const discoverySubmissionSummarySchema = z.object({
	id: z.string().uuid(),
	status: discoverySubmissionStatusSchema,
	submitterSubject: z.string(),
	submittedAt: isoDateTime,
	discoveryResultsDocumentIds: z.array(z.string().uuid()),
	submitterAcceptedCount: z.number().int(),
	supervisorSubject: z.string().nullable().optional(),
	appliedAt: isoDateTime.nullable().optional(),
	reportComment: z.string().nullable().optional(),
	itemCommentCount: z.number().int(),
	applyError: z.string().nullable().optional(),
	failedCount: z.number().int().nullable().optional().describe("Items that failed to ingest and await retry/abandon. null until an apply attempted ingestion."),
	succeededCount: z.number().int().nullable().optional(),
	abandonedCount: z.number().int().nullable().optional(),
	releasedAt: isoDateTime.nullable().optional(),
	releaseReason: z.string().nullable().optional(),
	inProgressOperation: z.enum(["Apply", "Retry", "Release"]).nullable().optional().describe("While status is Applying: the operation holding the submission. null otherwise."),
	inProgressSince: isoDateTime.nullable().optional()
});

/** Api.Dtos.DiscoverySubmissionListResponse — GET /discovery-submissions. */
export const discoverySubmissionListResponseSchema = z.object({
	view: z.enum(["supervisor", "submitter"]).describe(
		"supervisor = reviewable queue (Pending + ApplyFailed the caller may review, oldest first); submitter = caller's own submissions (any status, newest first)."
	),
	pendingCount: z.number().int().describe("Badge count. Supervisor: queue length. Submitter: own Pending."),
	submissions: z.array(discoverySubmissionSummarySchema)
});

/** Api.Dtos.DiscoverySubmissionItemCommentDto */
export const discoverySubmissionItemCommentSchema = z.object({
	resultId: z.string().uuid(),
	comment: z.string()
});

/** Api.Dtos.DiscoverySubmissionReportDto */
export const discoverySubmissionReportSchema = z.object({
	id: z.string().uuid(),
	discoveryBegan: isoDateTime,
	state: z.enum(["Unprocessed", "PendingSupervisor", "Processed"]),
	results: z.array(discoveryCurationItemSchema).describe("Every result in the report (same item shape as GET /discovery-curation), including auto-hidden.")
});

/** Api.Dtos.DiscoverySubmissionItemOutcomeDto */
export const discoverySubmissionItemOutcomeSchema = z.object({
	resultId: z.string().uuid(),
	state: z.enum(["Succeeded", "Failed", "Abandoned"]),
	episodeId: z.string().uuid().nullable().optional(),
	podcastId: z.string().uuid().nullable().optional(),
	message: z.string().nullable().optional().describe("Submit outcome from the ingester (e.g. Created, Enriched, Error)."),
	error: z.string().nullable().optional().describe("Why it failed. null unless the last attempt failed."),
	attempts: z.number().int(),
	lastAttemptAt: isoDateTime.nullable().optional()
});

/** Api.Dtos.DiscoverySubmissionHistoryDto */
export const discoverySubmissionHistorySchema = z.object({
	at: isoDateTime,
	actorSubject: z.string().nullable().optional(),
	action: z.enum([
		"Submitted", "ReviewSaved", "ApplyStarted", "Applied", "PartiallyApplied", "ApplyFailed", "ApplyConflict",
		"RetryStarted", "ItemsAbandoned", "ReleaseStarted", "Released", "SubjectSuggestionRemoved", "StateChanged"
	])
,
	fromStatus: discoverySubmissionStatusSchema.nullable().optional().describe("StateChanged only: previous status."),
	toStatus: discoverySubmissionStatusSchema.nullable().optional().describe("StateChanged only: new status."),
	reason: z.string().nullable().optional().describe("StateChanged only: admin's reason.")
});

/** Api.Dtos.DiscoverySubmissionDetailResponse — GET /discovery-submissions/{id}. */
export const discoverySubmissionDetailResponseSchema = z.object({
	id: z.string().uuid(),
	status: discoverySubmissionStatusSchema,
	etag: z.string().describe("Opaque concurrency token; send back on review/apply."),
	canReview: z.boolean().describe("True when the caller may save a review / apply this submission now."),
	submitterSubject: z.string(),
	submittedAt: isoDateTime,
	submitterAcceptedResultIds: z.array(z.string().uuid()),
	supervisorAcceptedResultIds: nullableUuidArray.describe("null until a supervisor saves a review or applies."),
	addedBySupervisorResultIds: nullableUuidArray,
	removedBySupervisorResultIds: nullableUuidArray,
	reportComment: z.string().nullable().optional(),
	itemComments: z.array(discoverySubmissionItemCommentSchema),
	supervisorSubject: z.string().nullable().optional(),
	appliedAt: isoDateTime.nullable().optional(),
	applyError: z.string().nullable().optional(),
	erroredResultIds: nullableUuidArray,
	itemOutcomes: z.array(discoverySubmissionItemOutcomeSchema).nullable().optional().describe("Per-result apply/retry outcome with failure reasons. null until an apply attempted ingestion."),
	releasedAt: isoDateTime.nullable().optional(),
	releaseReason: z.string().nullable().optional(),
	inProgressOperation: z.enum(["Apply", "Retry", "Release"]).nullable().optional().describe("While status is Applying: the operation holding the submission. null otherwise."),
	inProgressSince: isoDateTime.nullable().optional(),
	reports: z.array(discoverySubmissionReportSchema),
	history: z.array(discoverySubmissionHistorySchema)
});

/** Api.Dtos.DiscoverySubmissionReviewRequestDto — PUT /discovery-submissions/{id}/review. Omitted (null) members are unchanged. */
export const discoverySubmissionReviewRequestSchema = z.object({
	etag: z.string().describe("Required, from GET."),
	reportComment: z.string().nullable().optional().describe("Report-level comment. Empty string clears it."),
	itemComments: z.array(discoverySubmissionItemCommentSchema).nullable().optional().describe("Replaces all item comments; [] clears. Max 4000 chars per comment."),
	acceptedResultIds: z.array(z.string().uuid()).nullable().optional().describe("Supervisor's final accepted set: any result ids within the held reports.")
});

/** Api.Dtos.DiscoverySubmissionApplyRequestDto — POST /discovery-submissions/{id}/apply. */
export const discoverySubmissionApplyRequestSchema = z.object({
	etag: z.string(),
	acceptedResultIds: z.array(z.string().uuid()).nullable().optional().describe(
		"Optional final accepted set; when omitted the saved review set (else the submitter's set) applies."
	),
	...discoveryCreateDecisionFields
});

/** Api.Dtos.DiscoverySubmissionCommandResponse — command outcome for review (202) / apply (200, 500 on ApplyFailed). Not the read model. */
export const discoverySubmissionCommandResponseSchema = z.object({
	submissionId: z.string().uuid(),
	status: discoverySubmissionStatusSchema,
	etag: z.string().nullable().optional().describe("New concurrency token."),
	addedBySupervisorResultIds: nullableUuidArray,
	removedBySupervisorResultIds: nullableUuidArray,
	message: z.string().nullable().optional(),
	ids: z.array(z.string().uuid()).nullable().optional().describe("Ids the command could not act on (invalid result ids, unheld reports, …). null when none."),
	outcome: discoverySubmitResponseSchema.nullable().optional().describe("Apply/retry: this run's per-result ingest outcome (same shape as the POST /discovery-curation response)."),
	itemOutcomes: z.array(discoverySubmissionItemOutcomeSchema).nullable().optional().describe("Apply/retry: cumulative per-result outcomes with failure reasons. null otherwise.")
});

/** Api.Dtos.DiscoverySubmissionRetryRequestDto — POST /discovery-submissions/{id}/retry. */
export const discoverySubmissionRetryRequestSchema = z.object({
	etag: z.string(),
	abandonResultIds: z.array(z.string().uuid()).nullable().optional().describe("Failed items to abandon instead of retrying."),
	...discoveryCreateDecisionFields
});

/** Api.Dtos.DiscoverySubmissionSetStateRequestDto — POST /discovery-submissions/{id}/state (admin). */
export const discoverySubmissionSetStateRequestSchema = z.object({
	status: z.enum(["Pending", "Applied", "ApplyFailed", "PartiallyApplied", "Released"]).describe(
		"Target DiscoverySubmissionStatus name (Azure matches case-insensitively). Applying cannot be set; None, numbers and unknown names are 400."
	),
	etag: z.string().describe("The submission's current ETag. Missing or stale is 409."),
	reason: z.string().max(4000).nullable().optional().describe("Optional, at most 4000 characters (longer is 400).")
});

/** Api.Dtos.DiscoverySubmissionReleaseRequestDto — POST /discovery-submissions/{id}/release. */
export const discoverySubmissionReleaseRequestSchema = z.object({
	etag: z.string(),
	reason: z.string().nullable().optional()
});

/** Api.Dtos.DiscoveryReportReleaseRequestDto — POST /discovery-reports/{id}/release (admin). */
/** Api.Dtos.DiscoverySubmissionConversionResponse (RPP #2253): 202 of POST /discovery-submissions/convert-to-staged. */
export const discoverySubmissionConversionResponseSchema = z.object({
	queued: z.number().int(),
	notQueued: z.number().int(),
	needsAttention: z.number().int().describe("Submissions part-way through an apply, left as they are.")
});

export const discoveryReportReleaseRequestSchema = z.object({
	reason: z.string().nullable().optional().describe("Logged.")
});

/** Api.Dtos.DiscoveryReportReleaseResponse — admin stuck-report release command outcome. */
export const discoveryReportReleaseResponseSchema = z.object({
	documentId: z.string().uuid(),
	status: z.enum(["Released", "Conflict", "NotFound", "Forbidden"]),
	message: z.string().nullable().optional(),
	submissionIds: z.array(z.string().uuid()).nullable().optional().describe("On conflict: live submission ids still holding the report.")
});

/** Api.Dtos.PublishHomepageResponse */
export const publishHomepageResponseSchema = z.object({
	homepagePublished: z.boolean(),
	preProcessedHomepagePublished: z.boolean().optional().nullable()
});

/**
 * RPP #1053 PATCH /newsorganisation|tvshow/{id} 409 (ServiceIdsUniqueness): a `youTubeChannelId`, `spotifyId`
 * or `appleId` is already owned by another outlet / show or by a podcast. `ids` names the owner(s).
 */
export const serviceIdConflictSchema = z.object({
	message: z.string().nullable().optional(),
	ids: z.array(z.string().uuid()).nullable().optional()
});

/** Api.Dtos.CatalogueRenameRequest (RPP #1053): body of POST /newsorganisation|tvshow|film/name/:identifier */
export const catalogueRenameRequestSchema = z.object({
	newName: z
		.string()
		.trim()
		.min(1, "newName must not be blank")
		.refine((v) => !v.includes("/"), "newName must not contain '/'")
		.describe("New name. Trimmed; must not be blank or contain `/` (400 from the Worker, Azure not called). Must not be used by another entity of the same kind (409).")
});

/** Api.Dtos.CatalogueRenameResponse: same shape as PodcastRenameResponse */
export const catalogueRenameResponseSchema = z.object({
	indexState: searchIndexerStateSchema
});

/** Api.Dtos.PodcastRenameResponse */
export const podcastRenameResponseSchema = z.object({
	indexState: searchIndexerStateSchema
});

/** Api.Dtos.IndexPodcastBacklogRequest: optional body on POST backlog index (RPP #1660 / Api #341). */
export const indexPodcastBacklogRequestSchema = z.object({
	requirePreview: z.boolean().optional().describe(
		"When true, confirm a kept preview hand-off instead of walking the catalogue. Expired/missing preview → 409 previewExpired.")
});

/** Api.Dtos.IndexPodcastResponse */
export const indexPodcastResponseSchema = z.object({
	indexedEpisodes: z.array(z.object({
		podcastId: z.string().uuid(),
		episodeId: z.string().uuid(),
		spotify: z.boolean(),
		apple: z.boolean(),
		youtube: z.boolean(),
		subjects: z.array(z.string())
	})).optional().nullable(),
	indexStatus: z.string(),
	searchIndexerState: searchIndexerStateSchema.optional(),
	usedPreview: z.boolean().optional().describe(
		"True when a backlog index saved the episodes its preview found instead of walking again (RPP #1660)."),
	message: z.string().optional().nullable().describe(
		"With usedPreview: what the run did and did not include. Omitted otherwise.")
});

/** Api.Dtos.IndexPodcastBacklogPreviewResponse: the read model of the admin dry run of a backlog index (RPP #1433 / #1660). */
export const indexPodcastBacklogPreviewResponseSchema = z.object({
	newEpisodeCount: z.number().int().nonnegative().describe(
		"Episodes not yet in the catalogue that a backlog index would ingest (short-episode, catalogue-owned URL and elimination rules applied)."),
	ignoredEpisodeCount: z.number().int().nonnegative().describe(
		"How many of newEpisodeCount would be ingested as ignored (the podcast ignores all episodes)."),
	previewExpiresUtc: isoDateTime.optional().nullable().describe(
		"When the kept preview hand-off expires (ISO-8601 UTC). Null/omitted when the confirm must discover for itself."),
	message: z.string().optional().nullable().describe(
		"Freshness note when previewExpiresUtc is set: confirm saves exactly these episodes.")
});

/**
 * Backlog-confirm job DTOs (RPP #1668 / Api #388). Hand-written because `@cultpodcasts/contracts` 0.1.4 carries neither;
 * shapes mirror RPP `Api.Dtos.IndexPodcastBacklogAcceptedResponse` and `IndexPodcastBacklogJobStatusResponse`.
 */

/** Api.Dtos.IndexPodcastBacklogAcceptedResponse: 202 on POST backlog confirm (CQRS: no indexed episodes). */
export const indexPodcastBacklogAcceptedResponseSchema = z.object({
	status: z.string().describe("Queued."),
	jobId: z.string().uuid().optional().nullable(),
	enqueuedUtc: isoDateTime.optional(),
	resumedFromEpisode: z.number().int().nonnegative().optional().describe(
		"Episodes an earlier job of the same preview already saved, which this job skips. Omitted when 0."),
	statusPath: z.string().optional().nullable().describe(
		"Relative path clients poll for progress (GET podcast/index/{name}/backlog/status).")
});

/** Api.Dtos.IndexPodcastBacklogJobStatusResponse: the read model of GET backlog/status. */
export const indexPodcastBacklogJobStatusResponseSchema = z.object({
	status: z.enum(["Idle", "Queued", "Running", "Completed", "Failed"]),
	jobId: z.string().uuid().optional(),
	totalEpisodes: z.number().int().nonnegative().describe(
		"Episodes the job works through (the preview's set); 0 until the worker has taken it."),
	processedEpisodes: z.number().int().nonnegative().describe("Leading episodes already enriched and saved (the resume point)."),
	savedEpisodes: z.number().int().nonnegative(),
	batchSize: z.number().int().nonnegative().optional(),
	failureReason: z.string().optional(),
	enqueuedUtc: isoDateTime.optional(),
	startedUtc: isoDateTime.optional(),
	lastProgressUtc: isoDateTime.optional(),
	completedUtc: isoDateTime.optional()
});

/** Api.Dtos.CatalogueIndexRejection with `reason: "indexingInProgress"`: 409 when a curator index is already running. */
export const podcastIndexBusySchema = z.object({
	reason: z.literal("indexingInProgress"),
	message: z.string()
});

/** Api.Dtos.CatalogueIndexRejection with `reason: "previewExpired"`: 409 when requirePreview confirm finds no live hand-off (RPP #1660). */
export const podcastIndexPreviewExpiredSchema = z.object({
	reason: z.literal("previewExpired"),
	message: z.string()
});

/** 409 on POST backlog index: busy lease or expired preview confirm. */
export const podcastIndexConflictSchema = z.union([
	podcastIndexBusySchema,
	podcastIndexPreviewExpiredSchema
]);

/** Api.Dtos.CatalogueIndexResponse: the command outcome of a TV show / news organisation index (RPP). */
export const catalogueIndexResponseSchema = z.object({
	indexedItemIds: z.array(z.string().uuid()).describe("TV episodes / news reports the index saved (new, merged, enriched, or removed by elimination terms)."),
	searchIndexerState: searchIndexerStateSchema,
	enrichOnly: z.boolean().optional().describe(
		"True when the parent is not auto-indexed, so only missing Spotify / Apple links were filled in (no discovery; RPP #1400). indexedItemIds are then the enriched items.")
});

/**
 * Api.Dtos.CatalogueIndexRejection: 400 body when the index was refused (RPP #1400). Removed: the parent is removed.
 * NotAutoIndexed: not auto-indexed and no Spotify / Apple id to enrich from. NothingToEnrich: not auto-indexed, so
 * only Spotify / Apple links were looked up, and no recent item gained one. SourcePodcastStillExists: the podcast it
 * was migrated from still exists and is indexed instead.
 */
export const catalogueIndexRejectionSchema = z.object({
	reason: z.enum(["Removed", "NotAutoIndexed", "NothingToEnrich", "SourcePodcastStillExists"]),
	message: z.string().optional().describe("Says why, for the curator; absent on older responses and on SourcePodcastStillExists.")
});

/**
 * Api.Dtos.CatalogueIndexRejection with `reason: "TimedOut"`: 504 body when the on-demand time budget cut the index off
 * (RPP #1157). Not a fault: what was saved is not known, and anything saved reaches search on the next pull-indexer run.
 */
export const catalogueIndexTimedOutSchema = z.object({
	reason: z.literal("TimedOut"),
	message: z.string().describe("Says the index ran out of time and to try again later; makes no claim about what was saved.")
});

/**
 * Api.Dtos.CatalogueIndexRejection with `reason: "EnrichFailed"`: 503 body when the parent is not auto-indexed and the
 * enrich-only pass's Spotify / Apple lookups failed, were rate-limited or were cut off before finishing, and nothing
 * was saved (RPP #1400). Retryable, unlike the 400 `NothingToEnrich`.
 */
export const catalogueIndexEnrichFailedSchema = z.object({
	reason: z.literal("EnrichFailed"),
	message: z.string().describe("Says the Spotify / Apple lookup failed or was rate-limited before it finished, and to try again later.")
});

/** Api.Dtos.IndexerStateDto */
export const indexerStateDtoSchema = z.object({
	state: z.string(),
	nextRun: z.string().optional().nullable(),
	lastRan: z.string().optional().nullable()
});

const submitUrlItemStateSchema = z.enum([
	"None",
	"Created",
	"Enriched",
	"Ignored",
	"EpisodeAlreadyExists"
]);


export const catalogueIdentityDecisionSchema = z.object({
	target: z.string(),
	query: z.string(),
	candidates: z.array(catalogueIdentityCandidateSchema)
});

/** EpisodeFilmMoveRequest — RedditPodcastPoster Api.Dtos.EpisodeFilmMoveRequest. */
export const episodeFilmMoveRequestSchema = z.object({
	title: z.string().optional().nullable().describe("Film name. Blank or missing keeps the episode title. Must not contain '/'."),
	identityDecision: z.enum(["select", "continue", "cancel"]).nullable().optional()
		.describe("Answer after an ambiguous IMDb/TMDB prompt (same as URL-submit / Identity-tab lookup)."),
	selectedIdentityKey: z.string().nullable().optional()
		.describe("Candidate key when identityDecision is select (e.g. tmdb:123).")
});

/**
 * Podcast-episode Move to film body: the shared move body plus filmId (RPP #1522, Move to an existing film).
 * Api.Dtos.EpisodeFilmMoveRequest carries filmId; a news report move with filmId is a 400 from Azure.
 */
export const podcastEpisodeFilmMoveRequestSchema = episodeFilmMoveRequestSchema.extend({
	filmId: z.string().uuid().nullable().optional()
		.describe("Existing film to merge the episode into (Move to an existing film). The episode's links for services the film has no link for are added to it, " +
			"the episode leaves search and is deleted, and its short link redirects to the film. A different link for a service the film already has (e.g. a second YouTube upload) is a 409 " +
			"until multiple YouTube links (RPP #1411). Omit to create a new film; title and the identity fields only apply then.")
});

/** EpisodeFilmMoveResponse — command outcome (not the film read model). GET /film/:id for the film. */
export const episodeFilmMoveResponseSchema = z.object({
	filmId: z.string().uuid().optional().nullable().describe("The new film id (same as the episode id). On 409, the film that already has the name."),
	name: z.string().optional().nullable().describe("Film name; the /film/{name}/{shortId} slug."),
	error: z.string().optional(),
	failureIndexing: z.boolean().optional(),
	identityDecision: catalogueIdentityDecisionSchema.nullable().optional()
		.describe("Present on 200 when authority search is ambiguous; nothing was created. Re-POST with identityDecision + selectedIdentityKey."),
	cancelled: z.boolean().optional()
		.describe("True on 200 when the curator cancelled the identity prompt; nothing was created."),
	emptiedNewsOrganisationId: z
		.string()
		.uuid()
		.optional()
		.nullable()
		.describe("Move of a news report only (POST /newsreport/:id/tvshow or /film): the source news organisation when the move took its last report, so the client can offer to retire it (PATCH /newsorganisation/:id with removed: true). Omitted when reports remain, the organisation is already removed or missing, the count failed, or on a re-send of a completed move."),
	retryable: z
		.boolean()
		.optional()
		.describe("True on a 409 whose cause is transient (the redirect store could not be read; nothing was written): re-send shortly. Omitted otherwise."),
	redirectKey: z
		.string()
		.optional()
		.describe("On a 409: the live `film/{name}` redirect that blocked creating the film (RPP #1791). Nothing was written; pick another name or remove the redirect."),
	redirectTarget: z
		.string()
		.optional()
		.describe("Where `redirectKey` currently redirects to. Only with redirectKey.")
});

/**
 * EpisodeMergeRequest — RedditPodcastPoster Api.Dtos.EpisodeMergeRequest (POST episode/{podcastId}/{episodeId}/merge, RPP #1471).
 */
export const episodeMergeRequestSchema = z.object({
	sourceEpisodeIds: z
		.array(z.string().uuid())
		.optional()
		.nullable()
		.describe("One or more same-podcast episode ids to merge into the path target episode.")
});

/**
 * EpisodeMergeResponse — command outcome (not the episode read model). GET the target episode after Accepted.
 * `mergedSourceEpisodeIds` is omitted on failureIndexing 500s (sources kept).
 */
export const episodeMergeResponseSchema = z.object({
	targetEpisodeId: z.string().uuid().optional().nullable().describe("The path target episode id."),
	mergedSourceEpisodeIds: z
		.array(z.string().uuid())
		.optional()
		.nullable()
		.describe("Source episode ids retired by an Accepted merge. Omitted on failureIndexing 500s."),
	error: z.string().optional(),
	failureIndexing: z.boolean().optional()
});

/**
 * FilmCreateRequest — RedditPodcastPoster Api.Dtos.FilmCreateRequest (POST /film, RPP #1413). Every field is optional
 * here; Azure refuses a body with no ids and no title (400) and validates the id formats.
 */
export const filmCreateRequestSchema = z.object({
	tmdbId: z.number().int().nullable().optional()
		.describe("TMDB movie id. A film that already has it is a 409 carrying that film's id, before any TMDB call."),
	imdbId: z.string().nullable().optional()
		.describe("IMDb title id: `tt` then digits. With tmdbId, both must identify the same TMDB movie (otherwise 400)."),
	title: z.string().nullable().optional()
		.describe("The film name. With ids it overrides the identity title; with no ids it is the title to look up. Must not contain '/'."),
	publisher: z.string().nullable().optional().describe("Overrides the identity's publisher."),
	identityDecision: z.enum(["select", "continue", "cancel"]).nullable().optional()
		.describe("Answer after an ambiguous IMDb/TMDB prompt for a title-only request (same as Move to film). `continue` creates a film with no identity."),
	selectedIdentityKey: z.string().nullable().optional()
		.describe("Candidate key when identityDecision is select (e.g. tmdb:123).")
});

/**
 * FilmCreateResponse — RedditPodcastPoster Api.Dtos.FilmCreateResponse. Command outcome (not the film read model);
 * GET /film/:id for the film. 202 carries filmId + name; 200 carries identityDecision or cancelled; 409 carries the existing
 * film's filmId (absent when the winner of a create race was deleted: send again); 500 carries failureIndexing + filmId.
 */
export const filmCreateResponseSchema = z.object({
	filmId: z.string().uuid().optional().nullable()
		.describe("The new film id. On 409, the film that already has the identity or name. On 500 with failureIndexing, the film that was kept."),
	name: z.string().optional().nullable().describe("Film name; the /film/{name}/{shortId} slug."),
	error: z.string().optional(),
	failureIndexing: z.boolean().optional()
		.describe("True on 500 when the film was created but the search push failed. The film is kept; a film save or the scheduled film push indexes it."),
	identityDecision: catalogueIdentityDecisionSchema.nullable().optional()
		.describe("Present on 200 when authority search is ambiguous; nothing was created. Re-POST with identityDecision + selectedIdentityKey."),
	cancelled: z.boolean().optional()
		.describe("True on 200 when the curator cancelled the identity prompt; nothing was created."),
	retryable: z
		.boolean()
		.optional()
		.describe("True on a 409 or 503 whose cause is transient (409: the redirect store could not be read; 503: TMDB could not be read). Nothing was written: re-send shortly. Omitted otherwise."),
	redirectKey: z
		.string()
		.optional()
		.describe("On a 409: the live `film/{name}` redirect that blocked creating the film (RPP #1791). Nothing was written; pick another name or remove the redirect."),
	redirectTarget: z
		.string()
		.optional()
		.describe("Where `redirectKey` currently redirects to. Only with redirectKey.")
});

/** EpisodeTrailerAttachRequest — RedditPodcastPoster Api.Dtos.EpisodeTrailerAttachRequest. */
export const episodeTrailerAttachRequestSchema = z.object({
	filmId: z.string().uuid().optional().nullable()
		.describe("The existing film that takes the episode as a trailer. Omit when createFilm is true."),
	title: z.string().optional().nullable().describe("Trailer title. Blank or missing keeps the episode title."),
	createFilm: z.boolean().optional().nullable()
		.describe("With filmName instead of filmId: attach to the film with that name (case-insensitive), creating it when no film has it. A new film has no release, services or video (e.g. an unreleased film whose trailer is out first)."),
	filmName: z.string().optional().nullable().describe("Film name used with createFilm. Must not contain '/'."),
	identityDecision: z.enum(["select", "continue", "cancel"]).nullable().optional()
		.describe("createFilm only: answer after an ambiguous IMDb/TMDB prompt for the new film (same as Move to film)."),
	selectedIdentityKey: z.string().nullable().optional()
		.describe("Candidate key when identityDecision is select (e.g. tmdb:123).")
}).refine(
	(body) => body.createFilm === true
		? body.filmId == null && (body.filmName ?? "").trim().length > 0
		: body.filmId != null,
	"Give filmId, or createFilm with filmName (not both)."
);

/** EpisodeTrailerAttachResponse — command outcome (not the film read model). GET /film/:id for the film. */
export const episodeTrailerAttachResponseSchema = z.object({
	filmId: z.string().uuid().optional().nullable().describe("The film that now holds the trailer. On 409, the film that already holds the trailer."),
	name: z.string().optional().nullable().describe("Film name; the /film/{name}/{shortId} slug."),
	error: z.string().optional(),
	failureIndexing: z.boolean().optional(),
	filmCreated: z.boolean().optional().describe("True when createFilm created the film on this call."),
	identityDecision: catalogueIdentityDecisionSchema.nullable().optional()
		.describe("createFilm only: present on 200 when the new film's IMDb/TMDB match is ambiguous; nothing was written. Re-POST with identityDecision + selectedIdentityKey."),
	cancelled: z.boolean().optional()
		.describe("createFilm only: true on 200 when the curator cancelled the identity prompt; nothing was written."),
	retryable: z
		.boolean()
		.optional()
		.describe("True on a 409 whose cause is transient (the redirect store could not be read; nothing was written): re-send shortly. Omitted otherwise."),
	redirectKey: z
		.string()
		.optional()
		.describe("On a 409 with createFilm: the live `film/{name}` redirect that blocked creating the film (RPP #1791). Nothing was written; pick another name or remove the redirect."),
	redirectTarget: z
		.string()
		.optional()
		.describe("Where `redirectKey` currently redirects to. Only with redirectKey.")
});

/** EpisodeTvShowTrailerAttachRequest — RedditPodcastPoster Api.Dtos.EpisodeTvShowTrailerAttachRequest (#1412). */
export const episodeTvShowTrailerAttachRequestSchema = z.object({
	tvShowId: z.string().uuid().optional().nullable()
		.describe("The existing TV show that takes the episode as a trailer. Omit when createShow is true."),
	title: z.string().optional().nullable().describe("Trailer title. Blank or missing keeps the episode title."),
	createShow: z.boolean().optional().nullable()
		.describe("With tvShowName instead of tvShowId: attach to the show with that name (case-insensitive), creating it when no show has it."),
	tvShowName: z.string().optional().nullable().describe("Show name used with createShow. Must not contain '/'."),
	publisher: z.string().optional().nullable().describe("Publisher of a show this attach creates. Only valid with createShow.")
}).refine(
	(body) => body.createShow === true
		? body.tvShowId == null && (body.tvShowName ?? "").trim().length > 0
		: body.tvShowId != null,
	"Give tvShowId, or createShow with tvShowName (not both)."
);

/** EpisodeTvShowTrailerAttachResponse — command outcome (not the TV show read model). GET /tvshow/:id for the show. */
export const episodeTvShowTrailerAttachResponseSchema = z.object({
	tvShowId: z.string().uuid().optional().nullable()
		.describe("The show that now holds the trailer. On 409, the show that already holds (or has claimed) the trailer."),
	tvShowName: z.string().optional().nullable().describe("Show name; the /tv/{name} slug."),
	error: z.string().optional(),
	failureIndexing: z.boolean().optional(),
	showCreated: z.boolean().optional().describe("True when createShow created the show on this call."),
	retryable: z
		.boolean()
		.optional()
		.describe("True on a 409 whose cause is transient (the redirect store could not be read; nothing was written): re-send shortly. Omitted otherwise."),
	redirectKey: z
		.string()
		.optional()
		.describe("On a 409: the live `tv/{name}` redirect that blocked creating the TV show (RPP #1794). Nothing was written; pick another name or remove the redirect."),
	redirectTarget: z
		.string()
		.optional()
		.describe("Where `redirectKey` currently redirects to. Only with redirectKey.")
});

/** Api.Dtos.CatalogueIdentityIdsBody */
export const catalogueIdentityIdsBodySchema = z.object({
	imdbId: z.string().nullable().optional(),
	tmdbId: z.number().int().nullable().optional(),
	tvdbId: z.number().int().nullable().optional()
});

/** Api.Dtos.CatalogueIdentityLookupRequest — POST /catalogue/identity/lookup */
export const catalogueIdentityLookupRequestSchema = z.object({
	kind: z.enum(["Film", "TvShow", "TvShowEpisode"]),
	title: z.string().min(1).optional()
		.describe("Film / TV show name, or episode title. Required, except for a film looked up by id."),
	imdbId: z.string().nullable().optional()
		.describe("Film only: look the title up by this IMDb title id (`tt` then digits). Send this or tmdbId, not both."),
	tmdbId: z.number().int().positive().nullable().optional()
		.describe("Film only: look the title up by this TMDB movie id."),
	year: z.number().int().nullable().optional(),
	showName: z.string().nullable().optional(),
	showTmdbId: z.number().int().nullable().optional(),
	showTvdbId: z.number().int().nullable().optional(),
	showImdbId: z.string().nullable().optional(),
	identityDecision: z.enum(["select", "continue", "cancel"]).nullable().optional(),
	selectedIdentityKey: z.string().nullable().optional()
}).refine(
	(body) => {
		const ids = [body.imdbId?.trim(), body.tmdbId].filter(Boolean).length;
		return body.kind === "Film" && ids > 0 ? ids === 1 : Boolean(body.title);
	},
	{ message: "title is required, except for a Film looked up by imdbId or tmdbId (one of them)." }
);

/** POST /catalogue/identity/lookup 503: TMDB could not be read on a lookup by id (RPP#2121). */
export const catalogueIdentityLookupRetryableSchema = z.object({
	message: z.string().optional(),
	retryable: z.literal(true).describe("Always true on a forwarded 503: nothing was read, send the request again shortly.")
});

/** Api.Dtos.CatalogueIdentityLookupResponse */
export const catalogueIdentityLookupResponseSchema = z.object({
	status: z.enum(["Matched", "Ambiguous", "NoMatch"]),
	message: z.string().nullable().optional(),
	title: z.string().nullable().optional().describe("The film's title, on a Matched lookup by id."),
	ids: catalogueIdentityIdsBodySchema.nullable().optional(),
	parentIds: catalogueIdentityIdsBodySchema.nullable().optional(),
	identityDecision: catalogueIdentityDecisionSchema.nullable().optional()
});

/** Api.Dtos.SubmitUrlResponse.ServiceLinkConflictLinkBody */
export const submitUrlServiceLinkConflictLinkSchema = z.object({
	service: z.string().describe("`spotify` or `apple`."),
	storedUrl: z.string().optional().nullable()
		.describe("The stored episode's link now; on `overwrite` it moves to the hidden split-off episode."),
	submittedUrl: z.string().optional().nullable()
});

/** Api.Dtos.SubmitUrlResponse.ServiceLinkConflictBody (RPP #1416, #1484). */
export const submitUrlServiceLinkConflictSchema = z.object({
	episodeId: z.string().uuid().describe("The stored episode; send it back as `serviceLinkConflictEpisodeId` with `overwrite`."),
	podcastId: z.string().uuid().optional().nullable()
		.describe("The stored episode's podcast, so the curator can open the stored episode (RPP #1484)."),
	episodeTitle: z.string(),
	episodeRelease: z.string().describe("Stored episode release, ISO 8601 date-time as Azure serialises it (may omit the offset)."),
	links: z.array(submitUrlServiceLinkConflictLinkSchema)
});

/** Api.Dtos.SubmitUrlResponse */
export const submitUrlResponseSchema = z.object({
	success: z.object({
		episode: submitUrlItemStateSchema,
		episodeId: z.string().uuid().optional().nullable(),
		podcastId: z.string().uuid().optional().nullable(),
		podcast: submitUrlItemStateSchema,
		contentKind: z.enum(["Episode", "TvShowEpisode", "Film", "NewsReport"])
			.optional()
			.nullable()
			.describe(
				"Azure catalogue persist kind (Episode, TvShowEpisode, Film, NewsReport). The Worker proxies this field and does not parse the 200 body."
			),
		playableId: z.string().uuid()
			.optional()
			.nullable()
			.describe(
				"Azure persist playable id (UUID). The Worker proxies this field and does not parse the 200 body."
			),
		episodeDetails: z.object({
			spotify: z.boolean(),
			apple: z.boolean(),
			youtube: z.boolean(),
			extraServiceKeys: z.array(streamingServiceKeySchema)
				.optional()
				.nullable()
				.describe(
					"Streaming ServiceKeys on the episode (bbcIplayer, vimeo, tubi, …). Spotify/Apple/YouTube stay the named booleans."
				),
			subjects: z.array(z.string()).optional().nullable(),
			people: z.array(z.string()).optional().nullable(),
			guestSuggestions: z.array(z.object({
				name: z.string(),
				matchResults: z.array(z.object({
					term: z.string(),
					matches: z.number()
				}))
			})).optional().nullable()
		}).optional().nullable(),
		splitOffEpisodeId: z.string().uuid()
			.optional()
			.nullable()
			.describe(
				"After `overwrite` (RPP #1484): the new episode holding the stored episode's old links. Same podcast as `podcastId`; `approvalStatus: AwaitingApproval`, hidden from the public until a curator approves it (`PATCH` the episode with `approvalDecision: Approve`) or rejects it (`approvalDecision: Reject`)."
			)
	}).optional().nullable(),
	error: z.string().optional().nullable(),
	serviceLinkConflict: submitUrlServiceLinkConflictSchema.optional().nullable()
		.describe(
			"Nothing was written: the URL matches a stored episode that already has a different link for that service (RPP #1416). Re-POST with `serviceLinkConflictDecision` and, for `overwrite`, `serviceLinkConflictEpisodeId`."
		),
	cancelled: z.boolean().optional()
		.describe("True when the curator chose `cancel` on a service-link conflict; nothing was written.")
});

/**
 * POST /submit 200 when the client sent `X-Submit-Staging: 1` and `submitStaging:Enabled` is on (RPP #1813): a command
 * acknowledgement naming the staged item and nothing else (CQRS). The old `success` body is never mixed in.
 */
export const submitUrlStagedResponseSchema = z.object({
	staged: z.object({
		id: z.string().uuid(),
		kind: z.enum(["Episode", "TvShowEpisode", "Film", "NewsReport"]),
		confidence: z.enum(["Low", "Medium", "High"])
	})
}).strict();

/**
 * Api.Dtos.FilmCandidatesResponse (RPP #2058 / #2152). Hand-written until the contracts package that exports it is
 * adopted.
 */
export const filmCandidatesResponseSchema = z.object({
	query: z.string(),
	total: z.number().int(),
	films: z.array(z.object({
		id: z.string().uuid(),
		name: z.string(),
		year: z.number().int().optional(),
		description: z.string(),
		subjects: z.array(z.string()),
		duration: z.string().optional(),
		image: z.string().url().optional(),
		match: z.enum(["id", "strong", "weak"])
	}))
});

/** The same read model for a discovery result (RPP #2186), which always says whether the result carries films. */
export const discoveryFilmCandidatesResponseSchema = filmCandidatesResponseSchema.extend({
	carriesFilms: z.boolean()
});

/**
 * Api.Dtos.PodcastMergePreviewResponse (RPP #2036 / #1921). Hand-written until the contracts package that exports it is
 * adopted.
 */
export const podcastMergeRequestSchema = z.object({
	sourceId: z.string().uuid().describe("The podcast to merge into the target and then remove.")
});

export const podcastMergeAcceptedResponseSchema = z.object({
	mergeId: z.string().uuid(),
	statusPath: z.string()
});

/** Api.Dtos.PodcastMergeStatusResponse (RPP #2180). Hand-written like the preview. */
export const podcastMergeStatusResponseSchema = z.object({
	mergeId: z.string().uuid(),
	targetPodcastId: z.string().uuid(),
	sourcePodcastId: z.string().uuid(),
	state: z.enum(["Queued", "Running", "Completed", "Failed", "Incomplete", "Undoing", "Undone"]),
	moved: z.number().int(),
	merged: z.number().int(),
	leftBehind: z.number().int(),
	failureReason: z.string().nullish(),
	enqueuedUtc: z.string(),
	startedUtc: z.string().nullish(),
	completedUtc: z.string().nullish()
});

export const podcastMergePreviewResponseSchema = z.object({
	targetPodcastId: z.string().uuid(),
	targetPodcastName: z.string(),
	sourcePodcastId: z.string().uuid(),
	sourcePodcastName: z.string(),
	episodes: z.array(z.object({
		episodeId: z.string().uuid(),
		title: z.string(),
		release: z.string().describe("UTC, ISO-8601 with `Z`."),
		action: z.enum(["Move", "Merge", "Conflict", "LeftBehind"]),
		reason: z.enum([
			"Removed", "HeldForApproval", "SeveralMatches", "TargetRemoved", "TargetHeldForApproval",
			"DifferentSpotifyId", "DifferentAppleId", "DifferentYouTubeId", "SameTargetAsAnother"
		]).nullish().describe("Why a Conflict or LeftBehind."),
		targetEpisodeId: z.string().uuid().nullish().describe("The matching target episode, when there is exactly one."),
		targetTitle: z.string().nullish(),
		hasPostState: z.boolean().describe("Carries social-post state that a merge must keep.")
	})),
	differences: z.array(z.object({
		field: z.string(),
		source: z.string().nullish(),
		target: z.string().nullish()
	})).describe("Podcast settings that differ.")
});

/** GET /signed-out-submissions (Api#353). Never carries the submitter's IP address, country or user agent. */
export const signedOutSubmissionListResponseSchema = z.object({
	submissions: z.array(z.object({
		id: z.number().int().positive(),
		url: z.string(),
		createdAt: z.string().describe("UTC, ISO-8601 with `Z`."),
		count: z.number().int().positive().describe("Open submissions of this link."),
		firstCreatedAt: z.string().describe("When the oldest of them arrived. UTC, ISO-8601 with `Z`.")
	})),
	hasMore: z.boolean().describe("More links exist: ask again with `before` set to the last `id`.")
});

/**
 * POST /signed-out-submissions/{id}/promote (Api#353): Azure's command outcome (RPP #2019) passed through, or the
 * Worker's own `AlreadyPromoted`.
 */
export const signedOutSubmissionPromoteOutcomeSchema = z.object({
	outcome: z.enum(["Staged", "AlreadyStaged", "AlreadyInCatalogue", "AlreadyPromoted", "Rejected", "InProgress"]),
	staged: submitUrlStagedResponseSchema.shape.staged.optional(),
	message: z.string().optional()
});

/**
 * POST /signed-out-submissions/{id}/promote/preview (website#880): Azure's StagedSubmissionPromotePreviewResponse
 * (RPP #2174), passed through. Hand-written until the contracts package that exports it is adopted.
 */
export const signedOutSubmissionPromotePreviewSchema = z.object({
	outcome: z.enum(["NewItem", "AlreadyInCatalogue", "AlreadyAwaitingReview", "Rejected", "Unknown"]),
	readable: z.boolean().describe("False when the link's details could not be read; `message` says so."),
	title: z.string().optional(),
	publisher: z.string().optional().describe("Podcast, show, channel or publisher name."),
	thumbnail: z.string().url().optional(),
	contentKind: z.enum(["Episode", "TvShowEpisode", "Film", "NewsReport"]).optional(),
	existing: z.object({
		id: z.string().uuid().optional(),
		title: z.string().optional(),
		parentName: z.string().optional()
	}).optional().describe("The stored item holding the link."),
	submitWouldAddLink: z.boolean().describe("A direct submit would add the link to `existing`; a promote never does."),
	parent: z.object({
		mode: z.enum(["Existing", "New", "Ambiguous"]),
		kind: z.enum(["Podcast", "TvShow", "NewsOrganisation", "NewsShow"]),
		id: z.string().uuid().optional(),
		name: z.string().optional()
	}).optional().describe("Where a new item would be filed."),
	stagedSubmissionId: z.string().uuid().optional(),
	needsAnswers: z.array(z.string()).describe("Asked at commit: `language`, `identity`."),
	message: z.string().optional()
});

/** GET /mcp-audit/recent (Api#412): the newest audit rows. No IP address, Auth0 subject or deleted-record copies. */
export const mcpAuditRecentResponseSchema = z.object({
	calls: z.array(z.object({
		id: z.string(),
		ts: z.string(),
		client_id: z.string(),
		tool: z.string(),
		mode: z.enum(["read", "dry-run", "apply"]),
		status: z.enum(["started", "ok", "error", "refused"]),
		http_status: z.number().int().nullable(),
		args_summary: z.string(),
		reason: z.string().nullable(),
		requested_by: z.string().nullable(),
		approved_by: z.string().nullable(),
		plan_hash: z.string().nullable(),
		batch_id: z.string().nullable(),
		result_summary: z.string().nullable(),
		duration_ms: z.number().int().nullable(),
		worker_version: z.string()
	})),
	count: z.number().int()
});

/** POST /submit 409 `{ message }` when another subject's active staged item holds the link and the caller is `submit`-only. */
export const submitUrlStagedConflictSchema = z.object({ message: z.string() });

/** Delete episode 400 body when a tweeted episode blocks delete. */
export const episodeDeleteBlockedSchema = z.object({
	message: z.string().optional(),
	tweeted: z.boolean().optional()
});

/** R2 `subjects` publish — SubjectsPublisher serialises name-only rows. */
export const subjectsNameListResponseSchema = z.array(z.object({
	name: z.string()
}));

/** GET /discovery-badges (Api#576). Omitted: the caller has no such badge. Null: unknown, not zero. */
export const discoveryBadgesResponseSchema = z.strictObject({
	pendingSubmissions: z.number().int().nonnegative().nullable().optional(),
	openHolds: z.number().int().nonnegative().nullable().optional(),
	pendingStagedSubmissions: z.number().int().nonnegative().nullable().optional()
});

/** ContentPublisher DiscoveryInfo (R2 `discovery-info`). */
export const discoveryInfoResponseSchema = z.object({
	documentCount: z.number(),
	numberOfResults: z.number().optional().nullable(),
	discoveryBegan: isoDateTime.optional().nullable()
});

/** Worker IPageDetails / getPageDetails. */
export const pageDetailsResponseSchema = z.object({
	title: z.string().optional(),
	description: z.string().optional(),
	releaseDate: z.string().optional(),
	duration: z.string().optional(),
	/** Api `/og-image` URL (Satori composed card) when share art exists; crawlers may fall back to source. */
	image: z.string().url().optional(),
	/** Canvas aspect for `/og-image` (wide vs square art). Website uses `summary_large_image` for both when episode art is shown. */
	imageAspect: z.enum(["wide", "square"]).optional()
});

/** Query string for `GET /og-image` (page-details `image` / og:image). */
export const ogImageQuerySchema = z.object({
	u: z.string().url().describe("HTTPS episode art URL (allowlisted host)"),
	a: z.enum(["wide", "square"]).optional().describe("Canvas aspect; omitted defaults to square"),
	t: z.string().optional().describe("Episode title"),
	p: z.string().optional().describe("Show name"), // pragma: allowlist secret
	d: z.string().optional().describe("Duration display (`51 min` / `1h 24m`)"),
	r: z.string().optional().describe("Release date display (`24 Aug 2026`)"),
	pl: z.string().optional().describe("Platform chips, comma-separated (`youtube,spotify,apple,bbc`)"),
	wl: z
		.enum(["footer", "columns", "stack", "inline"])
		.optional()
		.describe("Wide chrome preview only; page-details omits this (default columns)")
});

/**
 * Azure Search hit — EpisodeSearchRecord camelCase fields returned to clients
 * (hidden search-term fields omitted).
 */
export const episodeSearchHitSchema = z.object({
	id: z.string(),
	episodeTitle: z.string(),
	podcastName: z.string(),
	episodeDescription: z.string(),
	release: isoDateTime,
	duration: z.string(),
	spotifyId: z.string().optional().nullable(),
	appleId: z.string().optional().nullable(),
	podcastAppleId: z.string().optional().nullable(),
	youtubeId: z.string().optional().nullable(),
	bbc: z.string().optional(),
	internetArchive: z.string().optional(),
	subjects: z.array(z.string()).optional(),
	image: z.string().optional().nullable(),
	contentKind: z.string().optional().nullable(),
	/**
	 * Film only: its trailers, one `{duration}|{url}|{title}` per trailer in display order (split on the first two
	 * `|`; the title may contain `|`). Omitted when the film has none. Trailers have no search documents of their own.
	 */
	trailers: z.array(z.string()).optional().nullable(),
	/**
	 * Additional YouTube uploads, one `{youTubeId}|{release}|{channelName}` token per upload in display
	 * order (RPP #1411; split on the first two `|`; channelName may contain `|`). Omitted when there are none.
	 */
	youTubeAlternates: z.array(z.string()).optional().nullable(),
	"@search.score": z.number().optional()
});

/** Azure Search POST response (worker strips @odata.context). */
export const searchResponseSchema = z.object({
	"@odata.count": z.number().optional(),
	/**
	 * Which index served this response. `SearchEngine.Azure` on the Azure path;
	 * `SearchEngine.D1` when `searchPrimaryEngine` is d1 (SP-4.1). Omitted on older deploys;
	 * clients should treat a missing value as Azure.
	 */
	"@search.engine": z.nativeEnum(SearchEngine).optional(),
	value: z.array(episodeSearchHitSchema)
});

/**
 * `POST /search` 502: the upstream search service could not be reached, answered with an
 * unexpected status, or sent an unreadable 200 body. Retryable.
 */
export const searchUpstreamErrorSchema = z.object({
	error: z.object({
		code: z.literal("UpstreamSearchError"),
		message: z.string()
	})
});

/**
 * `POST /search/admin/docs` (SP-1.4): one document to write to the D1 search index. The Azure
 * document (`EpisodeSearchRecord`, the keys `POST /search` returns) plus the searchable-only
 * fields and `modifiedAt`. The search Worker validates it (`workers/search/src/admin-docs.ts`).
 */
export const searchIndexDocSchema = z.object({
	id: z.string().min(1).max(1024),
	contentKind: z.enum(["Episode", "TvShowEpisode", "Film", "NewsReport"]).nullable().optional()
		.describe("Absent or null means a podcast Episode"),
	title: z.string().nullable().optional(),
	seriesName: z.string().nullable().optional(),
	newsShowId: z.string().nullable().optional()
		.describe("Branded news show under the organisation (RPP #1616): the show-hub filter key. Null/absent for desk reports and non-news kinds."),
	newsShowName: z.string().nullable().optional()
		.describe("Denormalised show name: retrievable and filterable (newsShowName eq ...), not full-text searchable; the show hub filters on newsShowId. Null/absent for desk reports and non-news kinds."),
	newsOrganisationId: z.string().nullable().optional()
		.describe("Owner organisation of a news podcast's episode (RPP #1672): filterable and facetable. Search returns it only when set."),
	newsOrganisationName: z.string().nullable().optional()
		.describe("Denormalised organisation name: filterable (unindexed), not full-text searchable. Search returns it only when set."),
	description: z.string().nullable().optional().describe("Full description, never truncated"),
	release: z.string().describe("ISO-8601 date-time with a zone (Z or ±hh:mm); stored as UTC yyyy-MM-ddTHH:mm:ssZ"),
	releaseYearOnly: z.boolean().nullable().optional()
		.describe("News report only: release is only a year, sent as 1 January (RPP #2024). Search returns it only when true."),
	duration: z.string().describe(".NET TimeSpan string"),
	spotifyId: z.string().nullable().optional(),
	appleId: z.string().nullable().optional(),
	podcastAppleId: z.string().nullable().optional(),
	podcastSpotifyId: z.string().nullable().optional()
		.describe("Parent podcast's Spotify show id (RPP #1706). Stored, not searchable; not returned by search yet."),
	podcastYouTubeId: z.string().nullable().optional()
		.describe("Parent podcast's main YouTube channel id (RPP #1706). Stored, not searchable; not returned by search yet."),
	youtubeId: z.string().nullable().optional(),
	bbc: z.string().nullable().optional(),
	internetArchive: z.string().nullable().optional(),
	svc: z.string().nullable().optional(),
	subjects: z.array(z.string()).nullable().optional(),
	image: z.string().nullable().optional(),
	trailers: z.array(z.string()).nullable().optional(),
	youTubeAlternates: z.array(z.string()).nullable().optional()
		.describe("Additional YouTube uploads: `{youTubeId}|{release}|{channelName}` tokens (RPP #1411). Retrievable, not searchable."),
	alternativeTitles: z.array(z.string()).nullable().optional().describe("Film AKAs: searchable and returned"),
	imdbId: z.string().nullable().optional(),
	tmdbId: z.number().int().nullable().optional(),
	tvdbId: z.number().int().nullable().optional(),
	seriesImdbId: z.string().nullable().optional(),
	seriesTmdbId: z.number().int().nullable().optional(),
	seriesTvdbId: z.number().int().nullable().optional(),
	lang: z.string().nullable().optional().describe("Null means English"),
	guests: z.array(z.string()).nullable().optional().describe("Searchable, never returned"),
	publisherSearchTerms: z.string().nullable().optional().describe("Searchable, never returned"),
	episodeSearchTerms: z.string().nullable().optional().describe("Searchable, never returned"),
	modifiedAt: z.number().int().nonnegative()
		.describe("Source modification time, epoch milliseconds. An upsert older than the stored document is dropped (stale)")
});

/** `POST /search/admin/docs` body: at most 100 upserts and 1000 deletes; an id at most once. */
export const searchAdminDocsRequestSchema = z.object({
	upserts: z.array(searchIndexDocSchema).max(100).optional(),
	deletes: z.array(z.string().min(1)).max(1000).optional().describe("Document ids to remove")
});

/** `POST /search/admin/docs` 200: the command outcome. */
export const searchAdminDocsOutcomeSchema = z.object({
	upserted: z.number().int().describe("Upserts written (inserted or updated)"),
	deleted: z.number().int().describe("Deletes that removed a document"),
	stale: z.array(z.string()).describe("Upserts dropped because the stored document has a newer modifiedAt"),
	notFound: z.array(z.string()).describe("Deletes for ids the index did not have")
});

/** `GET /search/admin/docs/inventory` query (SP-2.2): keyset paging by id. */
export const searchAdminInventoryQuerySchema = z.object({
	after: z.string().max(1024).optional().describe("Exclusive id to start after: the previous page's `next`. Omit for the first page"),
	limit: z.string().regex(/^\d+$/).optional().describe("Page size, 1 to 10000 (default 5000)")
});

/** `GET /search/admin/docs/inventory` 200: one page of `{ id, modifiedAt }`, ordered by id. */
export const searchAdminInventoryPageSchema = z.object({
	items: z.array(z.object({
		id: z.string(),
		modifiedAt: z.number().int().describe("Stored modifiedAt, epoch milliseconds")
	})),
	next: z.string().nullable().describe("Pass as `after` for the next page; null on the last page")
});

/** `/search/admin/rebuild` document counts: the total and per content kind. */
export const searchRebuildCountsSchema = z.object({
	total: z.number().int(),
	kinds: z.record(z.string(), z.number().int()).describe("Documents per contentKind (Episode, TvShowEpisode, Film, NewsReport)")
});

/** `GET /search/admin/rebuild` 200 (SP-2.3): the rebuild in progress, if any, and each generation's counts. */
export const searchRebuildStatusSchema = z.object({
	state: z.enum(["none", "loading", "swapped", "swappedBack"]),
	rebuildId: z.string().nullable(),
	startedAt: z.string().nullable(),
	swappedAt: z.string().nullable(),
	live: searchRebuildCountsSchema,
	shadow: searchRebuildCountsSchema.nullable().describe("The generation being loaded (or rejected after a swap-back)"),
	parked: searchRebuildCountsSchema.nullable().describe("The previous live generation, kept until finish or swap-back")
});

/** `POST /search/admin/rebuild/{action}` path parameter (SP-2.3). */
export const searchRebuildActionParam = z.object({
	action: z.enum(["start", "docs", "swap", "check", "finish", "swap-back", "abort"])
});

/**
 * `POST /search/admin/rebuild/{action}` body (SP-2.3). Which fields apply depends on the action:
 * start takes none; docs takes rebuildId + upserts; swap takes rebuildId + expectedTotal (+ expectedKinds,
 * tolerance, maxShrink); check takes rebuildId (+ sampleQueries); finish, swap-back and abort take rebuildId.
 */
export const searchRebuildRequestSchema = z.object({
	rebuildId: z.string().optional().describe("The id start returned (every action but start)"),
	upserts: z.array(searchIndexDocSchema).max(100).optional().describe("docs: documents for the shadow index, as POST /search/admin/docs"),
	expectedTotal: z.number().int().nonnegative().optional().describe("swap: documents the console loaded"),
	expectedKinds: z.record(z.string(), z.number().int().nonnegative()).optional().describe("swap: documents loaded per contentKind"),
	tolerance: z.number().int().nonnegative().optional().describe("swap: allowed difference per count (pushes during the load), default 0"),
	maxShrink: z.number().min(0).max(1).optional().describe("swap: refuse when the new index is smaller than the live one by more than this share, default 0.05"),
	sampleQueries: z.array(z.string().min(1).max(200)).max(10).optional().describe("check: queries that must each find at least one document")
});

/** `POST /search/admin/rebuild/{action}` 200: the action's outcome (shape depends on the action). */
export const searchRebuildOutcomeSchema = z.object({
	rebuildId: z.string(),
	state: z.string().optional().describe("loading, swapped, swappedBack, finished or aborted"),
	upserted: z.number().int().optional(),
	stale: z.array(z.string()).optional(),
	ok: z.boolean().optional().describe("check: integrity passed and every sample query found something"),
	integrity: z.object({ ok: z.boolean(), error: z.string().optional() }).optional(),
	counts: searchRebuildCountsSchema.optional(),
	samples: z.array(z.object({ query: z.string(), hits: z.number().int() })).optional(),
	verification: z.object({
		ok: z.boolean(),
		failures: z.array(z.string()),
		shadow: searchRebuildCountsSchema,
		live: searchRebuildCountsSchema,
		ftsRows: z.number().int()
	}).optional()
}).passthrough();

/** `POST /search/admin/rebuild/{action}` 409: the rebuild's state does not allow it, or the swap failed verification. */
export const searchRebuildConflictSchema = z.object({
	error: z.object({ code: z.enum(["RebuildConflict", "VerificationFailed", "RebuildStateUnreadable"]), message: z.string() }),
	verification: z.unknown().optional().describe("VerificationFailed: the same shape as a swap's verification")
});

/** Search Worker error envelope (`{ error: { code, message } }`): 400 has an empty code, 503 `ServiceUnavailable`. */
export const searchWorkerErrorSchema = z.object({
	error: z.object({ code: z.string(), message: z.string() })
});

/**
 * `POST /search` forwarded upstream error: Azure AI Search's JSON envelope
 * (`{ error: { code, message } }`, message names the bad field), or
 * `{ error: "Upstream search error" }` when the upstream body was not JSON.
 * Also the legacy 400 `{ error: "Bad request" }` for a body the Worker cannot read.
 */
export const searchForwardedErrorSchema = z.object({
	error: z.union([
		z.string(),
		z.object({ code: z.string().optional(), message: z.string().optional() })
	])
});

/**
 * R2 `homepage` — RedditPodcastPoster.Models.HomePage.HomePageModel /
 * RecentEpisode (camelCase; TimeSpan as string).
 */
export const homepageEpisodeSchema = z.object({
	id: z.string().uuid(),
	episodeId: z.string().uuid().optional(),
	podcastName: z.string(),
	episodeTitle: z.string(),
	episodeDescription: z.string(),
	length: z.string().optional(),
	duration: z.string(),
	release: isoDateTime,
	releaseDayDisplay: z.string().optional(),
	ids: episodeIdsSchema.optional().nullable(),
	services: episodeServicesSchema.optional().nullable(), // pragma: allowlist secret
	/** Leftover named URL slots until the feed object is republished. */
	spotify: z.string().url().optional().nullable(),
	apple: z.string().url().optional().nullable(),
	youtube: z.string().url().optional().nullable(),
	bbc: z.string().url().optional().nullable(),
	internetArchive: z.string().url().optional().nullable(),
	subjects: z.array(z.string()).optional().nullable(),
	image: z.string().url().optional().nullable(),
	/** IETF language tag; omitted/absent for English. */
	language: z.string().optional().nullable(),
	contentKind: z
		.enum(["Episode", "TvShowEpisode", "Film", "NewsReport"])
		.optional()
		.nullable()
		.describe(
			"Playable kind (RPP homepage publisher). Omitted for a podcast episode (absent means `Episode`). For `NewsReport` / `TvShowEpisode`, `podcastName` is the news organisation / TV show name; for `Film` (no parent) it is the film's own name. `id` is the playable GUID; the website links by kind with short ids."
		)
});

export const homepageResponseSchema = z.object({
	recentEpisodes: z.array(homepageEpisodeSchema),
	episodeCount: z.number(),
	totalDuration: z.string()
});

export const searchSuggestionEntrySchema = z.object({
	/** Clients should treat an unknown type as plain search text. */
	type: z.enum(["subject", "podcast", "tvShow", "newsOrganisation", "film"]),
	canonical: z.string(),
	searchText: z.string(),
	alias: z.string().optional().nullable(),
	/** Item guid. Set on film rows only (film names can repeat; the website builds /film/{name}/{shortId}). */
	id: z.string().uuid().optional()
});

/** R2 `search-suggestions` — flat typeahead match index. */
export const searchSuggestionsResponseSchema = z.object({
	generatedAtUtc: isoDateTime,
	entries: z.array(searchSuggestionEntrySchema)
});

/**
 * R2 `homepage-ssr` (PreProcessedHomepageKey) —
 * RedditPodcastPoster.Models.HomePage.PreProcessedHomePageModel (JSON, not HTML).
 */
export const preProcessedHomepageResponseSchema = z.object({
	totalDurationDays: z.number(),
	episodesByDay: z.record(z.string(), z.array(homepageEpisodeSchema)),
	hasNext: z.boolean(),
	episodesThisWeek: z.number(),
	episodeCount: z.number()
});

/**
 * Shared curator publisher fields (Api.Dtos.PublisherFieldsDto / PublisherFieldsChangeRequest, RPP #1053):
 * news organisation, TV show and film.
 */
const publisherFieldsDtoShape = {
	id: z.string().uuid(),
	name: z.string(),
	/** Publisher.PublisherName (Cosmos `publisher`): network / label / brand. */
	publisher: z.string(),
	description: z.string(),
	language: z.string().optional().nullable(),
	removed: z.boolean(),
	twitterHandle: z.string(),
	blueskyHandle: z.string().optional().nullable(),
	hashTag: z.string().optional().nullable(),
	enrichmentHashTags: z.array(z.string()).optional().nullable(),
	searchTerms: z.string().optional().nullable(),
	knownTerms: z.array(z.string()).optional().nullable(),
	defaultSubject: z.string().optional().nullable(),
	ignoredSubjects: z.array(z.string()).optional().nullable(),
	ignoredAssociatedSubjects: z.array(z.string()).optional().nullable(),
	latestReleased: z.string().optional().nullable(),
	lastIndexed: z.string().optional().nullable()
};

/**
 * Omitted / null = unchanged; `""` clears a string, `[]` clears a list. `language` `""` or English is stored
 * as null. Name is not editable here.
 * `removed` on a news organisation / TV show cascades: every child's `parentRemoved` is set / cleared (its own
 * `removed` is untouched), and on removal every child's search document is deleted. On a film it deletes the film's
 * own search document.
 */
const publisherFieldsChangeShape = {
	/** Publisher.PublisherName; trimmed, `""` clears. */
	publisher: z.string().optional().nullable(),
	description: z.string().optional().nullable(),
	removed: z.boolean().optional().nullable(),
	language: z.string().optional().nullable(),
	twitterHandle: z.string().optional().nullable(),
	blueskyHandle: z.string().optional().nullable(),
	hashTag: z.string().optional().nullable(),
	enrichmentHashTags: z.array(z.string()).optional().nullable(),
	searchTerms: z.string().optional().nullable(),
	knownTerms: z.array(z.string()).optional().nullable(),
	defaultSubject: z.string().optional().nullable(),
	ignoredSubjects: z.array(z.string()).optional().nullable(),
	ignoredAssociatedSubjects: z.array(z.string()).optional().nullable()
};

/** Shared curator playable fields (Api.Dtos.PlayableFieldsDto): news report and TV-show episode. */
const playableFieldsDtoShape = {
	id: z.string().uuid(),
	title: z.string(),
	description: z.string(),
	release: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
	duration: z.string(),
	explicit: z.boolean(),
	ignored: z.boolean(),
	removed: z.boolean(),
	posted: z.boolean(),
	tweeted: z.boolean(),
	blueskyPosted: z.boolean(),
	subjects: z.array(z.string()),
	searchTerms: z.string().optional().nullable(),
	hashTag: z.string().optional().nullable(),
	language: z.string().optional().nullable(),
	guests: z.array(z.string()).optional().nullable(),
	guestPeople: z.array(personDtoSchema).optional().nullable(),
	guestSuggestions: z.array(episodeDtoPersonMatchSchema).optional().nullable(),
	services: z.record(z.string(), serviceLinkDtoSchema).optional().nullable(),
	additionalYouTube: additionalYouTubeDtoField
};

/** Guests, as in the episode edit API: replaces the list; `[]` clears (stored null); blank names dropped, names trimmed. */
const guestsChange = z.array(z.string()).optional().nullable();

/**
 * Post status, as in the episode edit API (`episodeChangeRequestSchema`): `posted` sets the flag; `tweeted` sets the
 * flag and true → false also deletes the tweet; `blueskyPosted` mirrors tweeted (true = curator/manual mark; true →
 * false deletes the Bluesky post and clears state only when it is gone); `unBluesky: true` is a backward-compat
 * alias for the Bluesky delete path.
 */
const postStatusChangeShape = {
	posted: z.boolean().optional().nullable(),
	tweeted: z.boolean().optional().nullable(),
	/**
	 * RPP #1934: clears the tweeted state and the stored tweet post id WITHOUT calling X (for a tweet already deleted
	 * on X, or when X's delete quota is exhausted). Idempotent; wins over `tweeted: false`; Posted and Bluesky are untouched.
	 */
	markUnTweeted: z.boolean().optional(),
	blueskyPosted: z.boolean().optional().nullable(),
	unBluesky: z.boolean().optional().nullable()
};

/**
 * Playable `services` patch link (film, TV episode, news report): a blank `url` and `image` removes the key;
 * URLs are absolute http(s). `lang` is not on this PATCH surface (RPP #1130).
 */
export const filmServiceLinkChangeSchema = z.object({
	url: z.string().optional().nullable(),
	image: z.string().optional().nullable()
});

/**
 * Api.Dtos.PlayableFieldsChangeRequest. Omitted / null = unchanged. Azure validates `release` (`yyyy-MM-dd` only)
 * and `duration` (non-negative TimeSpan) and returns 400 before applying anything. `removed: true` also deletes
 * the search document. `services` matches film / RPP #1130 (news + TV episode PATCH).
 */
const playableFieldsChangeShape = {
	title: z.string().optional().nullable(),
	description: z.string().optional().nullable(),
	release: z.string().optional().nullable(),
	duration: z.string().optional().nullable(),
	explicit: z.boolean().optional().nullable(),
	ignored: z.boolean().optional().nullable(),
	removed: z.boolean().optional().nullable(),
	...postStatusChangeShape,
	subjects: z.array(z.string()).optional().nullable(),
	searchTerms: z.string().optional().nullable(),
	hashTag: z.string().optional().nullable(),
	language: z.string().optional().nullable(),
	guests: guestsChange,
	services: z
		.record(z.string(), filmServiceLinkChangeSchema)
		.optional()
		.nullable()
		.describe(
			"Per key, as the episode / film edit: the key is resolved from the URL (youtube, bbcIplayer, internetArchive, …); blank url and image removes the key. Absolute http(s) only."
		),
	...additionalYouTubeChangeShape
};

/**
 * Optional copy of a DTO shape. The TV and film GET DTOs gained these fields in RPP #1053, so they are optional
 * here and the schema still accepts the older Azure shape during rollout.
 */
function optionalShape<T extends z.ZodRawShape>(shape: T) {
	return z.object(shape).partial().shape;
}

const publisherFieldsDtoExtras = z.object(publisherFieldsDtoShape).omit({ id: true, name: true }).shape;
const playableFieldsDtoExtras = z.object(playableFieldsDtoShape).omit({ id: true, title: true }).shape;

/**
 * Podcast discovery flags a news organisation / TV show keeps under `indexing` (same wire names and rules as
 * `podcastChangeRequestSchema`). Null/omitted = unchanged.
 */
const catalogueParentFlagsChangeShape = {
	ignoreAllEpisodes: z
		.boolean()
		.optional()
		.nullable()
		.describe("`true`: new items are stored ignored. `false` clears."),
	bypassShortEpisodeChecking: z
		.boolean()
		.optional()
		.nullable()
		.describe(
			"Skip the global short-episode check. New news organisations are created with it on; send `false` to turn it off."
		),
	alwaysPromoteAsHero: z
		.boolean()
		.optional()
		.nullable()
		.describe(
			"New items from the last week are appended to the homepage hero list. New news organisations are created with it on; send `false` to turn it off."
		),
	skipEnrichingFromYouTube: z.boolean().optional().nullable(),
	minimumDuration: z
		.string()
		.optional()
		.nullable()
		.describe('TimeSpan (e.g. `00:01:30`); shorter new items are dropped. `""` clears.'),
	releaseAuthority: serviceEnumSchema.optional().nullable(),
	unsetReleaseAuthority: z.boolean().optional().nullable().describe("`true` clears `releaseAuthority`."),
	youTubePublicationDelay: z
		.string()
		.optional()
		.nullable()
		.describe('TimeSpan (may be negative, e.g. `-1:00:00`). `""` clears.')
};

/** The same flags as returned by GET (stored values; unset is off). Optional for rollout. */
const catalogueParentFlagsDtoShape = {
	ignoreAllEpisodes: z.boolean().optional().nullable(),
	bypassShortEpisodeChecking: z
		.boolean()
		.optional()
		.nullable()
		.describe("Stored value; new news organisations are created with it on. Unset is off."),
	alwaysPromoteAsHero: z
		.boolean()
		.optional()
		.nullable()
		.describe("Stored value; new news organisations are created with it on. Unset is off."),
	skipEnrichingFromYouTube: z.boolean().optional().nullable(),
	minimumDuration: z.string().optional().nullable(),
	releaseAuthority: serviceEnumSchema.optional().nullable(),
	youTubePublicationDelay: z.string().optional().describe('TimeSpan "g" format; `""` when unset.')
};

/**
 * Api.Dtos.ServiceIdsChangeRequest (RPP #1053): news organisation / TV show service ids, stored under the parent's
 * `indexing` block (RPP #1050). Wire names and rules match the podcast edit API. Null/omitted = unchanged.
 * URL submission matches a submitted episode's channel / show to the outlet or show on these ids.
 */
const serviceIdsChangeShape = {
	youTubeChannelId: z.string().optional().nullable().describe('YouTube channel id (`UC…`). Trimmed; `""` clears.'),
	youTubePlaylistId: z
		.string()
		.optional()
		.nullable()
		.describe("YouTube playlist id. Trimmed; whitespace clears; a replaced id is kept in `youTubePlaylistIdHistory`."),
	clearYouTubeIndexingHints: z
		.boolean()
		.optional()
		.nullable()
		.describe(
			"`true` clears `indexing.youTubeIndexingHints` only so the next indexing pass does a full playlist walk."
		),
	spotifyId: z.string().optional().nullable().describe('Spotify show id. `""` clears.'),
	appleId: z.number().int().optional().nullable().describe("Apple Podcasts id. Use `nullAppleId: true` to clear."),
	nullAppleId: z.boolean().optional().nullable().describe("`true` clears `appleId` (wins over `appleId`)."),
	indexAllEpisodes: z
		.boolean()
		.optional()
		.nullable()
		.describe("Auto-index every episode. `true` clears `episodeIncludeTitleRegex`."),
	titleRegex: z.string().optional().nullable().describe('`""` clears.'),
	descriptionRegex: z.string().optional().nullable().describe('`""` clears.'),
	episodeMatchRegex: z.string().optional().nullable().describe('`""` clears.'),
	episodeIncludeTitleRegex: z
		.string()
		.optional()
		.nullable()
		.describe('Auto-index only matching titles; a non-blank value sets `indexAllEpisodes` false. `""` clears.'),
	...catalogueParentFlagsChangeShape
};

/** Api.Dtos.ServiceIdsDto: the same ids returned flat (empty / null when the parent has no `indexing`). Optional for rollout. */
const serviceIdsDtoShape = {
	youTubeChannelId: z.string().optional(),
	youTubePlaylistId: z.string().optional(),
	youTubePlaylistIdHistory: z.array(z.object({ id: z.string(), replacedAt: z.string() })).optional().nullable(),
	youTubeIndexingHints: youTubeIndexingHintsDtoSchema.optional().nullable(),
	spotifyId: z.string().optional(),
	appleId: z.number().int().optional().nullable(),
	indexAllEpisodes: z.boolean().optional(),
	titleRegex: z.string().optional(),
	descriptionRegex: z.string().optional(),
	episodeMatchRegex: z.string().optional(),
	episodeIncludeTitleRegex: z.string().optional(),
	...catalogueParentFlagsDtoShape
};

/** Api.Dtos.TvShowTrailerDto: same shape as FilmTrailerDto; `id` is the episode the trailer was attached from; `duration` is `h:mm:ss`. */
export const tvShowTrailerDtoSchema = z.object({
	id: z.string().uuid(),
	title: z.string(),
	url: z.string().url(),
	image: z.string().url().optional().nullable(),
	release: z.string().optional().nullable().describe("When the trailer was published (UTC, ISO 8601)."),
	duration: z.string()
});

/** Api.Dtos.TvShowTrailerChangeRequest: a trailer to keep, with an optional new title (blank keeps it). */
export const tvShowTrailerChangeSchema = z.object({
	id: z.string().uuid(),
	title: z.string().optional().nullable()
});

/** PATCH /tvshow 409: the keep-list did not list a trailer that is stored. Nothing was saved. */
export const tvShowStaleTrailersConflictSchema = z.object({
	message: z.string().optional(),
	unexpectedTrailerIds: z.array(z.string().uuid()).optional()
});

/** Api.Dtos.TvShowDto: publisher fields (RPP #1053) + canonical ids + service ids. */
export const tvShowDtoSchema = z.object({
	id: z.string().uuid(),
	name: z.string(),
	imdb: z.string().url().optional().nullable(),
	imdbId: z.string().optional().nullable(),
	tvdb: z.string().url().optional().nullable(),
	tvdbId: z.number().int().optional().nullable(),
	tmdbId: z.number().int().optional().nullable(),
	trailers: z.array(tvShowTrailerDtoSchema).optional().nullable()
		.describe("Trailers attached from podcast episodes, in display order (RPP #1412). Omitted when the show has none."),
	services: z.record(z.string(), serviceLinkDtoSchema).optional().nullable()
		.describe("Watch links for the show by service key, e.g. netflix, hboMax (RPP #1895). Omitted when there are none."),
	...optionalShape(publisherFieldsDtoExtras),
	...serviceIdsDtoShape
});

/** Api.Dtos.TvShowEpisodeDto: playable fields incl. guests (RPP #1053) + its show + canonical ids. */
export const tvShowEpisodeDtoSchema = z.object({
	id: z.string().uuid(),
	tvShowId: z.string().uuid(),
	tvShowName: z.string().optional().nullable(),
	title: z.string(),
	imdb: z.string().url().optional().nullable(),
	imdbId: z.string().optional().nullable(),
	tvdb: z.string().url().optional().nullable(),
	tvdbId: z.number().int().optional().nullable(),
	tmdbId: z.number().int().optional().nullable(),
	...optionalShape(playableFieldsDtoExtras),
	image: z.string().url().optional().nullable()
		.describe("Image from the episode's identity (TMDB still; RedditPodcastPoster#1430). Search uses it only when no service has an image.")
});

/**
 * Api.Dtos.TvShowChangeRequest: identity ids plus the shared publisher fields.
 * `imdbId` is `tt` + 7–10 digits (`""` clears); `tvdbId` / `tmdbId` use `0` to clear (negative is a 400).
 * `searchTerms` / `language` / `removed` are also copied to every episode of the show (removal cascades).
 */
export const tvShowChangeRequestSchema = z.object({
	services: z.record(z.string(), filmServiceLinkChangeSchema).optional().nullable()
		.describe("Watch links, per key as the film PATCH (RPP #1895): the key is resolved from the URL (netflix, hboMax, …); blank url and image removes the key; a URL must be absolute http(s)."),
	imdbId: z.string().optional().nullable().describe("IMDb title id: `tt` + 7–10 digits. `\"\"` clears."),
	tvdbId: z.number().int().optional().nullable().describe("TheTVDB series id. `0` clears; negative is a 400."),
	tmdbId: z.number().int().optional().nullable().describe("TMDB series id. `0` clears; negative is a 400."),
	trailers: z.array(tvShowTrailerChangeSchema).optional().nullable()
		.describe("The trailers to keep, in display order, with optional rename. Omitted trailers are removed; [] removes all. Unknown or repeated id is a 400. Trailers are added by POST /episode/{podcastId}/{episodeId}/tvshow-trailer. Send expectedTrailerIds with this field."),
	expectedTrailerIds: z.array(z.string().uuid()).optional().nullable()
		.describe("Trailer ids the client last saw. When trailers is sent, a stored trailer whose id is not in this list is a 409 and nothing is saved. Omitted or empty means the client listed no trailer ids."),
	...publisherFieldsChangeShape,
	...serviceIdsChangeShape
});

/**
 * Api.Dtos.TvShowEpisodeChangeRequest: identity ids plus the shared playable fields (same rules as news reports).
 * Id clear/empty semantics match Azure (`""` / `0`).
 */
export const tvShowEpisodeChangeRequestSchema = z.object({
	imdbId: z.string().optional().nullable().describe("IMDb title id: `tt` + 7–10 digits. `\"\"` clears."),
	tvdbId: z.number().int().optional().nullable().describe("TheTVDB episode id. `0` clears; negative is a 400."),
	tmdbId: z.number().int().optional().nullable().describe("TMDB episode id. `0` clears; negative is a 400."),
	...playableFieldsChangeShape
});

/** Api.Dtos.FilmTrailerDto: `id` is the episode the trailer was attached from; `duration` is `h:mm:ss`. */
export const filmTrailerDtoSchema = z.object({
	id: z.string().uuid(),
	title: z.string(),
	url: z.string().url(),
	image: z.string().url().optional().nullable(),
	release: z.string().optional().nullable().describe("When the trailer was published (UTC, ISO 8601)."),
	duration: z.string()
});

/** Api.Dtos.FilmTrailerChangeRequest: a trailer to keep, with an optional new title (blank keeps it). */
export const filmTrailerChangeSchema = z.object({
	id: z.string().uuid(),
	title: z.string().optional().nullable()
});

export const episodeYouTubeAlternateAttachRequestSchema = z.object({
	targetKind: z.enum(["Film", "NewsReport", "TvShowEpisode", "Episode"]),
	targetId: z.string().uuid()
});

export const episodeYouTubeAlternateAttachResponseSchema = z.object({
	targetId: z.string().uuid().optional().nullable(),
	name: z.string().optional().nullable(),
	error: z.string().optional().nullable(),
	failureIndexing: z.boolean().optional()
});

/** RPP #1876 undo-attach. `episode` is the raw downloader-dump row, open on purpose: the Worker forwards it untouched. */
export const episodeUndoAttachRequestSchema = z.object({
	attachKind: z.enum(["YouTubeAlternate", "FilmTrailer", "TvShowTrailer"]),
	targetKind: z.enum(["Episode", "TvShowEpisode", "Film", "NewsReport", "TvShow"]),
	targetId: z.string().uuid(),
	episode: z.record(z.string(), z.unknown())
});

export const episodeUndoAttachResponseSchema = z.object({
	episodeId: z.string().uuid().optional().nullable(),
	targetId: z.string().uuid().optional().nullable(),
	name: z.string().optional().nullable(),
	failureIndexing: z.boolean().optional(),
	targetReverted: z.boolean().optional(),
	unrevertedTargetLinks: z.array(z.string()).optional().nullable(),
	unrevertedTargetSubjects: z.array(z.string()).optional().nullable(),
	reason: z.string().optional().nullable(),
	error: z.string().optional().nullable()
});

/**
 * Api.Dtos.FilmDto: publisher fields + IMDb + the playable fields a film has (RPP #1053).
 * `release` is `yyyy` for a year-only release, otherwise `yyyy-MM-dd`. Films have no title (the name is the title).
 */
export const filmDtoSchema = z.object({
	id: z.string().uuid(),
	name: z.string(),
	imdb: z.string().url().optional().nullable(),
	imdbId: z.string().optional().nullable(),
	tmdbId: z.number().int().optional().nullable(),
	...optionalShape({
		...publisherFieldsDtoExtras,
		release: z.string().regex(/^\d{4}(-\d{2}-\d{2})?$/).optional().nullable(),
		duration: z.string(),
		explicit: z.boolean(),
		ignored: z.boolean(),
		posted: z.boolean(),
		tweeted: z.boolean(),
		blueskyPosted: z.boolean(),
		subjects: z.array(z.string()),
		guests: z.array(z.string()).optional().nullable(),
		guestPeople: z.array(personDtoSchema).optional().nullable(),
		guestSuggestions: z.array(episodeDtoPersonMatchSchema).optional().nullable(),
		services: z.record(z.string(), serviceLinkDtoSchema).optional().nullable(),
		trailers: z.array(filmTrailerDtoSchema).optional().nullable(),
		additionalYouTube: z.array(youTubeAlternateDtoSchema).optional().nullable()
			.describe("Extra YouTube uploads in display order (RPP #1411). Omitted when the film has none."),
		image: z.string().url().optional().nullable()
			.describe("Image from the film's identity (TMDB backdrop, else poster; RedditPodcastPoster#1430). Search uses it only when no service has an image."),
		alternativeTitles: z.array(z.string()).optional().nullable()
			.describe("Other titles the film is known by (original, alternative and translated; RedditPodcastPoster#1431). Omitted when never set; [] when a curator cleared them or TMDB had none.")
	})
});

/**
 * Api.Dtos.FilmChangeRequest: `imdbId` / `tmdbId`, the shared publisher fields (publisher, description, removed …; no
 * propagation: films have no children), the film's playable fields and the episode-style post status. `release` is
 * `yyyy` or `yyyy-MM-dd`, and `duration` is a non-negative TimeSpan; Azure returns 400 before applying anything.
 * `removed: true` also deletes the film's search document.
 */
export const filmChangeRequestSchema = z.object({
	imdbId: z.string().optional().nullable().describe("IMDb title id: `tt` + 7–10 digits. `\"\"` clears."),
	tmdbId: z.number().int().min(0).max(2147483647).optional().nullable()
		.describe("TMDB movie id (int32, 0–2147483647, as RPP binds `int?`). `0` clears; negative is a 400; values outside int32 are rejected by RPP's request binding (currently a 500, RedditPodcastPoster#1231)."),
	services: z.record(z.string(), filmServiceLinkChangeSchema).optional().nullable()
		.describe("Per key, as the episode edit: the key is resolved from the URL (youtube, bbcIplayer, internetArchive, …); blank url and image removes the key."),
	trailers: z.array(filmTrailerChangeSchema).optional().nullable()
		.describe("The trailers to keep, in display order, with optional rename. Omitted trailers are removed; [] removes all. Unknown or repeated id is a 400. Send expectedTrailerIds with this field."),
	expectedTrailerIds: z.array(z.string().uuid()).optional().nullable()
		.describe("Trailer ids the client last saw. When trailers is sent, a stored trailer whose id is not in this list is a 409 and nothing is saved. Omitted or empty means the client listed no trailer ids."),
	additionalYouTube: z.array(youTubeAlternateChangeSchema).optional().nullable()
		.describe("Additional YouTube uploads to keep, in display order (RPP #1411). Existing entries are identified by youTubeId; a new entry is added from a YouTube url. Omitted entries are removed; [] removes all. Send expectedAdditionalYouTubeIds with this field."),
	expectedAdditionalYouTubeIds: z.array(z.string()).optional().nullable()
		.describe("Additional YouTube ids the client last saw. When additionalYouTube is sent, a stored id not in this list is a 409 and nothing is saved."),
	promoteYouTubeId: z.string().optional().nullable()
		.describe("The YouTube id of an additional upload to swap into the primary services.youtube link. The previous primary becomes an additional upload."),
	...publisherFieldsChangeShape,
	release: z.string().optional().nullable(),
	duration: z.string().optional().nullable(),
	explicit: z.boolean().optional().nullable(),
	ignored: z.boolean().optional().nullable(),
	...postStatusChangeShape,
	subjects: z.array(z.string()).optional().nullable(),
	guests: guestsChange,
	alternativeTitles: z.array(z.string()).optional().nullable()
		.describe("Other titles the film is known by (RedditPodcastPoster#1431). Replaces the list; [] clears it. [] (a curator cleared them or TMDB had none) is not refilled, except when a later PATCH changes the IMDb or TMDB id and does not send this field. Blanks, the film's own name and repeats (case-insensitive) are dropped."),
	image: z.union([z.literal(""), z.string().url()]).optional().nullable()
		.describe("The film's identity image (TMDB backdrop or poster; RedditPodcastPoster#1435). `\"\"` clears; omitted = unchanged. A value sent here is not overwritten by identity fill in the same PATCH.")
});

/** PATCH /film 409: the keep-list did not list a trailer that is stored. Nothing was saved. */
export const filmStaleTrailersConflictSchema = z.object({
	message: z.string().optional(),
	unexpectedTrailerIds: z.array(z.string().uuid()).optional(),
	unexpectedAdditionalYouTubeIds: z.array(z.string()).optional()
});

/** PATCH 409 for a news report, TV episode or podcast episode: stored additional YouTube ids were not in expectedAdditionalYouTubeIds. Nothing was saved. */
export const staleAdditionalYouTubeConflictSchema = z.object({
	message: z.string().optional(),
	unexpectedAdditionalYouTubeIds: z.array(z.string()).optional()
});

/**
 * One extra YouTube channel a news organisation owns besides `youTubeChannelId` (RPP #1370), optionally scoped to one
 * playlist on that channel. Without a playlist the channel is claimed channel-wide.
 */
export const additionalYouTubeChannelSchema = z.object({
	youTubeChannelId: z.string().describe(
		"YouTube channel id (`UC` + 22 characters). Trimmed. " +
			"On PATCH, a missing or blank id with a playlist is a 400 `invalidAdditionalYouTubeChannelId`; a blank entry with no playlist is dropped."
	),
	youTubePlaylistId: z
		.string()
		.optional()
		.nullable()
		.describe(
			"Optional playlist on this channel; only its videos belong to the organisation. Omitted, null or whitespace means the whole channel. " +
				"Must be owned by `youTubeChannelId`."
		)
});

/** GET: the channels with their playlists (null when whole channel), plus the channel ids alone for older clients. */
const additionalYouTubeChannelsDtoShape = {
	additionalYouTubeChannels: z.array(additionalYouTubeChannelSchema).optional().nullable(),
	additionalYouTubeChannelIds: z.array(z.string()).optional().nullable()
};

/**
 * PATCH: send `additionalYouTubeChannels` (objects) or the older `additionalYouTubeChannelIds` (ids only), not both.
 * Either list replaces the stored list, `[]` clears it, omitted or null leaves it. In the ids-only form a channel already
 * stored keeps its playlist and flags (no playlist check), new ids are added channel-wide and an id left out is removed;
 * only `additionalYouTubeChannels` can set or clear a playlist (RPP #1392).
 */
const additionalYouTubeChannelsChangeShape = {
	additionalYouTubeChannels: z.array(additionalYouTubeChannelSchema).optional().nullable(),
	additionalYouTubeChannelIds: z
		.array(z.string())
		.optional()
		.nullable()
		.describe(
			"Older ids-only form: a channel already stored keeps its playlist and flags; new ids are added channel-wide; an id left out is removed. " +
				"Only `additionalYouTubeChannels` can set or clear a playlist. Not with `additionalYouTubeChannels`."
		)
};

/**
 * Api.Dtos.NewsOrganisationDto (RPP #1053). `additionalYouTubeChannels` and `additionalYouTubeChannelIds` are `[]`
 * when there are none (RPP #1370).
 */
export const newsOrganisationDtoSchema = z.object({
	...publisherFieldsDtoShape,
	...serviceIdsDtoShape,
	...additionalYouTubeChannelsDtoShape
});

/**
 * Api.Dtos.NewsOrganisationChangeRequest: the shared publisher fields plus the service ids. Search terms, language and
 * removed are copied to reports (removal cascades). `name` is not here: rename is `POST /newsorganisation/name/:identifier`.
 */
export const newsOrganisationChangeRequestSchema = z.object({
	...publisherFieldsChangeShape,
	...serviceIdsChangeShape,
	...additionalYouTubeChannelsChangeShape
});

/**
 * 400 body for `PATCH /newsorganisation/{id}`: RPP returns `{ message, code }` for playlist refusals (main channel or an
 * additional channel's playlist), channel-wide claim conflicts (main or additional channel) and the additional-channel
 * refusals (RPP #1370). `youTubePlaylistLookupFailed` is a 503, not a 400 code.
 */
export const newsOrganisationPatchBadRequestSchema = errorSchema.extend({
	code: z
		.enum([
			"invalidAdditionalYouTubeChannelId",
			"additionalYouTubeChannelIsMainChannel",
			"channelWideYouTubeConflict",
			"youTubePlaylistNotFound",
			"youTubePlaylistIdInvalid",
			"youTubePlaylistChannelMismatch"
		])
		.optional()
		.describe(
			"Refusal code: playlist refusals on the main or an additional channel (`youTubePlaylistNotFound`, `youTubePlaylistIdInvalid`, `youTubePlaylistChannelMismatch`), " +
				"channel-wide claim conflicts on the main or an additional channel (`channelWideYouTubeConflict`) and the additional-channel refusals " +
				"(`invalidAdditionalYouTubeChannelId`, `additionalYouTubeChannelIsMainChannel`); absent for other 400s"
		)
});

/**
 * 503 body for `PATCH /newsorganisation/{id}` when YouTube could not be asked about a playlist (main or additional
 * channel). Nothing was saved; retry the same PATCH.
 */
export const newsOrganisationPatchUnavailableSchema = errorSchema.extend({
	code: z.literal("youTubePlaylistLookupFailed").optional()
});

/** Api.Dtos.NewsReportDto (RPP #1053). `release` is `yyyy-MM-dd`; `duration` is `h:mm:ss`. */
export const newsReportDtoSchema = z.object({
	...playableFieldsDtoShape,
	newsOrganisationId: z.string().uuid(),
	newsOrganisationName: z.string().optional().nullable(),
	newsShowId: z.string().uuid().optional().describe("The news show the report belongs to; omitted for a desk report."),
	newsShowName: z.string().optional().describe("The show's name; omitted for a desk report.")
});

/** Api.Dtos.NewsReportChangeRequest: the shared playable fields, including guests. */
export const newsReportChangeRequestSchema = z.object(playableFieldsChangeShape);

/** Azure PATCH 404 body for news commands: the id that was not found. */
export const notFoundIdSchema = z.object({
	id: z.string().uuid()
});

/** POST /newsshow body (curator create). Documentation only: no route runs this schema; Azure validates the fields and refuses an empty name. */
export const newsShowCreateRequestSchema = z.object({
	name: z.string().trim().min(1),
	newsOrganisationId: z.string().uuid(),
	description: z.string().nullable().optional(),
	publisher: z.string().nullable().optional(),
	language: z.string().nullable().optional(),
	searchTerms: z.string().nullable().optional()
});

/**
 * Command outcome for POST /newsshow (202 Accepted): the backend's NewsShowCreateResponse. Never the read model;
 * the client GETs /newsshow/:id for it.
 */
export const newsShowCreateResponseSchema = z.object({
	id: z.string().uuid().optional(),
	name: z.string().optional(),
	newsOrganisationId: z.string().uuid().optional(),
	newsOrganisationName: z.string().optional(),
	message: z.string().optional()
});

/** GET /newsshow/:id body: the news show read model (NewsShowDto). */
export const newsShowDtoSchema = z.object({
	newsOrganisationId: z.string().uuid(),
	newsOrganisationName: z.string().nullable().optional(),
	...serviceIdsDtoShape,
	...additionalYouTubeChannelsDtoShape
});

/**
 * PATCH /newsshow/:id body (NewsShowChangeRequest): the shared publisher fields, service ids and additional YouTube
 * channels. Omitted fields keep their stored values.
 */
export const newsShowPatchRequestSchema = z.object({
	...publisherFieldsChangeShape,
	...serviceIdsChangeShape,
	...additionalYouTubeChannelsChangeShape
});

/** POST /newsshow/:id/reports/move body: 1-500 report guids. */
export const newsShowReportsMoveRequestSchema = z.object({
	reportIds: z.array(z.string().uuid()).min(1).max(500)
});

/** POST /newsshow/reports/clear body (inverse of move): 1-500 report guids. */
export const newsShowReportsClearRequestSchema = newsShowReportsMoveRequestSchema;

/** `GET /search/lookup/episode/{service}/{id}` path (cultpodcasts/Api#359, read:mcp). */
export const searchLookupServiceParam = z.object({
	service: z.enum(["spotify", "apple", "youtube"]).describe("Which service id `id` is."),
	id: z.string().min(1).max(512).describe("The Spotify, Apple or YouTube id of the episode.")
});

/** `GET /search/docs/{id}` path (cultpodcasts/Api#359, read:mcp). */
export const searchDocIdParam = z.object({
	id: z.string().min(1).max(512).describe("The document id (the Cosmos id of the playable).")
});

/** 200 of `GET /search/lookup/episode/{service}/{id}`: the one document with that id. */
export const searchLookupEpisodeResponseSchema = z.object({
	id: z.string().describe("The episode (document) id."),
	kind: z.string().describe("Catalogue kind: Episode, TvShowEpisode, Film or NewsReport."),
	podcastAppleId: z.string().nullable().describe("The Apple podcast id, when the document has one.")
});

/** 200 of `GET /search/docs/{id}`: the Azure-shaped document `docs/search` returns (`@search.score` is 1). */
export const searchDocSchema = z.looseObject({
	id: z.string(),
	contentKind: z.string(),
	title: z.string().nullable().optional()
});

/** `GET /search/lookup/docs` query (cultpodcasts/Api#442). The search Worker refuses any other parameter. */
export const searchDocsQueryParam = z.object({
	id: z.string().optional().describe("Document id."),
	kind: z.enum(["Episode", "TvShowEpisode", "Film", "NewsReport"]).optional(),
	series: z.string().optional().describe("Whole series name; case- and accent-insensitive."),
	spotifyId: z.string().optional(),
	appleId: z.string().optional(),
	youtubeId: z.string().optional().describe("Primary YouTube id."),
	podcastAppleId: z.string().optional(),
	newsShowId: z.string().optional(),
	lang: z.string().optional(),
	releaseFrom: z.string().optional().describe("On or after: YYYY-MM-DD or YYYY-MM-DDTHH:MM:SSZ."),
	releaseBefore: z.string().optional().describe("Before: YYYY-MM-DD or YYYY-MM-DDTHH:MM:SSZ."),
	match: z.string().min(1).max(512).optional().describe("Full-text search, Azure simple syntax."),
	order: z.enum(["relevance", "release_desc", "release_asc"]).optional().describe("`relevance` needs `match`."),
	limit: z.string().optional().describe("1 to 50; default 20."),
	cursor: z.string().optional().describe("`nextCursor` of the previous page; release orders only.")
});

/** 200 of `GET /search/lookup/docs`: allow-listed columns only, at most 256 KiB. */
export const searchDocsQueryResponseSchema = z.object({
	items: z.array(
		z.object({
			id: z.string(),
			kind: z.string(),
			title: z.string().nullable(),
			seriesName: z.string().nullable(),
			release: z.string(),
			duration: z.string(),
			lang: z.string().nullable().describe("Null means English."),
			spotifyId: z.string().nullable(),
			appleId: z.string().nullable(),
			podcastAppleId: z.string().nullable(),
			youtubeId: z.string().nullable(),
			newsShowId: z.string().nullable(),
			newsShowName: z.string().nullable()
		})
	),
	count: z.number().int().describe("Number of items returned."),
	hasMore: z.boolean().describe("More documents match than were returned."),
	truncated: z.boolean().describe("Rows were dropped to keep the body within 256 KiB."),
	nextCursor: z.string().nullable().optional().describe("Pass as `cursor` for the next page; null on the last page and in relevance order.")
});

/** 200 of `GET /search/lookup/counts`. */
export const searchCountsResponseSchema = z.object({
	total: z.number().int(),
	byKind: z.record(z.string(), z.number().int())
});

/** 409 of `GET /search/lookup/episode/{service}/{id}`: more than one document has the id; `ids` names up to two. */
export const searchLookupConflictSchema = z.object({
	error: z.object({ code: z.literal("Ambiguous"), message: z.string() }),
	ids: z.array(z.string()).describe("The ids of the matching documents (at most two).")
});

/**
 * Staged submissions (cultpodcasts/Api#351, RPP #1211). Hand-written because `@cultpodcasts/contracts` 0.1.4 carries none
 * of them. Shapes mirror RPP `Api.Dtos.StagedSubmissionDto` and `StagedSubmissionCommands` (camelCase `JsonPropertyName`s).
 */

/** Api.Dtos.StagedSubmissionReturnDto: a supervisor return, oldest first (who returned it is not exposed). */
export const stagedSubmissionReturnSchema = z.object({
	returnedAt: isoDateTime,
	reason: z.string()
});

/** Api.Dtos.StagedSubmissionSubmittedByDto (RPP #1867): subject and permission only; no name or email is stored. */
export const stagedSubmissionSubmittedBySchema = z.object({
	subject: z.string().describe("Opaque Auth0 subject of the submitter (a stable identifier, not a name or email)."),
	permission: z.string().describe("The permission the submit was made under: `curate`, `curate:supervised` or `submit`.")
});

/**
 * Api.Dtos.StagedSubmissionChoicesDto (RPP #2253): the curator's choices for the episode a staged item creates. The body
 * of PUT /staged-submissions/{id}/choices, which replaces the whole set, and the `choices` property of the item.
 */
export const stagedSubmissionChoicesSchema = z.object({
	keepAsPodcast: z.boolean().optional(),
	addSubjects: z.array(z.string()).optional(),
	removeSubjects: z.array(z.string()).optional(),
	searchTerms: z.array(z.string()).optional().describe("Single terms added to the episode's search terms."),
	language: z.string().optional().describe("A supported language code, or `en` for English. Omitted keeps the language the episode is created with.")
});

/** Api.Dtos.StagedSubmissionDto: the read model of GET /staged-submissions and /{id}. */
export const stagedSubmissionSchema = z.object({
	id: z.string().uuid(),
	state: z.string().describe("Staged, AwaitingSupervisorReview, Committing, Committed or Discarded."),
	source: z.string().describe("Website, Discovery or SignedOutQueue (promoted from the signed-out queue, Api#353)."),
	submittedUrl: z.string(),
	normalisedUrls: z.array(z.string()),
	etag: z.string().optional().describe(
		"The item's Cosmos ETag (RPP #1817). Send it back verbatim as `If-Match` on commit, approve and return. Omitted when the stored item has none. The single GET also sends it as the `ETag` response header."
	),
	service: z.string().optional(),
	createdAt: isoDateTime,
	updatedAt: isoDateTime,
	expiresAt: isoDateTime,
	discardReason: z.string().optional(),
	choices: stagedSubmissionChoicesSchema.optional().describe("RPP #2253: the curator's saved choices. Omitted when none are saved."),
	submittedBy: stagedSubmissionSubmittedBySchema.optional().describe(
		"RPP #1867: who submitted the item. Sent only to a caller who reads any subject's items (`curate`, `curate:supervised` or `supervise`); omitted (never null) for a `submit`-only caller, even on their own item. The Worker forwards it verbatim."
	),
	returns: z.array(stagedSubmissionReturnSchema)
});

export const stagedSubmissionListResponseSchema = z.array(stagedSubmissionSchema);

/** Api.Dtos.StagedSubmissionCommitRequest `parent`: an existing parent by id, or a new one by draft name. */
export const stagedSubmissionCommitParentSchema = z.discriminatedUnion("mode", [
	z.object({ mode: z.literal("existing"), id: z.string().uuid() }),
	z.object({ mode: z.literal("new"), draft: z.object({ name: z.string().min(1) }) })
]);

/**
 * Api.Dtos.StagedSubmissionCommitRequest (RPP #1861). No auto-index field: a parent created by steering never indexes all episodes (server rule).
 * `parent` is optional on the wire. The server derives the parent kind from `kind` (Episode: podcast, TvShowEpisode: TV show,
 * NewsReport: news organisation), so `parent` is required for those three kinds and a missing one is refused with 400 `InvalidDecision`.
 * A Film takes no parent: sending one is refused with 400 `InvalidDecision` ("A film has no parent."). The Worker forwards the body as sent
 * and passes the refusal through. The identity candidate key (`selectedIdentityKey`) is not accepted on commit yet (deferred in RPP).
 */
export const stagedSubmissionCommitRequestSchema = z.object({
	kind: z.enum(["Episode", "TvShowEpisode", "Film", "NewsReport"]).describe("The content kind, by RPP `ContentKind` name."),
	parent: stagedSubmissionCommitParentSchema.optional().describe(
		"Required for Episode, TvShowEpisode and NewsReport (existing by id, or new by draft name). Omit for a Film: a Film has no parent and a parent on a Film is refused with 400 InvalidDecision."
	),
	edits: z.object({
		title: z.string().optional(),
		description: z.string().optional()
	}).optional(),
	languageDecision: z.enum(["add", "continue", "cancel"]).optional().describe("Answer to the language gate."),
	identityDecision: z.enum(["select", "continue", "cancel"]).optional().describe(
		"Answer to the identity gate, as RPP defines: select, continue or cancel. The candidate key (selectedIdentityKey) is not accepted on commit yet, so the website offers only continue."
	)
});

/** Api.Dtos.StagedSubmissionDiscardRequest as discard reads it: the reason is optional (cultpodcasts/Api#618). */
export const stagedSubmissionDiscardRequestSchema = z.object({
	reason: z.string().optional()
});

/** The same DTO as return reads it: the reason is required and non-blank. */
export const stagedSubmissionReasonRequestSchema = z.object({
	reason: z.string().min(1)
});

/** Api.Dtos.StagedSubmissionCommitUrlDto: the outcome of one stored URL other than the submitted one. */
export const stagedSubmissionCommitUrlSchema = z.object({
	url: z.string(),
	outcome: z.enum(["Attached", "Conflict", "NotMatched", "Failed"]),
	message: z.string().optional()
});

/**
 * Api.Dtos.StagedSubmissionCommitOutcomeDto: the command outcome of commit, approve and return. Never the staged document
 * (CQRS): the caller GETs the item. The same shape comes back on the non-202 refusals (403, 404, 409, 412, 422).
 */
export const stagedSubmissionCommitOutcomeSchema = z.object({
	outcome: z.string().describe(
		"RPP StagedCommitOutcomeKind: Committed, AlreadyCommitted, AlreadyExists, Cancelled, AwaitingSupervisorReview, Returned, NotFound, Conflict, InProgress, NotStaged, NotPermitted, DecisionRequired, InvalidDecision, ParentNotFound, ParentRemoved, Rejected, ReasonRequired, Disabled, NotAttempted."
	),
	kind: z.string().optional(),
	parentId: z.string().uuid().optional(),
	childId: z.string().uuid().optional(),
	claimantId: z.string().uuid().optional().describe(
		"On the 422 Rejected outcome for a claimed owner (RPP #1861): the id of the one podcast or parent that already holds the new parent's Spotify, Apple or YouTube owner, so the client can link to it. Absent otherwise, and when several hold the owner."
	),
	claimantKind: z.enum(["Podcast", "TvShow", "NewsOrganisation", "NewsShow"]).optional().describe("What claimantId is. Absent with no claimantId."),
	parentCreated: z.boolean(),
	message: z.string().optional(),
	urls: z.array(stagedSubmissionCommitUrlSchema).optional().describe(
		"One outcome per stored URL other than the submitted one. Absent for a single-URL item. A URL that is not attached never undoes the commit."
	)
});

/** Azure `{ Message }` body on 400, 409, 412 and 428 (and a 404/409 from discard). */
export const stagedSubmissionMessageSchema = z.object({
	Message: z.string().optional(),
	message: z.string().optional()
});

/** One row of POST /staged-submissions/commit-high-confidence. */
export const stagedSubmissionBulkItemSchema = z.object({
	stagedSubmissionId: z.string().uuid(),
	outcome: z.string().optional(),
	committed: z.boolean(),
	skipped: z.boolean(),
	reason: z.string().optional(),
	kind: z.string().optional(),
	parentId: z.string().uuid().optional(),
	childId: z.string().uuid().optional(),
	parentCreated: z.boolean().optional().describe("Whether this item's commit created the parent. Absent on a skipped row.")
});

export const stagedSubmissionBulkResponseSchema = z.array(stagedSubmissionBulkItemSchema);
