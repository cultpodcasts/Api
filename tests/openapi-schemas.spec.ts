import { registerOpenApiRoutes } from "../src/registerOpenApiRoutes";
import { describe, expect, it } from "vitest";
import {
	bookmarksListResponseSchema,
	discoveryAwaitingReviewSchema,
	discoverySubmissionSummarySchema,
	searchSuggestionsResponseSchema,
	discoveryCurationResponseSchema,
	discoverySubmissionHeldResponseSchema,
	discoverySubmissionListResponseSchema,
	discoverySubmissionDetailResponseSchema,
	discoverySubmissionReviewRequestSchema,
	discoverySubmissionApplyRequestSchema,
	discoverySubmissionCommandResponseSchema,
	discoverySubmissionRetryRequestSchema,
	discoverySubmissionSetStateRequestSchema,
	discoveryErrorResponseSchema,
	discoverySubmissionReleaseRequestSchema,
	discoveryReportReleaseRequestSchema,
	discoveryReportReleaseResponseSchema,
	discoverySubmitConflictSchema,
	discoverySubmitBadRequestSchema,
	discoveryInfoResponseSchema,
	discoveryScheduleResponseSchema,
	discoverySubmitRequestSchema,
	discoverySubjectSuggestionInputSchema,
	discoverySubmitResponseSchema,
	episodeChangeRequestSchema,
	episodeDeleteBlockedSchema,
	episodeDtoSchema,
	episodePublishResponseSchema,
	approvalDecisionSchema,
	episodeListResponseSchema,
	episodePublishRequestSchema,
	episodeUpdateResponseSchema,
	errorSchema,
	flairsResponseSchema,
	heroCurationResponseSchema,
	heroCurationUpdateRequestSchema,
	homepageResponseSchema,
	languagesResponseSchema,
	ogImageQuerySchema,
	pageDetailsResponseSchema,
	podcastChangeRequestSchema,
	podcastDtoSchema,
	podcastKindTransferRequestSchema,
	podcastKindTransferEnqueueResponseSchema,
	podcastKindTransferJobStatusResponseSchema,
	podcastKindTransferResponseSchema,
	podcastRenameRequestSchema,
	preProcessedHomepageResponseSchema,
	publicEpisodeDtoSchema,
	searchRequestSchema,
	searchResponseSchema,
	subjectChangeRequestSchema,
	subjectsNameListResponseSchema,
	submitUrlBadRequestSchema,
	submitUrlLookupResponseSchema,
	submitUrlRequestSchema,
	submitUrlResponseSchema,
	catalogueIdentityLookupRequestSchema,
	catalogueIdentityLookupResponseSchema,
	filmChangeRequestSchema,
	filmDtoSchema,
	episodeFilmMoveRequestSchema,
	podcastEpisodeFilmMoveRequestSchema,
	episodeFilmMoveResponseSchema,
	episodeTrailerAttachRequestSchema,
	episodeYouTubeAlternateAttachRequestSchema,
	episodeYouTubeAlternateAttachResponseSchema,
	episodeTrailerAttachResponseSchema,
	episodeTvShowMoveRequestSchema,
	episodeTvShowMoveResponseSchema,
	episodePodcastMoveRequestSchema,
	episodePodcastMoveResponseSchema,
	episodeNewsMoveRequestSchema,
	podcastNewsMoveRequestSchema,
	episodeNewsMoveResponseSchema,
	episodeTvShowTrailerAttachResponseSchema,
	filmCreateResponseSchema,
	tvShowChangeRequestSchema,
	tvShowDtoSchema,
	tvShowEpisodeChangeRequestSchema,
	tvShowEpisodeDtoSchema,
	newsOrganisationChangeRequestSchema,
	newsOrganisationPatchBadRequestSchema,
	newsOrganisationPatchUnavailableSchema,
	newsOrganisationDtoSchema,
	newsReportChangeRequestSchema,
	newsReportDtoSchema,
	staleAdditionalYouTubeConflictSchema,
	notFoundIdSchema,
	personDtoSchema,
	searchIndexerStateSchema
} from "../src/openapiSchemas";
import * as generated from "@cultpodcasts/contracts/zod";


/**
 * Full Azure `Api.Dtos.EpisodeDto` JSON: the Functions serializer writes every key that is not
 * `WhenWritingNull`, with null for unset values (@cultpodcasts/contracts, RedditPodcastPoster#1502).
 */
const wireEpisodeDto = (overrides: Record<string, unknown> = {}) => ({
	id: "550e8400-e29b-41d4-a716-446655440000",
	podcastId: "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
	title: "Ep",
	description: "Desc",
	podcastName: "Show",
	release: "2026-07-01T12:00:00Z",
	displayTitle: "Ep",
	duration: "01:30:00",
	explicit: false,
	posted: false,
	displayDescription: "Desc",
	tweeted: false,
	bluesky: null,
	ignored: false,
	removed: false,
	lang: null,
	spotifyId: "",
	appleId: null,
	youTubeId: "",
	ids: null,
	urls: { spotify: null, apple: null, youtube: null, internetArchive: null, bbc: null },
	subjects: [],
	removedSubjects: [],
	matches: [],
	searchTerms: null,
	hashTag: null,
	images: null,
	services: null,
	guests: null,
	youTubePodcast: false,
	spotifyPodcast: false,
	applePodcast: false,
	releaseAuthority: null,
	primaryPostService: null,
	image: null,
	guestPeople: null,
	guestSuggestions: null,
	...overrides
});

/**
 * Full Azure `Api.Dtos.PublicEpisodeDto` JSON (`GET /public/episode/:id`): every non-optional key present, unset values
 * null; the optional keys (kind fields, alternativeTitles, imageRemoved) are omitted when null.
 */
const wirePublicEpisodeDto = (overrides: Record<string, unknown> = {}) => ({
	id: "550e8400-e29b-41d4-a716-446655440000",
	podcastName: "Show",
	title: "Ep",
	description: "Desc",
	release: "2026-07-01T12:00:00Z",
	duration: "01:00:00",
	explicit: false,
	subjects: [],
	ids: null,
	services: null,
	image: null,
	...overrides
});

/** Full `Api.Dtos.PersonDto` JSON (every key present; unset values null). */
const wirePerson = (overrides: Record<string, unknown> = {}) => ({
	id: null,
	name: null,
	sortName: null,
	isOrganization: null,
	aliases: null,
	twitterHandle: null,
	blueskyHandle: null,
	...overrides
});

describe("openapi Zod schemas", () => {
	it("accepts catalogue identity lookup request and matched/ambiguous responses", () => {
		const req = catalogueIdentityLookupRequestSchema.parse({
			kind: "TvShowEpisode",
			title: "Synthetic Episode",
			showName: "Synthetic Show",
			showTmdbId: 11,
			showTvdbId: 22,
			showImdbId: "tt0000001"
		});
		expect(req.kind).toBe("TvShowEpisode");
		expect(catalogueIdentityLookupResponseSchema.parse({
			status: "Matched",
			ids: { imdbId: "tt0000002", tmdbId: null, tvdbId: 99 },
			parentIds: { imdbId: "tt0000001", tmdbId: 11, tvdbId: 22 }
		}).status).toBe("Matched");
		expect(catalogueIdentityLookupResponseSchema.parse({
			status: "Ambiguous",
			identityDecision: {
				target: "Film",
				query: "Synthetic",
				candidates: [{
					key: "tmdb:1",
					title: "Synthetic",
					kind: "Film",
					source: "tmdb",
					tmdbId: 1,
					pageUrl: "https://www.themoviedb.org/movie/1",
					thumbnailUrl: "https://image.tmdb.org/t/p/w185/p.jpg",
					description: "Overview text"
				}]
			}
		}).identityDecision?.candidates[0].thumbnailUrl).toContain("w185");
		expect(catalogueIdentityLookupResponseSchema.parse({
			status: "Ambiguous",
			identityDecision: {
				target: "Film",
				query: "Synthetic",
				candidates: [{
					key: "tmdb:2",
					title: "Synthetic Alt",
					kind: "Film",
					source: "tmdb",
					pageUrl: "https://www.themoviedb.org/movie/2?language=en-US&include_adult=false",
					thumbnailUrl: null,
					description: null
				}]
			}
		}).identityDecision?.candidates[0].pageUrl).toContain("language=en-US");
	});

	it("accepts discovery submit body matching Azure DiscoverySubmitRequest", () => {
		const parsed = discoverySubmitRequestSchema.parse({
			ids: ["550e8400-e29b-41d4-a716-446655440000"],
			resultIds: ["6ba7b810-9dad-11d1-80b4-00c04fd430c8"]
		});
		expect(parsed.ids).toHaveLength(1);
		expect(parsed.resultIds).toHaveLength(1);
	});

	it("accepts discovery submit, apply and retry language, kind and identity decision fields", () => {
		const itemId = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";
		const submit = discoverySubmitRequestSchema.parse({
			ids: ["550e8400-e29b-41d4-a716-446655440000"],
			resultIds: [itemId],
			languageDecisions: { [itemId]: "continue" },
			kindDecisions: { [itemId]: "select" },
			selectedKindKeys: { [itemId]: "catalogue:film:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
			identityDecisions: { [itemId]: "continue" }
		});
		expect(submit.kindDecisions?.[itemId]).toBe("select");
		expect(submit.selectedKindKeys?.[itemId]).toContain("catalogue:film:");
		const apply = discoverySubmissionApplyRequestSchema.parse({
			etag: "etag",
			acceptedResultIds: [itemId],
			kindDecisions: { [itemId]: "continue" }
		});
		expect(apply.kindDecisions?.[itemId]).toBe("continue");
		const retry = discoverySubmissionRetryRequestSchema.parse({
			etag: "etag",
			abandonResultIds: [],
			kindDecisions: { [itemId]: "select" },
			selectedKindKeys: { [itemId]: "tmdb:123" }
		});
		expect(retry.selectedKindKeys?.[itemId]).toBe("tmdb:123");
	});

	it("accepts a suggest-only kind hold on the discovery submit response", () => {
		const parsed = discoverySubmitResponseSchema.parse({
			message: "Kind decision required",
			errorsOccurred: false,
			results: [],
			kindDecisionsRequired: [{
				discoveryItemId: "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
				target: "film",
				query: "Father's House",
				candidates: [{
					key: "tmdb:1",
					title: "Father's House",
					kind: "Film",
					source: "tmdb",
					year: 2020
				}]
			}]
		});
		expect(parsed.kindDecisionsRequired).toHaveLength(1);
		expect(parsed.kindDecisionsRequired?.[0].candidates[0].key).toBe("tmdb:1");
	});

	it("pins a kind hold on submit, apply and retry outcomes", () => {
		const itemId = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";
		const submissionId = "550e8400-e29b-41d4-a716-446655440000";
		const reportId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
		const organisationId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
		const hold = {
			message: "Kind decision required",
			errorsOccurred: false,
			results: [],
			kindDecisionsRequired: [{
				discoveryItemId: itemId,
				target: "news report",
				query: "An existing report",
				candidates: [{
					key: `catalogue:newsreport:${organisationId}:${reportId}`,
					title: "An existing report",
					kind: "News report",
					source: "catalogue"
				}]
			}]
		};
		expect(discoverySubmitResponseSchema.parse(hold).kindDecisionsRequired?.[0].candidates[0].key)
			.toBe(`catalogue:newsreport:${organisationId}:${reportId}`);
		const apply = discoverySubmissionCommandResponseSchema.parse({
			submissionId,
			status: "Pending",
			etag: "etag",
			message: "A kind decision is required before anything is created.",
			outcome: hold
		});
		expect(apply.outcome?.kindDecisionsRequired).toHaveLength(1);
		const retry = discoverySubmissionCommandResponseSchema.parse({
			submissionId,
			status: "ApplyFailed",
			etag: "etag",
			message: "A kind decision is required before anything is created.",
			outcome: hold
		});
		expect(retry.outcome?.kindDecisionsRequired?.[0].discoveryItemId).toBe(itemId);
		expect(discoverySubmitRequestSchema.parse({
			ids: [submissionId],
			resultIds: [itemId],
			kindDecisions: { [itemId]: "cancel" }
		}).kindDecisions?.[itemId]).toBe("cancel");
	});

	it("accepts search and submit-url request shapes", () => {
		expect(searchRequestSchema.parse({ search: "cult", orderby: "release desc" }).search).toBe("cult");
		expect(submitUrlRequestSchema.parse({ url: "https://example.com/ep" }).url).toContain("example.com");
		expect(
			submitUrlRequestSchema.parse({
				url: "https://example.com/ep",
				podcastName: "Shared Show Name"
			}).podcastName
		).toBe("Shared Show Name");
		expect(
			submitUrlRequestSchema.parse({
				url: "https://example.com/ep",
				podcastId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
			}).podcastId
		).toBe("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
		expect(() => submitUrlRequestSchema.parse({})).toThrow();
		expect(() => submitUrlRequestSchema.parse({ podcastName: "Shared Show Name" })).toThrow();
		expect(() =>
			submitUrlRequestSchema.parse({ podcastId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" })
		).toThrow();
		expect(podcastRenameRequestSchema.parse({ newPodcastName: "New Name" }).newPodcastName).toBe("New Name");
	});

	it("documents the RPP content-type fields on GET /submit/lookup (rejected BBC News page, parent match)", () => {
		const rejected = {
			known: false,
			kind: "unrecognised",
			contentKind: "NewsReport",
			rejected: true,
			message: "Synthetic rejection message"
		};
		expect(submitUrlLookupResponseSchema.parse(rejected)).toEqual(rejected);
		const parentMatch = {
			known: true,
			podcastId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
			podcastName: "Synthetic Desk",
			contentKind: "NewsReport",
			parentName: "Synthetic Desk"
		};
		expect(submitUrlLookupResponseSchema.parse(parentMatch)).toEqual(parentMatch);
		expect(() =>
			submitUrlLookupResponseSchema.parse({ known: false, kind: "unrecognised", notAField: true })
		).toThrow();
		expect(() =>
			submitUrlLookupResponseSchema.parse({ known: false, kind: "unrecognised", rejected: "yes" })
		).toThrow();
	});

	it("documents the POST /submit 400 content-type rejection body alongside the validation error body", () => {
		const rejection = { contentKind: "NewsReport", rejected: true, message: "Synthetic rejection message" };
		expect(submitUrlBadRequestSchema.parse(rejection)).toEqual(rejection);
		expect(submitUrlBadRequestSchema.parse({ message: "Url is required" })).toEqual({ message: "Url is required" });
		expect(() => submitUrlBadRequestSchema.parse({ rejected: "yes" })).toThrow();
	});

	it("rejects discovery submit without uuid arrays", () => {
		expect(() => discoverySubmitRequestSchema.parse({ ids: ["not-a-uuid"], resultIds: [] })).toThrow();
	});

	it("accepts discovery curation GET response matching DiscoveryResponse DTO", () => {
		const parsed = discoveryCurationResponseSchema.parse({
			ids: ["550e8400-e29b-41d4-a716-446655440000"],
			hiddenCount: 2,
			results: [{
				id: "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
				episodeName: "Episode title",
				showName: "Show name",
				released: "2026-07-01T12:00:00Z",
				duration: "01:30:00",
				urls: { spotify: "https://open.spotify.com/episode/abc" },
				subjects: ["comedy"],
				subjectMatches: [{ subject: "comedy", term: "standup", source: "Description" }],
				discoverService: ["Spotify", "YouTube"],
				enrichedTimeFromApple: false,
				enrichedUrlFromSpotify: true,
				autoHidden: false,
				acceptProbability: 0.85,
				matchingPodcasts: [{ name: "Pod", visible: true, visibleEpisodes: 3 }]
			}]
		});
		expect(parsed.results).toHaveLength(1);
		expect(parsed.hiddenCount).toBe(2);
		expect(parsed.results[0].subjectMatches?.[0].term).toBe("standup");
	});

	it("accepts discovery subjectMatches null (historic) and [] (no matches), requires source", () => {
		const base = {
			id: "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
			released: "2026-07-01T12:00:00Z",
			urls: {},
			subjects: [],
			discoverService: ["Spotify"],
			enrichedTimeFromApple: false,
			enrichedUrlFromSpotify: false,
			autoHidden: false
		};
		const parse = (subjectMatches: unknown) =>
			discoveryCurationResponseSchema.parse({ ids: [], hiddenCount: 0, results: [{ ...base, subjectMatches }] });
		expect(parse(null).results[0].subjectMatches).toBeNull();
		expect(parse([]).results[0].subjectMatches).toEqual([]);
		for (const source of ["Title", "Description", "PodcastDefault"]) {
			expect(parse([{ subject: "cult", term: "cult", source }]).results[0].subjectMatches?.[0].source).toBe(source);
		}
		// Api.Dtos.SubjectMatchDto.Source is a C# string (the enum name), so the generated contract is a plain string.
		expect(() => parse([{ subject: "cult", term: "cult" }])).toThrow();
	});

	it("accepts discovery curation awaitingReview (DiscoveryAwaitingReviewDto)", () => {
		const parsed = discoveryCurationResponseSchema.parse({
			ids: [],
			hiddenCount: 0,
			results: [],
			awaitingReview: [{ id: "6ba7b810-9dad-11d1-80b4-00c04fd430c8", discoveryBegan: "2026-10-10T09:00:00Z", resultCount: 12 }]
		});
		expect(parsed.awaitingReview?.[0].resultCount).toBe(12);
		expect(() => discoveryCurationResponseSchema.parse({
			ids: [], hiddenCount: 0, results: [], awaitingReview: [{ id: "x", discoveryBegan: "2026-10-10T09:00:00Z", resultCount: 1 }]
		})).toThrow();
	});

	it("accepts discovery submit held 202 and 409 conflict bodies", () => {
		expect(discoverySubmissionHeldResponseSchema.parse({ submissionId: "550e8400-e29b-41d4-a716-446655440000", status: "Pending" }).status).toBe("Pending");
		expect(() => discoverySubmissionHeldResponseSchema.parse({ submissionId: "550e8400-e29b-41d4-a716-446655440000", status: "Applied" })).toThrow();
		expect(discoverySubmitConflictSchema.parse({ message: "busy", documentIds: ["6ba7b810-9dad-11d1-80b4-00c04fd430c8"] }).documentIds).toHaveLength(1);
		expect(discoverySubmitConflictSchema.parse({ message: "One or more reports are awaiting supervisor review." }).documentIds).toBeUndefined();
		expect(discoverySubmitBadRequestSchema.parse({ message: "bad ids", resultIds: ["6ba7b810-9dad-11d1-80b4-00c04fd430c8"] }).resultIds).toHaveLength(1);
	});

	it("accepts supervised discovery submission DTOs (RPP #1023)", () => {
		const id = "550e8400-e29b-41d4-a716-446655440000";
		const list = discoverySubmissionListResponseSchema.parse({
			view: "supervisor", pendingCount: 1,
			submissions: [{
				id, status: "Pending", submitterSubject: "auth0|a", submittedAt: "2026-10-11T09:00:00Z",
				discoveryResultsDocumentIds: [id], submitterAcceptedCount: 3, supervisorSubject: null,
				appliedAt: null, reportComment: null, itemCommentCount: 0, applyError: null
			}]
		});
		expect(list.submissions[0].status).toBe("Pending");
		expect(() => discoverySubmissionListResponseSchema.parse({ view: "other", pendingCount: 0, submissions: [] })).toThrow();

		const detail = discoverySubmissionDetailResponseSchema.parse({
			id, status: "Pending", etag: "\"abc\"", canReview: true, submitterSubject: "auth0|a",
			submittedAt: "2026-10-11T09:00:00Z", submitterAcceptedResultIds: [id],
			supervisorAcceptedResultIds: null, addedBySupervisorResultIds: null, removedBySupervisorResultIds: null,
			reportComment: null, itemComments: [{ resultId: id, comment: "why?" }],
			supervisorSubject: null, appliedAt: null, applyError: null, erroredResultIds: null,
			reports: [{
				id, discoveryBegan: "2026-10-10T09:00:00Z", state: "PendingSupervisor",
				results: [{
					id, released: "2026-07-01T12:00:00Z", urls: {}, subjects: [], discoverService: ["Spotify"],
					enrichedTimeFromApple: false, enrichedUrlFromSpotify: false, autoHidden: true
				}]
			}],
			history: [{ at: "2026-10-11T09:00:00Z", actorSubject: "auth0|a", action: "Submitted" }]
		});
		expect(detail.etag).toBe("\"abc\"");

		expect(discoverySubmissionReviewRequestSchema.parse({ etag: "e", reportComment: "", itemComments: [], acceptedResultIds: [id] }).etag).toBe("e");
		expect(() => discoverySubmissionReviewRequestSchema.parse({ reportComment: "x" })).toThrow();
		expect(discoverySubmissionApplyRequestSchema.parse({ etag: "e" }).acceptedResultIds).toBeUndefined();

		const applied = discoverySubmissionCommandResponseSchema.parse({
			submissionId: id, status: "Applied", etag: "e2", addedBySupervisorResultIds: [], removedBySupervisorResultIds: [],
			message: null, outcome: { message: "ok", errorsOccurred: false, results: [], searchIndexerState: "Executed" }
		});
		expect(applied.status).toBe("Applied");
	});

	it("accepts supervised discovery retry/release DTOs and item outcomes (RPP #1023 f9e1be1)", () => {
		const id = "550e8400-e29b-41d4-a716-446655440000";
		const itemOutcome = {
			resultId: id, state: "Failed", episodeId: null, podcastId: null, message: "Error",
			error: "HttpRequestException: 503", attempts: 2, lastAttemptAt: "2026-10-11T09:00:00Z"
		};
		const partial = discoverySubmissionCommandResponseSchema.parse({
			submissionId: id, status: "PartiallyApplied", etag: "e", ids: [id],
			outcome: { message: "ok", errorsOccurred: true, searchIndexerState: "Executed",
				results: [{ discoveryItemId: id, message: "Error", error: "HttpRequestException: 503" }] },
			itemOutcomes: [itemOutcome]
		});
		expect(partial.itemOutcomes?.[0].attempts).toBe(2);
		expect(partial.outcome?.results[0].error).toContain("503");
		expect(() => discoverySubmissionCommandResponseSchema.parse({ submissionId: id, status: "Rejected" })).toThrow();

		const summary = discoverySubmissionListResponseSchema.parse({
			view: "supervisor", pendingCount: 1,
			submissions: [{
				id, status: "Released", submitterSubject: "auth0|a", submittedAt: "2026-10-11T09:00:00Z",
				discoveryResultsDocumentIds: [id], submitterAcceptedCount: 1, itemCommentCount: 0,
				failedCount: null, succeededCount: null, abandonedCount: null,
				releasedAt: "2026-10-11T10:00:00Z", releaseReason: "stale"
			}]
		});
		expect(summary.submissions[0].releaseReason).toBe("stale");

		const detail = discoverySubmissionDetailResponseSchema.parse({
			id, status: "PartiallyApplied", etag: "e", canReview: true, submitterSubject: "auth0|a",
			submittedAt: "2026-10-11T09:00:00Z", submitterAcceptedResultIds: [id], itemComments: [],
			itemOutcomes: [itemOutcome, { ...itemOutcome, state: "Succeeded", error: null, episodeId: id, podcastId: id }],
			releasedAt: null, releaseReason: null, reports: [],
			history: ["RetryStarted", "ItemsAbandoned", "ReleaseStarted", "Released", "PartiallyApplied"].map((action) => ({ at: "2026-10-11T09:00:00Z", action }))
		});
		expect(detail.itemOutcomes).toHaveLength(2);

		expect(discoverySubmissionRetryRequestSchema.parse({ etag: "e", abandonResultIds: [id] }).abandonResultIds).toEqual([id]);
		expect(() => discoverySubmissionRetryRequestSchema.parse({ abandonResultIds: [] })).toThrow();
		expect(discoverySubmissionReleaseRequestSchema.parse({ etag: "e" }).reason).toBeUndefined();
		expect(discoveryReportReleaseRequestSchema.parse({}).reason).toBeUndefined();
		expect(discoveryReportReleaseResponseSchema.parse({ documentId: id, status: "Conflict", message: "held", submissionIds: [id] }).submissionIds).toHaveLength(1);
	});

	it("accepts Applying with inProgress fields, StateChanged history, set-state request and error DTOs (RPP #1023 5ea3cec)", () => {
		const id = "550e8400-e29b-41d4-a716-446655440000";
		const list = discoverySubmissionListResponseSchema.parse({
			view: "supervisor", pendingCount: 0,
			submissions: [{
				id, status: "Applying", submitterSubject: "auth0|a", submittedAt: "2026-10-11T09:00:00Z",
				discoveryResultsDocumentIds: [id], submitterAcceptedCount: 1, itemCommentCount: 0,
				inProgressOperation: "Retry", inProgressSince: "2026-10-11T09:05:00Z"
			}]
		});
		expect(list.submissions[0].inProgressOperation).toBe("Retry");
		const detail = discoverySubmissionDetailResponseSchema.parse({
			id, status: "Applying", etag: "e", canReview: false, submitterSubject: "auth0|a",
			submittedAt: "2026-10-11T09:00:00Z", submitterAcceptedResultIds: [], itemComments: [], reports: [],
			inProgressOperation: "Release", inProgressSince: "2026-10-11T09:05:00Z",
			history: [
				{ at: "2026-10-11T09:00:00Z", action: "Submitted", fromStatus: null, toStatus: null, reason: null },
				{ at: "2026-10-11T10:00:00Z", actorSubject: "auth0|admin", action: "StateChanged", fromStatus: "Applying", toStatus: "Pending", reason: "crashed" }
			]
		});
		expect(detail.inProgressOperation).toBe("Release");
		expect(() => discoverySubmissionDetailResponseSchema.parse({ ...detail, inProgressOperation: "Review" })).toThrow();
		expect(detail.history[1].toStatus).toBe("Pending");
		expect(() => discoverySubmissionDetailResponseSchema.parse({ ...detail, history: [{ at: "2026-10-11T10:00:00Z", action: "Recovered" }] })).toThrow();
		for (const status of ["Pending", "Applied", "ApplyFailed", "PartiallyApplied", "Released"]) {
			expect(discoverySubmissionSetStateRequestSchema.parse({ status, etag: "e" }).status).toBe(status);
		}
		expect(() => discoverySubmissionSetStateRequestSchema.parse({ status: "Applying", etag: "e" })).toThrow();
		expect(() => discoverySubmissionSetStateRequestSchema.parse({ status: "None", etag: "e" })).toThrow();
		expect(() => discoverySubmissionSetStateRequestSchema.parse({ status: "Pending" })).toThrow();
		expect(() => discoverySubmissionSetStateRequestSchema.parse({ status: "Pending", etag: "e", reason: "x".repeat(4001) })).toThrow();
		expect(discoveryErrorResponseSchema.parse({ message: "Missing subject." }).message).toBe("Missing subject.");
	});

	it("accepts discovery schedule response", () => {
		const parsed = discoveryScheduleResponseSchema.parse({
			runTimes: ["09:00"],
			timeZoneId: "Europe/London",
			enabled: true,
			isDefault: false,
			nextRuns: [{
				slotId: "2026-10-08 22:30 UK",
				slotStartUtc: "2026-10-08T21:30:00Z",
				slotStartUk: "2026-10-08T22:30:00+01:00"
			}, {
				slotId: "2026-12-08 22:30 UK",
				slotStartUtc: "2026-12-08T22:30:00Z",
				slotStartUk: "2026-12-08T22:30:00+00:00"
			}]
		});
		expect(parsed.nextRuns).toHaveLength(2);
		expect(parsed.nextRuns[1].slotStartUk).toBe("2026-12-08T22:30:00+00:00");
		expect(parsed.nextRuns[0].slotId).toBe("2026-10-08 22:30 UK");
		expect(parsed.nextRuns[0].slotStartUk).toBe("2026-10-08T22:30:00+01:00");
		expect(() => discoveryScheduleResponseSchema.parse({
			runTimes: ["09:00"],
			timeZoneId: "Europe/London",
			enabled: true,
			isDefault: false,
			nextRuns: [{
				slotId: "2026-10-08 22:30 UK",
				slotStartUtc: "string",
				slotStartUk: "2026-10-08T22:30:00+01:00"
			}]
		})).toThrow();
	});

	it("requires slotStartUtc in UTC with Z and lets only slotStartUk keep a local offset", () => {
		const schedule = (slotStartUtc: string, slotStartUk: string) => ({
			runTimes: ["22:30"],
			timeZoneId: "Europe/London",
			enabled: true,
			isDefault: false,
			nextRuns: [{ slotId: "2026-10-08 22:30 UK", slotStartUtc, slotStartUk }]
		});
		expect(() => discoveryScheduleResponseSchema.parse(schedule("2026-10-08T21:30:00+00:00", "2026-10-08T22:30:00+01:00"))).toThrow();
		expect(() => discoveryScheduleResponseSchema.parse(schedule("2026-10-08T22:30:00+01:00", "2026-10-08T22:30:00+01:00"))).toThrow();
		expect(() => discoveryScheduleResponseSchema.parse(schedule("2026-10-08T21:30:00", "2026-10-08T22:30:00+01:00"))).toThrow();
		expect(() => discoveryScheduleResponseSchema.parse(schedule("2026-10-08T21:30:00Z", "2026-10-08T22:30:00"))).toThrow();
		expect(discoveryScheduleResponseSchema.parse(schedule("2026-10-08T21:30:00.1234567Z", "2026-10-08T22:30:00.1234567+01:00")).nextRuns[0].slotStartUtc)
			.toBe("2026-10-08T21:30:00.1234567Z");
	});

	it("rejects Z for slotStartUk, because RPP writes the UK offset (+00:00 in GMT, +01:00 in BST) and never Z", () => {
		const schedule = (slotStartUk: string) => ({
			runTimes: ["09:00"],
			timeZoneId: "Europe/London",
			enabled: true,
			isDefault: false,
			nextRuns: [{ slotId: "slot-z", slotStartUtc: "2026-07-23T08:00:00Z", slotStartUk }]
		});
		expect(discoveryScheduleResponseSchema.safeParse(schedule("2026-07-23T09:00:00.000Z")).success).toBe(false);
		expect(discoveryScheduleResponseSchema.safeParse(schedule("2026-07-23T09:00:00z")).success).toBe(false);
		expect(discoveryScheduleResponseSchema.safeParse(schedule("2026-07-23T09:00:00.000+01:00")).success).toBe(true);
		expect(discoveryScheduleResponseSchema.safeParse(schedule("2026-12-01T08:00:00+00:00")).success).toBe(true);
	});

	describe.each([
		["episodeDtoSchema.release", episodeDtoSchema.shape.release],
		["discoverySubmissionSummarySchema.submittedAt", discoverySubmissionSummarySchema.shape.submittedAt],
		["discoverySubmissionSummarySchema.appliedAt", discoverySubmissionSummarySchema.shape.appliedAt],
		["discoveryAwaitingReviewSchema.discoveryBegan", discoveryAwaitingReviewSchema.shape.discoveryBegan],
		["searchSuggestionsResponseSchema.generatedAtUtc", searchSuggestionsResponseSchema.shape.generatedAtUtc]
	])("proxied RPP date-time %s", (_name, field) => {
		it("accepts a UTC instant ending in Z", () => {
			expect(field.safeParse("2026-10-08T21:30:00Z").success).toBe(true);
			expect(field.safeParse("2026-10-08T21:30:00.1234567Z").success).toBe(true);
		});

		it.each(["2026-10-08T21:30:00+00:00", "2026-10-08T22:30:00+01:00", "2026-10-08T21:30:00"])("rejects %s", (value) => {
			expect(field.safeParse(value).success).toBe(false);
		});
	});

	it("accepts only UTC Z instants for other API date-times", () => {
		expect(heroCurationResponseSchema.parse({ episodeIds: [], railSubjects: [], updatedAt: "2026-10-08T21:30:00.123Z" }).updatedAt)
			.toBe("2026-10-08T21:30:00.123Z");
		expect(() => heroCurationResponseSchema.parse({ episodeIds: [], railSubjects: [], updatedAt: "2026-10-08T22:30:00+01:00" })).toThrow();
		expect(() => heroCurationResponseSchema.parse({ episodeIds: [], railSubjects: [], updatedAt: "2026-10-08T21:30:00+00:00" })).toThrow();
		expect(() => heroCurationResponseSchema.parse({ episodeIds: [], railSubjects: [], updatedAt: "2026-10-08T21:30:00" })).toThrow();
		expect(heroCurationUpdateRequestSchema.safeParse({ railSubjects: [], expectedUpdatedAt: "2026-10-08T21:30:00Z" }).success).toBe(true);
		expect(heroCurationUpdateRequestSchema.safeParse({ railSubjects: [], expectedUpdatedAt: "2026-10-08T21:30:00+00:00" }).success).toBe(false);
	});

	it("accepts hero curation update request and response", () => {
		const request = heroCurationUpdateRequestSchema.parse({
			episodeIds: [
				"550e8400-e29b-41d4-a716-446655440000",
				"6ba7b810-9dad-11d1-80b4-00c04fd430c8"
			]
		});
		expect(request.episodeIds).toHaveLength(2);
		expect(heroCurationUpdateRequestSchema.parse({ episodeIds: [] }).episodeIds).toEqual([]);
		expect(() => heroCurationUpdateRequestSchema.parse({ episodeIds: ["not-a-uuid"] })).toThrow();
		expect(heroCurationResponseSchema.parse({
			episodeIds: ["550e8400-e29b-41d4-a716-446655440000"],
			railSubjects: ["Scientology"],
			updatedAt: "2026-07-25T12:00:00.000Z"
		}).updatedAt).toContain("2026");
		expect(heroCurationResponseSchema.parse({
			episodeIds: [],
			railSubjects: [],
			updatedAt: null
		}).updatedAt).toBeNull();
	});

	it("accepts rails-only and hero-only hero curation updates", () => {
		const railsOnly = heroCurationUpdateRequestSchema.parse({
			railSubjects: ["Scientology", "FLDS Church"]
		});
		expect(railsOnly.railSubjects).toHaveLength(2);
		expect(railsOnly.episodeIds).toBeUndefined();
		expect(heroCurationUpdateRequestSchema.parse({
			episodeIds: ["550e8400-e29b-41d4-a716-446655440000"]
		}).railSubjects).toBeUndefined();
		expect(() => heroCurationUpdateRequestSchema.parse({ railSubjects: [""] })).toThrow();
	});

	it("accepts flairs map keyed by flair template uuid", () => {
		const parsed = flairsResponseSchema.parse({
			"550e8400-e29b-41d4-a716-446655440000": {
				text: "Discussion",
				textEditable: false,
				textColour: "#ffffff",
				backgroundColour: "#0079d3"
			}
		});
		expect(Object.keys(parsed)).toHaveLength(1);
	});

	it("accepts languages code-to-name map", () => {
		const parsed = languagesResponseSchema.parse({ en: "English", fr: "French" });
		expect(parsed.en).toBe("English");
	});

	it("accepts bookmarks list as episode uuid array", () => {
		const parsed = bookmarksListResponseSchema.parse([
			"550e8400-e29b-41d4-a716-446655440000",
			"6ba7b810-9dad-11d1-80b4-00c04fd430c8"
		]);
		expect(parsed).toHaveLength(2);
	});

	it("accepts error response with error or message", () => {
		expect(errorSchema.parse({ error: "Unauthorised" }).error).toBe("Unauthorised");
		expect(errorSchema.parse({ message: "Could not retrieve bookmarks" }).message).toContain("bookmarks");
	});

	it("accepts EpisodeDto shaped like Azure curate episode JSON", () => {
		const parsed = episodeDtoSchema.parse(wireEpisodeDto({
			urls: { spotify: "https://open.spotify.com/episode/x", apple: null, youtube: null, internetArchive: null, bbc: null },
			subjects: ["cult"],
			hashTag: "#ScenarioTag",
			matches: [{ subject: "cult", term: "cult", source: "Title" }],
			guestSuggestions: [{
				person: wirePerson({ id: "550e8400-e29b-41d4-a716-446655440001", name: "Guest" }),
				matchResults: [{ term: "Guest", matches: 2 }]
			}]
		}));
		expect(parsed.duration).toBe("01:30:00");
		expect(parsed.hashTag).toBe("#ScenarioTag");
		expect(parsed.matches?.[0].term).toBe("cult");
		expect(parsed.guestSuggestions?.[0].matchResults[0].term).toBe("Guest");
	});

	it("accepts outgoing episodes as EpisodeDto array", () => {
		const list = episodeListResponseSchema.parse([wireEpisodeDto({ duration: "00:45:00" })]);
		expect(list).toHaveLength(1);
		// The hand-written copy accepted a partial body; the generated contract requires every key the serializer writes.
		const { displayTitle: _omitted, ...partial } = wireEpisodeDto();
		expect(episodeListResponseSchema.safeParse([partial]).success).toBe(false);
	});

	it("accepts EpisodeUpdateResponse 202 body", () => {
		const parsed = episodeUpdateResponseSchema.parse({
			tweetDeleted: true,
			blueskyPostDeleted: false,
			searchIndexerState: "Executed"
		});
		expect(parsed.searchIndexerState).toBe("Executed");
		// Azure writes every key (nullable, not WhenWritingNull); an empty body is not the wire format.
		expect(episodeUpdateResponseSchema.safeParse({}).success).toBe(false);
		expect(episodeUpdateResponseSchema.parse({ tweetDeleted: null, blueskyPostDeleted: null, searchIndexerState: null }).searchIndexerState).toBeNull();
	});

	it("re-exports generated @cultpodcasts/contracts schemas under their package names (RedditPodcastPoster#1516)", () => {
		expect(episodeUpdateResponseSchema).toBe(generated.episodeUpdateResponseSchema);
		expect(personDtoSchema).toBe(generated.personDtoSchema);
		expect(searchIndexerStateSchema).toBe(generated.searchIndexerStateSchema);
		// contracts 0.3.x generates additionalYouTube itself; the Worker only re-describes it, so the key set is the generated one.
		expect(Object.keys(episodeDtoSchema.shape)).toEqual(Object.keys(generated.episodeDtoSchema.shape));
	});

	it("accepts PublicEpisodeDto", () => {
		const parsed = publicEpisodeDtoSchema.parse(wirePublicEpisodeDto({
			ids: { spotify: null, apple: null, youtube: "xyz" },
			services: { youtube: { url: "https://www.youtube.com/watch?v=xyz" } },
			image: "https://i.ytimg.com/vi/xyz/hqdefault.jpg"
		}));
		expect(parsed.title).toBe("Ep");
		expect(parsed.imageRemoved).toBeUndefined();
	});

	it("uses the generated PublicEpisodeDto schema: imageRemoved accepted, curator-only keys and partial bodies rejected (RedditPodcastPoster#1502, #1500)", () => {
		expect(Object.keys(publicEpisodeDtoSchema.shape)).toEqual(Object.keys(generated.publicEpisodeDtoSchema.shape));
		const removed = publicEpisodeDtoSchema.parse(wirePublicEpisodeDto({ image: null, imageRemoved: true }));
		expect(removed.imageRemoved).toBe(true);
		expect(removed.image).toBeNull();
		expect(publicEpisodeDtoSchema.safeParse(wirePublicEpisodeDto({ urls: {} })).success).toBe(false);
		const { image: _image, ...missingImage } = wirePublicEpisodeDto();
		expect(publicEpisodeDtoSchema.safeParse(missingImage).success).toBe(false);
	});

	it("types contentKind as the generated ContentKindDto enum on both episode DTOs (RedditPodcastPoster#1508)", () => {
		expect(episodeDtoSchema.shape.contentKind.unwrap().unwrap()).toBe(generated.contentKindDtoSchema);
		expect(publicEpisodeDtoSchema.shape.contentKind.unwrap().unwrap()).toBe(generated.contentKindDtoSchema);
		for (const contentKind of ["Episode", "TvShowEpisode", "Film", "NewsReport"]) {
			expect(episodeDtoSchema.parse(wireEpisodeDto({ contentKind })).contentKind).toBe(contentKind);
			expect(publicEpisodeDtoSchema.parse(wirePublicEpisodeDto({ contentKind })).contentKind).toBe(contentKind);
		}
		expect(episodeDtoSchema.safeParse(wireEpisodeDto({ contentKind: "Movie" })).success).toBe(false);
		expect(publicEpisodeDtoSchema.safeParse(wirePublicEpisodeDto({ contentKind: "Movie" })).success).toBe(false);
		expect(publicEpisodeDtoSchema.parse(wirePublicEpisodeDto({ contentKind: null })).contentKind).toBeNull();
	});

	it("accepts EpisodeDto for a news report resolved by id, with additive kind fields", () => {
		const parsed = episodeDtoSchema.parse(wireEpisodeDto({
			podcastName: "Synthetic Outlet",
			title: "Report",
			release: "2026-07-01T00:00:00Z",
			duration: "00:04:00",
			contentKind: "NewsReport",
			parentId: "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
			parentName: "Synthetic Outlet",
			slug: "Synthetic Outlet",
			path: "/news/Synthetic%20Outlet/bgCEDlWb4tRBpxZEZlVEAAA"
		}));
		expect(parsed.contentKind).toBe("NewsReport");
		expect(parsed.path).toContain("/news/");
	});

	it("accepts PublicEpisodeDto for a film without parent fields", () => {
		const parsed = publicEpisodeDtoSchema.parse(wirePublicEpisodeDto({
			podcastName: "Synthetic Film",
			title: "Synthetic Film",
			release: "2026-01-01T00:00:00Z",
			duration: "01:40:00",
			contentKind: "Film",
			slug: "Synthetic Film",
			path: "/film/Synthetic%20Film/ZgCEDlWb4tRBpxZEZlVEAAA"
		}));
		expect(parsed.contentKind).toBe("Film");
		expect(parsed.parentId).toBeUndefined();
	});

	it("accepts alternativeTitles on film, public-episode and episode GET DTOs, including a cleared empty list (RedditPodcastPoster#1431)", () => {
		const titles = ["Father's House", "La casa del padre"];
		const film = filmDtoSchema.parse({
			id: "550e8400-e29b-41d4-a716-446655440000",
			name: "Faderhuset",
			description: "",
			image: "https://image.tmdb.org/t/p/w1280/example.jpg",
			alternativeTitles: titles
		});
		expect(film.image).toBe("https://image.tmdb.org/t/p/w1280/example.jpg");
		expect(film.alternativeTitles).toEqual(titles);
		expect(filmDtoSchema.parse({ id: film.id, name: film.name, description: "", alternativeTitles: [] }).alternativeTitles).toEqual([]);

		const publicFilm = publicEpisodeDtoSchema.parse(wirePublicEpisodeDto({
			podcastName: "Faderhuset",
			title: "Faderhuset",
			description: "",
			release: "2026-11-19T00:00:00Z",
			duration: "01:30:00",
			contentKind: "Film",
			alternativeTitles: titles
		}));
		expect(publicFilm.alternativeTitles).toEqual(titles);

		const episode = episodeDtoSchema.parse(wireEpisodeDto({
			podcastName: "Faderhuset",
			title: "Faderhuset",
			description: "",
			release: "2026-11-19T00:00:00Z",
			contentKind: "Film",
			alternativeTitles: titles
		}));
		expect(episode.alternativeTitles).toEqual(titles);
	});

	it("accepts image on the TV episode GET DTO (TMDB still; RedditPodcastPoster#1430)", () => {
		const parsed = tvShowEpisodeDtoSchema.parse({
			id: "550e8400-e29b-41d4-a716-446655440000",
			tvShowId: "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
			title: "Pilot",
			description: "",
			image: "https://image.tmdb.org/t/p/w780/still.jpg"
		});
		expect(parsed.image).toBe("https://image.tmdb.org/t/p/w780/still.jpg");
		expect(tvShowEpisodeDtoSchema.parse({ id: parsed.id, tvShowId: parsed.tvShowId, title: "Pilot", description: "" }).image).toBeUndefined();
	});

	it("accepts DiscoverySubmitResponse", () => {
		const parsed = discoverySubmitResponseSchema.parse({
			message: "ok",
			errorsOccurred: false,
			results: [{
				discoveryItemId: "550e8400-e29b-41d4-a716-446655440000",
				podcastId: null,
				episodeId: null,
				message: "created"
			}],
			searchIndexerState: "Executed"
		});
		expect(parsed.results[0].message).toBe("created");
	});

	it("accepts SubmitUrlResponse success body", () => {
		const parsed = submitUrlResponseSchema.parse({
			success: {
				episode: "Created",
				podcast: "Enriched",
				episodeId: "550e8400-e29b-41d4-a716-446655440000",
				podcastId: "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
				episodeDetails: {
					spotify: true,
					apple: false,
					youtube: true,
					extraServiceKeys: ["vimeo"],
					subjects: ["cult"],
					people: [],
					guestSuggestions: [{
						name: "Guest",
						matchResults: [{ term: "Guest", matches: 1 }]
					}]
				}
			}
		});
		expect(parsed.success?.episode).toBe("Created");
		expect(parsed.success?.contentKind).toBeUndefined();
		expect(parsed.success?.playableId).toBeUndefined();
		expect(parsed.success?.episodeDetails?.extraServiceKeys).toEqual(["vimeo"]);
		expect(parsed.success?.episodeDetails?.people).toEqual([]);
		expect(parsed.success?.episodeDetails?.guestSuggestions?.[0].matchResults[0].term).toBe("Guest");
	});

	it("documents the service-link conflict request answer (RPP #1416, #1484)", () => {
		const episodeId = "550e8400-e29b-41d4-a716-446655440000";
		for (const decision of ["overwrite", "create-new", "cancel"] as const) {
			expect(submitUrlRequestSchema.parse({
				url: "https://example.com/ep",
				serviceLinkConflictDecision: decision,
				serviceLinkConflictEpisodeId: episodeId
			}).serviceLinkConflictDecision).toBe(decision);
		}
		expect(() => submitUrlRequestSchema.parse({ url: "https://example.com/ep", serviceLinkConflictDecision: "merge" })).toThrow();
		expect(() => submitUrlRequestSchema.parse({ url: "https://example.com/ep", serviceLinkConflictEpisodeId: "not-a-guid" })).toThrow();
	});

	it("accepts a SubmitUrlResponse service-link conflict hold, a cancel, and an overwrite with a split-off (RPP #1484)", () => {
		const held = submitUrlResponseSchema.parse({
			serviceLinkConflict: {
				episodeId: "550e8400-e29b-41d4-a716-446655440000",
				podcastId: "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
				episodeTitle: "Synthetic Episode",
				episodeRelease: "2026-01-02T03:04:05",
				links: [{ service: "spotify", storedUrl: "https://example.com/stored", submittedUrl: "https://example.com/submitted" }]
			}
		});
		expect(held.serviceLinkConflict?.podcastId).toBe("6ba7b810-9dad-11d1-80b4-00c04fd430c8");
		expect(held.serviceLinkConflict?.links[0].service).toBe("spotify");
		expect(submitUrlResponseSchema.parse({ cancelled: true }).cancelled).toBe(true);
		const overwritten = submitUrlResponseSchema.parse({
			success: {
				episode: "Enriched",
				podcast: "None",
				episodeId: "550e8400-e29b-41d4-a716-446655440000",
				podcastId: "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
				splitOffEpisodeId: "7c9e6679-7425-40de-944b-e07fc1f90ae7"
			}
		});
		expect(overwritten.success?.splitOffEpisodeId).toBe("7c9e6679-7425-40de-944b-e07fc1f90ae7");
		expect(() => submitUrlResponseSchema.parse({
			success: { episode: "Enriched", podcast: "None", splitOffEpisodeId: "not-a-guid" }
		})).toThrow();
	});

	it("accepts SubmitUrlResponse catalogue contentKind and playableId without podcast ids", () => {
		const playableId = "550e8400-e29b-41d4-a716-446655440000";
		for (const contentKind of ["Episode", "TvShowEpisode", "Film", "NewsReport"] as const) {
			const parsed = submitUrlResponseSchema.parse({
				success: {
					episode: "Created",
					podcast: "Created",
					episodeId: null,
					podcastId: null,
					contentKind,
					playableId
				}
			});
			expect(parsed.success?.contentKind).toBe(contentKind);
			expect(parsed.success?.playableId).toBe(playableId);
			expect(parsed.success?.episodeId).toBeNull();
			expect(parsed.success?.podcastId).toBeNull();
		}
	});

	it("rejects SubmitUrlResponse invalid contentKind and non-UUID playableId", () => {
		const envelope = (success: Record<string, unknown>) => ({
			success: {
				episode: "Created",
				podcast: "Created",
				episodeId: null,
				podcastId: null,
				...success
			}
		});
		expect(() => submitUrlResponseSchema.parse(envelope({ contentKind: "Movie" }))).toThrow();
		expect(() => submitUrlResponseSchema.parse(envelope({ playableId: "not-a-uuid" }))).toThrow();
	});

	it("accepts SubmitUrlResponse extraServiceKeys omit, null, empty array, and bbcIplayer", () => {
		const platforms = { spotify: true, apple: false, youtube: true };
		const envelope = (episodeDetails: Record<string, unknown>) => ({
			success: {
				episode: "Created",
				podcast: "Enriched",
				episodeDetails
			}
		});

		expect(submitUrlResponseSchema.parse(envelope(platforms)).success?.episodeDetails?.extraServiceKeys)
			.toBeUndefined();
		expect(submitUrlResponseSchema.parse(envelope({ ...platforms, extraServiceKeys: null }))
			.success?.episodeDetails?.extraServiceKeys).toBeNull();
		expect(submitUrlResponseSchema.parse(envelope({ ...platforms, extraServiceKeys: [] }))
			.success?.episodeDetails?.extraServiceKeys).toEqual([]);
		expect(submitUrlResponseSchema.parse(envelope({ ...platforms, extraServiceKeys: ["bbcIplayer"] }))
			.success?.episodeDetails?.extraServiceKeys).toEqual(["bbcIplayer"]);
	});

	it("accepts SubmitUrlResponse leftover bbc and internetArchive episodeDetails bools", () => {
		const parsed = submitUrlResponseSchema.parse({
			success: {
				episode: "Created",
				podcast: "Enriched",
				episodeDetails: {
					spotify: false,
					apple: false,
					youtube: false,
					bbc: false,
					internetArchive: false
				}
			}
		});
		expect(parsed.success?.episodeDetails?.spotify).toBe(false);
		expect(parsed.success?.episodeDetails).not.toHaveProperty("bbc");
		expect(parsed.success?.episodeDetails).not.toHaveProperty("internetArchive");
	});

	it("rejects SubmitUrlResponse extraServiceKeys unknown catalog keys", () => {
		const envelope = (extraServiceKeys: string[]) => ({
			success: {
				episode: "Created",
				podcast: "Enriched",
				episodeDetails: {
					spotify: true,
					apple: false,
					youtube: true,
					extraServiceKeys
				}
			}
		});
		expect(() => submitUrlResponseSchema.parse(envelope(["notARealStreamer"]))).toThrow();
		expect(() => submitUrlResponseSchema.parse(envelope(["bbc"]))).toThrow();
	});

	it("accepts R2 subjects name list, discovery-info, page details, and search envelope", () => {
		expect(subjectsNameListResponseSchema.parse([{ name: "cult" }])[0].name).toBe("cult");
		expect(discoveryInfoResponseSchema.parse({
			documentCount: 10,
			numberOfResults: 3,
			discoveryBegan: "2026-07-01T08:00:00Z"
		}).documentCount).toBe(10);
		expect(pageDetailsResponseSchema.parse({
			title: "Ep | Show",
			description: "Show",
			releaseDate: "01/07/2026",
			duration: "01:00:00",
			image: "https://i.scdn.co/image/ab6765cover",
			imageAspect: "square"
		}).imageAspect).toBe("square");
		expect(ogImageQuerySchema.parse({
			u: "https://i.ytimg.com/vi/sample/hqdefault.jpg",
			a: "wide",
			t: "Episode title",
			p: "Show name",
			d: "51 min",
			r: "24 Aug 2026",
			pl: "youtube,spotify,apple"
		}).a).toBe("wide");
		expect(searchResponseSchema.parse({
			"@odata.count": 1,
			value: [{
				id: "550e8400-e29b-41d4-a716-446655440000",
				episodeTitle: "Ep",
				podcastName: "Show",
				episodeDescription: "Desc",
				release: "2026-07-01T12:00:00Z",
				duration: "01:00:00",
				subjects: ["cult"]
			}]
		}).value).toHaveLength(1);
	});

	it("accepts EpisodePublishRequest flags", () => {
		expect(episodePublishRequestSchema.parse({
			post: true,
			tweet: false,
			blueskyPost: true
		}).blueskyPost).toBe(true);
	});

	
	it("accepts tweeted-only episodeDeleteBlockedSchema without posted", () => {
		const parsed = episodeDeleteBlockedSchema.parse({
			message: "Cannot delete a tweeted episode",
			tweeted: true
		});
		expect(parsed.tweeted).toBe(true);
		expect(parsed).not.toHaveProperty("posted");
		expect(() => episodeDeleteBlockedSchema.parse({ posted: true, tweeted: true })).not.toThrow();
		const stripped = episodeDeleteBlockedSchema.parse({ posted: true, tweeted: true });
		expect(stripped.tweeted).toBe(true);
		expect((stripped as { posted?: boolean }).posted).toBeUndefined();
	});

	it("EpisodePublishResponse carries an optional refusal message (RPP #1484)", () => {
		const refused = episodePublishResponseSchema.parse({ podcastId: "3c1d2e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f", message: "approve it first" });
		expect(refused.message).toBe("approve it first");
		expect(episodePublishResponseSchema.parse({ tweeted: true }).message).toBeUndefined();
	});

	it("EpisodePublishResponse accepts tweetFailureReason usage-capped, omission or null, and refuses other strings (website#744)", () => {
		const capped = episodePublishResponseSchema.parse({
			failedTweetContent: "draft that did not post",
			tweetFailureReason: "usage-capped"
		});
		expect(capped.tweetFailureReason).toBe("usage-capped");
		expect(capped.failedTweetContent).toBe("draft that did not post");
		expect(episodePublishResponseSchema.parse({ tweeted: false }).tweetFailureReason).toBeUndefined();
		expect(episodePublishResponseSchema.parse({ tweetFailureReason: null }).tweetFailureReason).toBeNull();
		expect(episodePublishResponseSchema.safeParse({ tweetFailureReason: "rate-limited" }).success).toBe(false);
		expect(episodePublishResponseSchema.safeParse({ tweetFailureReason: "Usage-capped" }).success).toBe(false);
	});

	it("accepts an approvalDecision Approve or Reject on EpisodeChangeRequest and refuses other values (RPP #1484)", () => {
		expect(episodeChangeRequestSchema.parse({ approvalDecision: "Approve" }).approvalDecision).toBe("Approve");
		expect(episodeChangeRequestSchema.parse({ approvalDecision: "Reject" }).approvalDecision).toBe("Reject");
		expect(episodeChangeRequestSchema.parse({ approvalDecision: null }).approvalDecision).toBeNull();
		expect(episodeChangeRequestSchema.parse({}).approvalDecision).toBeUndefined();
		expect(() => episodeChangeRequestSchema.parse({ approvalDecision: "approve" })).toThrow();
		expect(() => episodeChangeRequestSchema.parse({ approvalDecision: "AwaitingApproval" })).toThrow();
	});

	it.each([
		["episodeChangeRequestSchema", episodeChangeRequestSchema],
		["newsReportChangeRequestSchema", newsReportChangeRequestSchema],
		["tvShowEpisodeChangeRequestSchema", tvShowEpisodeChangeRequestSchema],
		["filmChangeRequestSchema", filmChangeRequestSchema]
	] as const)("%s keeps a boolean markUnTweeted and refuses other types (RPP #1934)", (_name, schema) => {
		expect(schema.parse({ markUnTweeted: true }).markUnTweeted).toBe(true);
		expect(schema.parse({ markUnTweeted: false }).markUnTweeted).toBe(false);
		expect(schema.parse({}).markUnTweeted).toBeUndefined();
		expect(schema.parse({ markUnTweeted: true, tweeted: false }).tweeted).toBe(false);
		expect(() => schema.parse({ markUnTweeted: "true" })).toThrow();
		expect(() => schema.parse({ markUnTweeted: 1 })).toThrow();
	});

	it("EpisodeUpdateResponse keeps tweetDeleteFailure and tweetPostId, omitted when null (RPP #1934)", () => {
		const base = { tweetDeleted: false, blueskyPostDeleted: null, searchIndexerState: null };
		const limited = episodeUpdateResponseSchema.parse({ ...base, tweetDeleteFailure: "TooManyRequests", tweetPostId: "1234567890" });
		expect(limited.tweetDeleteFailure).toBe("TooManyRequests");
		expect(limited.tweetPostId).toBe("1234567890");
		expect(episodeUpdateResponseSchema.parse({ ...base, tweetDeleteFailure: "Failed" }).tweetDeleteFailure).toBe("Failed");
		expect(episodeUpdateResponseSchema.parse(base).tweetDeleteFailure).toBeUndefined();
		expect(() => episodeUpdateResponseSchema.parse({ ...base, tweetDeleteFailure: "Nope" })).toThrow();
		expect(() => episodeUpdateResponseSchema.parse({ ...base, unexpected: true })).toThrow();
	});

	it("EpisodeDto carries a two-value approvalStatus, absent meaning approved (RPP #1484)", () => {
		expect(generated.approvalStatusDtoSchema.options).toEqual(["AwaitingApproval", "Rejected"]);
		expect(approvalDecisionSchema.options).toEqual(["Approve", "Reject"]);
		expect(episodeDtoSchema.shape.approvalStatus.safeParse(undefined).success).toBe(true);
		expect(episodeDtoSchema.shape.approvalStatus.parse("AwaitingApproval")).toBe("AwaitingApproval");
		expect(episodeDtoSchema.shape.approvalStatus.safeParse("Approved").success).toBe(false);
	});

	it("accepts EpisodeChangeRequest including empty URL clears matching Angular", () => {
		const parsed = episodeChangeRequestSchema.parse({
			title: "New title",
			blueskyPosted: false,
			unBluesky: true,
			hashTag: "#Scenario",
			urls: {
				ids: { spotify: "x" },
				services: { spotify: { url: "https://open.spotify.com/episode/x" } },
				spotify: "https://open.spotify.com/episode/x",
				apple: "",
				youtube: null
			},
			images: { other: "" },
			guests: ["Alice"]
		});
		expect(parsed.blueskyPosted).toBe(false);
		expect(parsed.unBluesky).toBe(true);
		expect(parsed.hashTag).toBe("#Scenario");
		expect(parsed.urls?.apple).toBe("");
		expect(parsed.images?.other).toBe("");
	});

	it("accepts PodcastChangeRequest Service enum and SubjectChangeRequest SubjectType", () => {
		expect(podcastChangeRequestSchema.parse({
			releaseAuthority: "Spotify",
			primaryPostService: "YouTube",
			appleId: 123
		}).releaseAuthority).toBe("Spotify");
		expect(subjectChangeRequestSchema.parse({
			name: "Topic",
			subjectType: "Canonical"
		}).subjectType).toBe("Canonical");
		expect(() => podcastChangeRequestSchema.parse({ releaseAuthority: "Bbc" })).toThrow();
	});

	it("accepts homepage HomePageModel JSON", () => {
		const parsed = homepageResponseSchema.parse({
			recentEpisodes: [{
				id: "550e8400-e29b-41d4-a716-446655440000",
				episodeId: "550e8400-e29b-41d4-a716-446655440000",
				podcastName: "Show",
				episodeTitle: "Ep",
				episodeDescription: "Desc",
				duration: "01:00:00",
				release: "2026-07-01T12:00:00Z",
				spotify: "https://open.spotify.com/episode/x",
				subjects: ["cult"],
				language: "fr-FR"
			}],
			episodeCount: 1,
			totalDuration: "01:00:00"
		});
		expect(parsed.recentEpisodes[0].podcastName).toBe("Show");
		expect(parsed.recentEpisodes[0].language).toBe("fr-FR");
	});

	it("accepts homepage recentEpisodes with contentKind NewsReport, TvShowEpisode and Film, and omitted for podcast episodes", () => {
		const row = (contentKind?: string) => ({
			id: "550e8400-e29b-41d4-a716-446655440000",
			podcastName: "Synthetic Parent",
			episodeTitle: "Synthetic item",
			episodeDescription: "Desc",
			duration: "00:05:00",
			release: "2026-10-21T00:00:00Z",
			...(contentKind ? { contentKind } : {})
		});
		const parsed = homepageResponseSchema.parse({
			recentEpisodes: [row("NewsReport"), row("TvShowEpisode"), row("Film"), row()],
			episodeCount: 4,
			totalDuration: "00:20:00"
		});
		expect(parsed.recentEpisodes.map((x) => x.contentKind)).toEqual([
			"NewsReport",
			"TvShowEpisode",
			"Film",
			undefined
		]);
		expect(() =>
			homepageResponseSchema.parse({ recentEpisodes: [row("Movie")], episodeCount: 1, totalDuration: "00:05:00" })
		).toThrow();
	});

	it("accepts homepage episode JSON without language (English/omitted)", () => {
		const parsed = homepageResponseSchema.parse({
			recentEpisodes: [{
				id: "550e8400-e29b-41d4-a716-446655440000",
				episodeId: "550e8400-e29b-41d4-a716-446655440000",
				podcastName: "Show",
				episodeTitle: "Ep",
				episodeDescription: "Desc",
				duration: "01:00:00",
				release: "2026-07-01T12:00:00Z"
			}],
			episodeCount: 1,
			totalDuration: "01:00:00"
		});
		expect(parsed.recentEpisodes[0].language).toBeUndefined();
	});

	it("accepts podcast kind transfer TvShow and NewsOrganisation and rejects Film Movie 0 and omitted targetKind", () => {
		expect(podcastKindTransferRequestSchema.parse({ targetKind: "TvShow" }).targetKind).toBe("TvShow");
		expect(podcastKindTransferRequestSchema.parse({ targetKind: "NewsOrganisation" }).targetKind).toBe(
			"NewsOrganisation"
		);
		expect(() => podcastKindTransferRequestSchema.parse({ targetKind: "Film" })).toThrow();
		expect(() => podcastKindTransferRequestSchema.parse({ targetKind: "Movie" })).toThrow();
		expect(() => podcastKindTransferRequestSchema.parse({ targetKind: 0 })).toThrow();
		expect(() => podcastKindTransferRequestSchema.parse({})).toThrow();
	});

	it("accepts 202 podcast kind transfer enqueue body with Queued status and statusPath", () => {
		const parsed = podcastKindTransferEnqueueResponseSchema.parse({
			status: "Queued",
			parentId: "550e8400-e29b-41d4-a716-446655440000",
			targetKind: "TvShow",
			enqueuedUtc: "2026-11-05T05:00:00.000Z",
			statusPath: "podcast/550e8400-e29b-41d4-a716-446655440000/kind"
		});
		expect(parsed.status).toBe("Queued");
		expect(parsed.parentId).toBe("550e8400-e29b-41d4-a716-446655440000");
		expect(parsed.statusPath).toContain("/kind");
		const alias = podcastKindTransferResponseSchema.parse({
			status: "AlreadyRunning",
			parentId: "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
			targetKind: "NewsOrganisation"
		});
		expect(alias.status).toBe("AlreadyRunning");
		expect(() => podcastKindTransferEnqueueResponseSchema.parse({ status: "Running" })).toThrow();
		expect(() => podcastKindTransferEnqueueResponseSchema.parse({ status: "NotFound" })).toThrow();
	});

	it("accepts GET podcast kind transfer job status body", () => {
		const parsed = podcastKindTransferJobStatusResponseSchema.parse({
			status: "Running",
			parentId: "550e8400-e29b-41d4-a716-446655440000",
			targetKind: "TvShow",
			startedUtc: "2026-11-05T05:01:00.000Z"
		});
		expect(parsed.status).toBe("Running");
		const done = podcastKindTransferJobStatusResponseSchema.parse({
			status: "Completed",
			parentId: "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
			targetKind: "NewsOrganisation",
			playableCount: 12,
			completedUtc: "2026-11-05T05:02:00.000Z"
		});
		expect(done.playableCount).toBe(12);
		expect(() => podcastKindTransferJobStatusResponseSchema.parse({ status: "NotFound" })).toThrow();
		expect(() => podcastKindTransferJobStatusResponseSchema.parse({ status: "AlreadyRunning" })).toThrow();
	});

	it("accepts PreProcessedHomePageModel for homepage-ssr JSON", () => {
		const parsed = preProcessedHomepageResponseSchema.parse({
			totalDurationDays: 2200,
			episodesByDay: {
				"Friday 3 July": [{
					id: "550e8400-e29b-41d4-a716-446655440000",
					episodeId: "550e8400-e29b-41d4-a716-446655440000",
					podcastName: "Show",
					episodeTitle: "Ep",
					episodeDescription: "Desc",
					duration: "01:00:00",
					release: "2026-07-03T12:00:00Z"
				}]
			},
			hasNext: false,
			episodesThisWeek: 1,
			episodeCount: 100
		});
		expect(parsed.totalDurationDays).toBe(2200);
		expect(Object.keys(parsed.episodesByDay)).toHaveLength(1);
	});

	it("accepts film/TV/episode GET DTOs with nullable https identity URIs", () => {
		const film = filmDtoSchema.parse({
			id: "550e8400-e29b-41d4-a716-446655440000",
			name: "Catalogue Film Title",
			imdb: "https://www.imdb.com/title/tt0111161/"
		});
		expect(film.name).toBe("Catalogue Film Title");
		expect(
			tvShowDtoSchema.parse({
				id: "550e8400-e29b-41d4-a716-446655440000",
				name: "Catalogue Show Title",
				imdb: null,
				tvdb: "https://thetvdb.com/series/123"
			}).tvdb
		).toContain("thetvdb.com");
		const episode = tvShowEpisodeDtoSchema.parse({
			id: "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
			tvShowId: "550e8400-e29b-41d4-a716-446655440000",
			title: "Episode Title",
			imdb: null,
			tvdb: null
		});
		expect(episode.title).toBe("Episode Title");
		expect(episode.tvShowId).toBe("550e8400-e29b-41d4-a716-446655440000");
	});

	it("parses TV show trailers on the TV show DTO and the PATCH keep-list with expectedTrailerIds (synthetic, RPP #1412)", () => {
		const trailerId = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";
		const show = tvShowDtoSchema.parse({
			id: "550e8400-e29b-41d4-a716-446655440000",
			name: "Synthetic Show Title",
			trailers: [{
				id: trailerId,
				title: "Synthetic Teaser",
				url: "https://www.youtube.com/watch?v=synthetic01",
				release: "2026-01-02T03:04:05Z",
				duration: "0:02:11"
			}]
		});
		expect(show.trailers?.[0]?.id).toBe(trailerId);
		expect(tvShowDtoSchema.parse({ id: "550e8400-e29b-41d4-a716-446655440000", name: "Synthetic Show Title" }).trailers).toBeUndefined();

		const change = tvShowChangeRequestSchema.parse({
			trailers: [{ id: trailerId, title: "Synthetic Renamed Teaser" }],
			expectedTrailerIds: [trailerId]
		});
		expect(change.trailers).toEqual([{ id: trailerId, title: "Synthetic Renamed Teaser" }]);
		expect(change.expectedTrailerIds).toEqual([trailerId]);
		expect(tvShowChangeRequestSchema.parse({ trailers: [] }).trailers).toEqual([]);
		expect(() => tvShowChangeRequestSchema.parse({ trailers: [{ id: "not-a-guid" }] })).toThrow();
		expect(() => tvShowChangeRequestSchema.parse({ expectedTrailerIds: ["not-a-guid"] })).toThrow();
	});

	it("parses film trailers, ids and links on the film DTO, PATCH body and search hit (synthetic)", () => {
		const trailerId = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";
		const film = filmDtoSchema.parse({
			id: "550e8400-e29b-41d4-a716-446655440000",
			name: "Synthetic Film Title",
			imdbId: "tt0000003",
			tmdbId: 7,
			trailers: [{
				id: trailerId,
				title: "Synthetic Teaser",
				url: "https://www.youtube.com/watch?v=synthetic01",
				release: "2026-01-02T03:04:05Z",
				duration: "0:02:11"
			}],
			additionalYouTube: [{
				youTubeId: "GSIPAfDO_ec",
				url: "https://www.youtube.com/watch?v=GSIPAfDO_ec",
				channelName: "True Crime Fix"
			}]
		});
		expect(film.trailers?.[0]?.id).toBe(trailerId);
		expect(film.additionalYouTube?.[0]?.youTubeId).toBe("GSIPAfDO_ec");

		const change = filmChangeRequestSchema.parse({
			imdbId: "",
			tmdbId: 0,
			services: { youtube: { url: "" }, bbcIplayer: { url: "https://www.bbc.co.uk/iplayer/episode/synthetic" } },
			trailers: [{ id: trailerId, title: "Synthetic Renamed Teaser" }]
		});
		expect(change.services?.youtube?.url).toBe("");
		expect(change.trailers).toHaveLength(1);
		expect(filmChangeRequestSchema.parse({
			trailers: [{ id: trailerId }],
			expectedTrailerIds: [trailerId]
		}).expectedTrailerIds).toEqual([trailerId]);
		expect(() => filmChangeRequestSchema.parse({ trailers: [{ id: "not-a-guid" }] })).toThrow();
		expect(() => filmChangeRequestSchema.parse({ expectedTrailerIds: ["not-a-guid"] })).toThrow();
		expect(filmChangeRequestSchema.parse({
			additionalYouTube: [{ youTubeId: "GSIPAfDO_ec" }, { url: "https://www.youtube.com/watch?v=VCRf_qazO9s" }],
			expectedAdditionalYouTubeIds: ["GSIPAfDO_ec"],
			promoteYouTubeId: "GSIPAfDO_ec"
		}).promoteYouTubeId).toBe("GSIPAfDO_ec");

		const hit = searchResponseSchema.parse({
			value: [{
				id: "550e8400-e29b-41d4-a716-446655440000",
				episodeTitle: "",
				podcastName: "",
				episodeDescription: "",
				release: "2026-01-02T03:04:05Z",
				duration: "1:30:00",
				contentKind: "Film",
				trailers: ["00:02:11|https://www.youtube.com/watch?v=synthetic01|Synthetic | Teaser"],
				youTubeAlternates: ["GSIPAfDO_ec|2024-03-01|True Crime Fix"]
			}]
		});
		expect(hit.value[0]?.trailers).toHaveLength(1);
		expect(hit.value[0]?.youTubeAlternates).toEqual(["GSIPAfDO_ec|2024-03-01|True Crime Fix"]);
	});

	it("parses additional YouTube keep-list fields on news report, TV episode and podcast episode GET and PATCH (RPP #1526)", () => {
		const upload = {
			youTubeId: "GSIPAfDO_ec",
			url: "https://www.youtube.com/watch?v=GSIPAfDO_ec",
			channelName: "Synthetic Channel"
		};
		const change = {
			additionalYouTube: [{ youTubeId: "GSIPAfDO_ec" }, { url: "https://www.youtube.com/watch?v=VCRf_qazO9s" }],
			expectedAdditionalYouTubeIds: ["GSIPAfDO_ec"],
			promoteYouTubeId: "GSIPAfDO_ec"
		};
		expect(newsReportChangeRequestSchema.parse(change).promoteYouTubeId).toBe("GSIPAfDO_ec");
		expect(tvShowEpisodeChangeRequestSchema.parse(change).expectedAdditionalYouTubeIds).toEqual(["GSIPAfDO_ec"]);
		expect(episodeChangeRequestSchema.parse(change).additionalYouTube).toHaveLength(2);
		expect(newsReportChangeRequestSchema.parse({ additionalYouTube: [] }).additionalYouTube).toEqual([]);
		expect(newsReportChangeRequestSchema.shape.expectedAdditionalYouTubeIds.description).toMatch(/409/);
		expect(episodeChangeRequestSchema.shape.promoteYouTubeId.description).toMatch(/services\.youtube/);

		const news = newsReportDtoSchema.parse({
			id: "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
			newsOrganisationId: "550e8400-e29b-41d4-a716-446655440000",
			title: "Synthetic report",
			description: "",
			duration: "0:06:30",
			explicit: false,
			ignored: false,
			removed: false,
			posted: false,
			tweeted: false,
			blueskyPosted: false,
			subjects: [],
			additionalYouTube: [upload]
		});
		expect(news.additionalYouTube?.[0]?.youTubeId).toBe("GSIPAfDO_ec");

		const tv = tvShowEpisodeDtoSchema.parse({
			id: "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
			tvShowId: "550e8400-e29b-41d4-a716-446655440000",
			title: "Synthetic Episode",
			additionalYouTube: [upload]
		});
		expect(tv.additionalYouTube?.[0]?.url).toContain("youtube.com");

		const episode = episodeDtoSchema.parse(wireEpisodeDto({ additionalYouTube: [upload] }));
		expect(episode.additionalYouTube?.[0]?.channelName).toBe("Synthetic Channel");
		expect(episodeDtoSchema.parse(wireEpisodeDto()).additionalYouTube).toBeUndefined();

		expect(staleAdditionalYouTubeConflictSchema.parse({
			message: "The keep-list is stale.",
			unexpectedAdditionalYouTubeIds: ["VCRf_qazO9s"]
		}).unexpectedAdditionalYouTubeIds).toEqual(["VCRf_qazO9s"]);
	});

	it("parses the attach-as-trailer request and command outcome and requires a film id", () => {
		const filmId = "550e8400-e29b-41d4-a716-446655440000";
		expect(episodeTrailerAttachRequestSchema.parse({ filmId, title: null }).filmId).toBe(filmId);
		expect(() => episodeTrailerAttachRequestSchema.parse({ title: "Synthetic Teaser" })).toThrow();
		expect(episodeTrailerAttachRequestSchema.parse({ createFilm: true, filmName: "Synthetic Unreleased Film" }).filmName)
			.toBe("Synthetic Unreleased Film");
		expect(() => episodeTrailerAttachRequestSchema.parse({ createFilm: true, filmName: "  " })).toThrow();
		expect(() => episodeTrailerAttachRequestSchema.parse({ filmId, createFilm: true, filmName: "Synthetic Unreleased Film" }))
			.toThrow();
		expect(episodeTrailerAttachResponseSchema.parse({ filmId, filmCreated: true }).filmCreated).toBe(true);
		expect(episodeTrailerAttachResponseSchema.parse({ filmId, name: "Synthetic Film Title", failureIndexing: false }).name)
			.toBe("Synthetic Film Title");
	});

	it("parses the attach-as-additional-YouTube request and command outcome (RPP #1411)", () => {
		const targetId = "925e2a11-668f-4dfa-a78d-57dd4de0051f";
		expect(episodeYouTubeAlternateAttachRequestSchema.parse({ targetKind: "Film", targetId }).targetKind).toBe("Film");
		expect(episodeYouTubeAlternateAttachRequestSchema.parse({ targetKind: "NewsReport", targetId }).targetKind).toBe("NewsReport");
		expect(episodeYouTubeAlternateAttachRequestSchema.parse({ targetKind: "TvShowEpisode", targetId }).targetKind).toBe("TvShowEpisode");
		expect(episodeYouTubeAlternateAttachRequestSchema.parse({ targetKind: "Episode", targetId }).targetKind).toBe("Episode");
		expect(() => episodeYouTubeAlternateAttachRequestSchema.parse({ targetKind: "Film" })).toThrow();
		expect(() => episodeYouTubeAlternateAttachRequestSchema.parse({ targetKind: "Podcast", targetId })).toThrow();
		expect(() => episodeYouTubeAlternateAttachRequestSchema.parse({ targetKind: "Film", targetId: "not-a-guid" })).toThrow();
		expect(episodeYouTubeAlternateAttachResponseSchema.parse({ targetId, name: "Manic", failureIndexing: false }).name).toBe("Manic");
	});

	it("parses the move-to-news requests and command outcome", () => {
		const newsOrganisationId = "550e8400-e29b-41d4-a716-446655440000";
		const episodeId = "0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d";
		expect(episodeNewsMoveRequestSchema.parse({ newsOrganisationId }).newsOrganisationId).toBe(newsOrganisationId);
		expect(episodeNewsMoveRequestSchema.parse({ newsOrganisationName: "Synthetic News", createOrganisation: true, publisher: null }).createOrganisation)
			.toBe(true);
		expect(() => episodeNewsMoveRequestSchema.parse({ newsOrganisationId: "not-a-guid" })).toThrow();
		expect(podcastNewsMoveRequestSchema.parse({ episodeIds: [episodeId], newsOrganisationId }).episodeIds).toEqual([episodeId]);
		expect(() => podcastNewsMoveRequestSchema.parse({ episodeIds: [], newsOrganisationId })).toThrow();
		expect(() => podcastNewsMoveRequestSchema.parse({ episodeIds: ["not-a-guid"], newsOrganisationId })).toThrow();
		expect(() => podcastNewsMoveRequestSchema.parse({ newsOrganisationId })).toThrow();
		const outcome = episodeNewsMoveResponseSchema.parse({
			newsOrganisationId,
			newsOrganisationName: "Synthetic News",
			createdOrganisation: true,
			episodeId,
			movedEpisodeIds: [episodeId],
			alreadyMovedEpisodeIds: [],
			notFoundEpisodeIds: [],
			conflictEpisodeIds: [],
			failureIndexing: false
		});
		expect(outcome.movedEpisodeIds).toEqual([episodeId]);
		expect(outcome.createdOrganisation).toBe(true);
	});

	it("parses the move-to-TV-show request and command outcome", () => {
		const tvShowId = "550e8400-e29b-41d4-a716-446655440000";
		expect(episodeTvShowMoveRequestSchema.parse({ tvShowId }).tvShowId).toBe(tvShowId);
		expect(episodeTvShowMoveRequestSchema.parse({ tvShowName: "Synthetic Show", createShow: true, publisher: "Synthetic Publisher", title: null }).createShow)
			.toBe(true);
		expect(() => episodeTvShowMoveRequestSchema.parse({ tvShowId: "not-a-guid" })).toThrow();
		expect(episodeTvShowMoveResponseSchema.parse({ tvShowId, tvShowName: "Synthetic Show", episodeId: tvShowId, createdShow: true, failureIndexing: false }).createdShow)
			.toBe(true);
	});

	it("keeps the create-time redirect refusal fields (retryable, redirectKey, redirectTarget) on the news move, TV move and TV trailer-attach outcomes (RPP #1788 / #1794)", () => {
		const refusal = { error: "Name is a live redirect", retryable: true, redirectKey: "news/synthetic-news", redirectTarget: "news/other-news" };
		const tvRefusal = { error: "Name is a live redirect", retryable: true, redirectKey: "tv/synthetic-show", redirectTarget: "tv/other-show" };
		expect(episodeNewsMoveResponseSchema.parse(refusal)).toMatchObject(refusal);
		expect(episodeTvShowMoveResponseSchema.parse(tvRefusal)).toMatchObject(tvRefusal);
		expect(episodeTvShowTrailerAttachResponseSchema.parse(tvRefusal)).toMatchObject(tvRefusal);
		// All three are optional: a success or an unrelated 409 omits them.
		expect(episodeNewsMoveResponseSchema.safeParse({ error: "Several organisations have the name" }).success).toBe(true);
		expect(episodeTvShowMoveResponseSchema.safeParse({ error: "Several shows have the name" }).success).toBe(true);
		expect(episodeTvShowTrailerAttachResponseSchema.safeParse({ error: "Several shows have the name" }).success).toBe(true);
		// retryable is a boolean, the keys are strings.
		expect(episodeNewsMoveResponseSchema.safeParse({ retryable: "yes" }).success).toBe(false);
		expect(episodeTvShowMoveResponseSchema.safeParse({ redirectKey: 1 }).success).toBe(false);
		expect(episodeTvShowTrailerAttachResponseSchema.safeParse({ redirectTarget: 1 }).success).toBe(false);
	});

	it("keeps the create-time redirect refusal fields (retryable, redirectKey, redirectTarget) on the film move, film trailer-attach and create-film outcomes (RPP #1791)", () => {
		const refusal = { error: "Name is a live redirect", retryable: true, redirectKey: "film/synthetic-film", redirectTarget: "film/other-film" };
		expect(episodeFilmMoveResponseSchema.parse(refusal)).toMatchObject(refusal);
		expect(episodeTrailerAttachResponseSchema.parse(refusal)).toMatchObject(refusal);
		expect(filmCreateResponseSchema.parse(refusal)).toMatchObject(refusal);
		// All three are optional: a success or an unrelated 409 omits them.
		expect(episodeFilmMoveResponseSchema.safeParse({ error: "Another film has the name" }).success).toBe(true);
		expect(episodeTrailerAttachResponseSchema.safeParse({ error: "Several films have the name" }).success).toBe(true);
		expect(filmCreateResponseSchema.safeParse({ error: "A film has the name" }).success).toBe(true);
		// retryable is a boolean, the keys are strings.
		expect(episodeFilmMoveResponseSchema.safeParse({ retryable: "yes" }).success).toBe(false);
		expect(episodeTrailerAttachResponseSchema.safeParse({ redirectKey: 1 }).success).toBe(false);
		expect(filmCreateResponseSchema.safeParse({ redirectTarget: 1 }).success).toBe(false);
	});

	it("parses the move-to-podcast request and command outcome", () => {
		const targetPodcastId = "925e2a11-668f-4dfa-a78d-57dd4de0051f";
		const episodeId = "0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d";
		expect(episodePodcastMoveRequestSchema.parse({ targetPodcastId }).targetPodcastId).toBe(targetPodcastId);
		expect(episodePodcastMoveRequestSchema.parse({ targetPodcastName: "Synthetic Target Show" }).targetPodcastName)
			.toBe("Synthetic Target Show");
		expect(() => episodePodcastMoveRequestSchema.parse({ targetPodcastId: "not-a-guid" })).toThrow();
		expect(
			episodePodcastMoveResponseSchema.parse({
				targetPodcastId,
				targetPodcastName: "Synthetic Target Show",
				episodeId,
				sitePath: `/podcast/Synthetic%20Target%20Show/${episodeId}`,
				failureIndexing: false
			}).sitePath
		).toBe(`/podcast/Synthetic%20Target%20Show/${episodeId}`);
	});

	it("parses filmId on the podcast-episode move-to-film body only (RPP #1522 Move to an existing film)", () => {
		const filmId = "925e2a11-668f-4dfa-a78d-57dd4de0051f";
		expect(podcastEpisodeFilmMoveRequestSchema.parse({ filmId }).filmId).toBe(filmId);
		expect(podcastEpisodeFilmMoveRequestSchema.parse({ title: "Synthetic Film" }).filmId).toBeUndefined();
		expect(() => podcastEpisodeFilmMoveRequestSchema.parse({ filmId: "not-a-guid" })).toThrow();
		expect(episodeFilmMoveRequestSchema.shape).not.toHaveProperty("filmId");
	});

	it("parses the move-to-film request and identityDecision / cancelled 200 bodies", () => {
		expect(episodeFilmMoveRequestSchema.parse({
			identityDecision: "select",
			selectedIdentityKey: "tmdb:42"
		}).selectedIdentityKey).toBe("tmdb:42");
		const ambiguous = episodeFilmMoveResponseSchema.parse({
			identityDecision: {
				target: "Film",
				query: "Synthetic Film",
				candidates: [{
					key: "tmdb:42",
					title: "Synthetic Film",
					kind: "Film",
					source: "tmdb",
					tmdbId: 42
				}]
			}
		});
		expect(ambiguous.identityDecision?.candidates[0].key).toBe("tmdb:42");
		expect(episodeFilmMoveResponseSchema.parse({ cancelled: true }).cancelled).toBe(true);
	});

	it("rejects non-URL imdb on Catalogue GET DTO schemas", () => {
		expect(() =>
			filmDtoSchema.parse({
				id: "550e8400-e29b-41d4-a716-446655440000",
				name: "Catalogue Film Title",
				imdb: "not-a-url"
			})
		).toThrow();
		expect(() =>
			tvShowDtoSchema.parse({
				id: "550e8400-e29b-41d4-a716-446655440000",
				name: "Catalogue Show Title",
				imdb: "not-a-url"
			})
		).toThrow();
		expect(() =>
			tvShowEpisodeDtoSchema.parse({
				id: "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
				tvShowId: "550e8400-e29b-41d4-a716-446655440000",
				title: "Episode Title",
				imdb: "not-a-url"
			})
		).toThrow();
	});

	it("parses Catalogue change requests as Azure identity ids (clear/empty semantics)", () => {
		expect(
			tvShowChangeRequestSchema.parse({ imdbId: null, tvdbId: 0, tmdbId: 12 })
		).toEqual({ imdbId: null, tvdbId: 0, tmdbId: 12 });
		expect(
			tvShowEpisodeChangeRequestSchema.parse({ imdbId: "", tvdbId: null, tmdbId: 0 })
		).toEqual({ imdbId: "", tvdbId: null, tmdbId: 0 });
		expect(filmChangeRequestSchema.parse({ imdbId: "tt0000001", tmdbId: 0 })).toEqual({
			imdbId: "tt0000001",
			tmdbId: 0
		});
		expect(filmChangeRequestSchema.parse({ imdbId: null }).imdbId).toBeNull();
		expect(filmChangeRequestSchema.parse({ imdb: "https://www.imdb.com/title/tt1/" })).not.toHaveProperty("imdb");
		expect(() => tvShowChangeRequestSchema.parse({ tvdbId: "12" })).toThrow();
		expect(() => filmChangeRequestSchema.parse({ tmdbId: "7" })).toThrow();
	});
	it("bounds the film tmdbId to int32 as RPP binds int? (Api#182)", () => {
		expect(filmChangeRequestSchema.parse({ tmdbId: 0 }).tmdbId).toBe(0);
		expect(filmChangeRequestSchema.parse({ tmdbId: 2147483647 }).tmdbId).toBe(2147483647);
		expect(filmChangeRequestSchema.parse({ tmdbId: null }).tmdbId).toBeNull();
		expect(filmChangeRequestSchema.safeParse({ tmdbId: -1 }).success).toBe(false);
		expect(filmChangeRequestSchema.safeParse({ tmdbId: 2147483648 }).success).toBe(false);
		expect(filmChangeRequestSchema.safeParse({ tmdbId: 1.5 }).success).toBe(false);
	});
	it("parses TV show, TV episode and film GET DTOs with the RPP #1053 parity fields (synthetic)", () => {
		const show = tvShowDtoSchema.parse({
			id: "550e8400-e29b-41d4-a716-446655440000",
			name: "Synthetic Docuseries",
			imdb: "https://www.imdb.com/title/tt0000001/",
			imdbId: "tt0000001",
			tvdb: null,
			tvdbId: null,
			tmdbId: 101,
			language: "fr",
			removed: false,
			twitterHandle: "@synthetic",
			blueskyHandle: null,
			hashTag: "#Synthetic",
			enrichmentHashTags: null,
			searchTerms: "synthetic terms",
			knownTerms: ["Term"],
			defaultSubject: null,
			ignoredSubjects: null,
			ignoredAssociatedSubjects: null,
			latestReleased: null,
			lastIndexed: null
		});
		expect(show.searchTerms).toBe("synthetic terms");
		const episode = tvShowEpisodeDtoSchema.parse({
			id: "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
			tvShowId: "550e8400-e29b-41d4-a716-446655440000",
			tvShowName: "Synthetic Docuseries",
			title: "Synthetic Episode",
			description: "",
			release: "2026-09-01",
			duration: "0:44:00",
			explicit: false,
			ignored: false,
			removed: false,
			tweeted: false,
			blueskyPosted: false,
			subjects: ["Synthetic Cult"],
			searchTerms: null,
			hashTag: null,
			language: null,
			guests: ["Synthetic Survivor"],
			services: null,
			imdb: null,
			tvdb: null
		});
		expect(episode.guests).toEqual(["Synthetic Survivor"]);
		expect(() => tvShowEpisodeDtoSchema.parse({ ...episode, release: "2026-09-01T10:00:00" })).toThrow();
		const film = filmDtoSchema.parse({
			id: "550e8400-e29b-41d4-a716-446655440000",
			name: "Synthetic Film",
			imdb: null,
			release: "1999",
			duration: "1:30:00",
			description: "Synthetic",
			explicit: false,
			ignored: false,
			tweeted: false,
			blueskyPosted: false,
			subjects: [],
			guests: ["Synthetic Director"],
			removed: false,
			twitterHandle: ""
		});
		expect(film.release).toBe("1999");
		expect(filmDtoSchema.parse({ ...film, release: "1999-05-04" }).release).toBe("1999-05-04");
		expect(() => filmDtoSchema.parse({ ...film, release: "99" })).toThrow();
		expect(() => filmDtoSchema.parse({ ...film, guests: "Synthetic Director" })).toThrow();
	});

	it("accepts guestPeople and guestSuggestions on news, TV episode, and film GET DTOs", () => {
		const guestPeople = [wirePerson({ id: "550e8400-e29b-41d4-a716-446655440001", name: "Guest" })];
		const guestSuggestions = [{
			person: wirePerson({ id: "550e8400-e29b-41d4-a716-446655440001", name: "Guest" }),
			matchResults: [{ term: "Guest", matches: 2 }]
		}];
		const news = newsReportDtoSchema.parse({
			id: "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
			newsOrganisationId: "550e8400-e29b-41d4-a716-446655440000",
			title: "Synthetic report",
			description: "",
			release: "2026-10-03",
			duration: "0:06:30",
			explicit: false,
			ignored: false,
			removed: false,
			posted: false,
			tweeted: false,
			blueskyPosted: false,
			subjects: [],
			guestPeople,
			guestSuggestions
		});
		expect(news.guestPeople?.[0].name).toBe("Guest");
		expect(news.guestSuggestions?.[0].matchResults[0].term).toBe("Guest");
		const tv = tvShowEpisodeDtoSchema.parse({
			id: "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
			tvShowId: "550e8400-e29b-41d4-a716-446655440000",
			title: "Synthetic Episode",
			description: "",
			release: "2026-09-01",
			duration: "0:44:00",
			explicit: false,
			ignored: false,
			removed: false,
			tweeted: false,
			blueskyPosted: false,
			subjects: [],
			guestPeople,
			guestSuggestions
		});
		expect(tv.guestPeople?.[0].name).toBe("Guest");
		expect(tv.guestSuggestions?.[0].matchResults[0].term).toBe("Guest");
		const film = filmDtoSchema.parse({
			id: "550e8400-e29b-41d4-a716-446655440000",
			name: "Synthetic Film",
			description: "Synthetic",
			release: "1999",
			duration: "1:30:00",
			explicit: false,
			ignored: false,
			tweeted: false,
			blueskyPosted: false,
			subjects: [],
			removed: false,
			guestPeople,
			guestSuggestions
		});
		expect(film.guestPeople?.[0].name).toBe("Guest");
		expect(film.guestSuggestions?.[0].matchResults[0].term).toBe("Guest");
	});


	it("accepts a film image URL or \"\" and rejects a non-URL (RedditPodcastPoster#1435)", () => {
		expect(filmChangeRequestSchema.parse({ image: "https://image.tmdb.org/t/p/w1280/example.jpg" }).image)
			.toBe("https://image.tmdb.org/t/p/w1280/example.jpg");
		expect(filmChangeRequestSchema.parse({ image: "" }).image).toBe("");
		expect(filmChangeRequestSchema.parse({ image: null }).image).toBeNull();
		expect(filmChangeRequestSchema.safeParse({ image: "not-a-url" }).success).toBe(false);
	});
	it("parses TV and film change requests with publisher/playable fields, guests, and identity ids", () => {
		expect(
			tvShowChangeRequestSchema.parse({
				imdbId: "",
				tvdbId: null,
				tmdbId: 0,
				searchTerms: "",
				language: "de",
				knownTerms: []
			})
		).toEqual({
			imdbId: "",
			tvdbId: null,
			tmdbId: 0,
			searchTerms: "",
			language: "de",
			knownTerms: []
		});
		expect(
			tvShowEpisodeChangeRequestSchema.parse({
				title: "Synthetic",
				release: "2026-10-02",
				guests: [],
				removed: true,
				imdbId: "tt0000002"
			})
		).toEqual({
			title: "Synthetic",
			release: "2026-10-02",
			guests: [],
			removed: true,
			imdbId: "tt0000002"
		});
		expect(
			filmChangeRequestSchema.parse({ release: "1999", duration: "1:42:00", guests: ["Synthetic"], hashTag: "", subjects: [] })
		).toEqual({ release: "1999", duration: "1:42:00", guests: ["Synthetic"], hashTag: "", subjects: [] });
		expect(newsReportChangeRequestSchema.parse({ guests: [" Synthetic "] }).guests).toEqual([" Synthetic "]);
		expect(() => tvShowEpisodeChangeRequestSchema.parse({ guests: "Synthetic" })).toThrow();
		expect(() => filmChangeRequestSchema.parse({ explicit: "yes" })).toThrow();
		expect(() => tvShowChangeRequestSchema.parse({ enrichmentHashTags: "#A" })).toThrow();
	});

	it("parses the podcast discovery flags on news organisation and TV show PATCH and GET with podcast wire names (synthetic)", () => {
		const flags = {
			indexAllEpisodes: false,
			episodeIncludeTitleRegex: "Synthetic",
			titleRegex: "",
			ignoreAllEpisodes: true,
			bypassShortEpisodeChecking: false,
			alwaysPromoteAsHero: true,
			skipEnrichingFromYouTube: false,
			minimumDuration: "00:01:30",
			releaseAuthority: "YouTube",
			unsetReleaseAuthority: false,
			youTubePublicationDelay: "-1:00:00"
		};
		expect(newsOrganisationChangeRequestSchema.parse(flags)).toEqual(flags);
		expect(tvShowChangeRequestSchema.parse(flags)).toEqual(flags);
		expect(() => newsOrganisationChangeRequestSchema.parse({ releaseAuthority: "Bbc" })).toThrow();
		expect(() => tvShowChangeRequestSchema.parse({ alwaysPromoteAsHero: "yes" })).toThrow();
		expect(filmChangeRequestSchema.parse({ alwaysPromoteAsHero: true })).not.toHaveProperty("alwaysPromoteAsHero");
		const dto = {
			id: "550e8400-e29b-41d4-a716-446655440000",
			name: "Synthetic News Org",
			publisher: "",
			description: "",
			removed: false,
			twitterHandle: "",
			ignoreAllEpisodes: null,
			bypassShortEpisodeChecking: true,
			alwaysPromoteAsHero: true,
			skipEnrichingFromYouTube: null,
			minimumDuration: null,
			releaseAuthority: null,
			youTubePublicationDelay: "",
			indexAllEpisodes: true,
			episodeIncludeTitleRegex: ""
		};
		expect(newsOrganisationDtoSchema.parse(dto)).toMatchObject(dto);
		expect(
			tvShowDtoSchema.parse({ id: dto.id, name: "Synthetic Show", alwaysPromoteAsHero: true, youTubePublicationDelay: "-1:00:00" })
		).toMatchObject({ alwaysPromoteAsHero: true, youTubePublicationDelay: "-1:00:00" });
	});

	it("parses alwaysPromoteAsHero on the podcast PATCH and GET schemas (synthetic)", () => {
		expect(podcastChangeRequestSchema.parse({ alwaysPromoteAsHero: true })).toEqual({ alwaysPromoteAsHero: true });
		expect(podcastDtoSchema.parse({ alwaysPromoteAsHero: false })).toEqual({ alwaysPromoteAsHero: false });
	});

	it("parses youTubeIndexingHints on GET and clearYouTubeIndexingHints on PATCH for podcast, news, and TV (website #541)", () => {
		const hints = {
			playlistId: "PLsyntheticPlaylist000001",
			lastFullWalk: "2026-11-01T12:00:00Z",
			playlistItemCount: 42,
			uploadsCheckedThrough: "2026-11-01T11:00:00Z",
			uploadsCheckedThroughVideoId: "dQw4w9WgXcQ"
		};
		expect(podcastDtoSchema.parse({ youTubeIndexingHints: hints }).youTubeIndexingHints).toEqual(hints);
		const podcastPlaylistHistory = [{ id: "PLsyntheticPlaylist000001", replacedAt: "2026-10-21T20:00:00Z" }];
		expect(podcastDtoSchema.parse({ youTubePlaylistIdHistory: podcastPlaylistHistory }).youTubePlaylistIdHistory).toEqual(
			podcastPlaylistHistory
		);
		expect(newsOrganisationDtoSchema.parse({
			id: "550e8400-e29b-41d4-a716-446655440000",
			name: "Synthetic News Org",
			publisher: "",
			description: "",
			removed: false,
			twitterHandle: "",
			youTubeIndexingHints: hints
		}).youTubeIndexingHints).toEqual(hints);
		expect(tvShowDtoSchema.parse({
			id: "550e8400-e29b-41d4-a716-446655440000",
			name: "Synthetic Show",
			youTubeIndexingHints: hints
		}).youTubeIndexingHints).toEqual(hints);
		expect(podcastChangeRequestSchema.parse({ clearYouTubeIndexingHints: true })).toEqual({
			clearYouTubeIndexingHints: true
		});
		expect(newsOrganisationChangeRequestSchema.parse({ clearYouTubeIndexingHints: true })).toEqual({
			clearYouTubeIndexingHints: true
		});
		expect(tvShowChangeRequestSchema.parse({ clearYouTubeIndexingHints: true })).toEqual({
			clearYouTubeIndexingHints: true
		});
		expect(() => podcastDtoSchema.parse({ youTubeIndexingHints: { playlistItemCount: "x" } })).toThrow();
	});

	it("parses news organisation and TV show service ids (podcast wire names) in PATCH and GET, and keeps them off films (synthetic)", () => {
		const ids = {
			youTubeChannelId: "UCsyntheticChannel0000001",
			youTubePlaylistId: "",
			spotifyId: "syntheticSpotifyShow00001",
			appleId: 123456789,
			nullAppleId: false
		};
		expect(newsOrganisationChangeRequestSchema.parse(ids)).toEqual(ids);
		expect(tvShowChangeRequestSchema.parse({ ...ids, imdbId: "" })).toEqual({ ...ids, imdbId: "" });
		expect(newsOrganisationChangeRequestSchema.parse({ nullAppleId: true })).toEqual({ nullAppleId: true });
		expect(() => newsOrganisationChangeRequestSchema.parse({ appleId: "123" })).toThrow();
		expect(() => tvShowChangeRequestSchema.parse({ youTubeChannelId: 1 })).toThrow();
		expect(filmChangeRequestSchema.parse({ youTubeChannelId: "UCsyntheticChannel0000001" })).not.toHaveProperty("youTubeChannelId");
		const dto = {
			id: "550e8400-e29b-41d4-a716-446655440000",
			name: "Synthetic News Org",
			publisher: "",
			description: "",
			removed: false,
			twitterHandle: "",
			youTubeChannelId: "UCsyntheticChannel0000001",
			youTubePlaylistId: "PLsyntheticPlaylist000002",
			youTubePlaylistIdHistory: [{ id: "PLsyntheticPlaylist000001", replacedAt: "2026-10-21T20:00:00Z" }],
			spotifyId: "",
			appleId: null
		};
		expect(newsOrganisationDtoSchema.parse(dto).youTubePlaylistIdHistory).toEqual(dto.youTubePlaylistIdHistory);
		expect(tvShowDtoSchema.parse({ id: dto.id, name: "Synthetic Show", spotifyId: "x" }).spotifyId).toBe("x");
	});

	it("parses the news organisation PATCH 400 body with its refusal code (RPP #1370, synthetic)", () => {
		for (const code of [
			"invalidAdditionalYouTubeChannelId",
			"additionalYouTubeChannelIsMainChannel",
			"channelWideYouTubeConflict",
			"youTubePlaylistNotFound",
			"youTubePlaylistIdInvalid",
			"youTubePlaylistChannelMismatch"
		] as const) {
			const body = { message: "Synthetic refusal.", code };
			expect(newsOrganisationPatchBadRequestSchema.parse(body)).toEqual(body);
		}
		expect(newsOrganisationPatchBadRequestSchema.parse({ message: "Invalid URL" })).toEqual({ message: "Invalid URL" });
		expect(() => newsOrganisationPatchBadRequestSchema.parse({ message: "x", code: "somethingElse" })).toThrow();
		expect(() => newsOrganisationPatchBadRequestSchema.parse({ message: "x", code: "youTubePlaylistLookupFailed" })).toThrow();
	});

	it("parses news organisation additionalYouTubeChannelIds in PATCH (list, [] clear, null) and GET, and keeps them off TV shows (RPP #1370, synthetic)", () => {
		const change = { additionalYouTubeChannelIds: ["UCsyntheticChannel0000002", "UCsyntheticChannel0000003"] };
		expect(newsOrganisationChangeRequestSchema.parse(change)).toEqual(change);
		expect(newsOrganisationChangeRequestSchema.parse({ additionalYouTubeChannelIds: [] })).toEqual({ additionalYouTubeChannelIds: [] });
		expect(newsOrganisationChangeRequestSchema.parse({ additionalYouTubeChannelIds: null })).toEqual({ additionalYouTubeChannelIds: null });
		expect(() => newsOrganisationChangeRequestSchema.parse({ additionalYouTubeChannelIds: "UCsyntheticChannel0000002" })).toThrow();
		expect(() => newsOrganisationChangeRequestSchema.parse({ additionalYouTubeChannelIds: [1] })).toThrow();
		expect(tvShowChangeRequestSchema.parse(change)).not.toHaveProperty("additionalYouTubeChannelIds");
		const idsDescription = newsOrganisationChangeRequestSchema.shape.additionalYouTubeChannelIds.description ?? "";
		expect(idsDescription).toMatch(/already stored keeps its playlist and flags/);
		expect(idsDescription).toMatch(/Only `additionalYouTubeChannels` can set or clear a playlist/);
		expect(idsDescription).not.toMatch(/clears any stored playlist/);
		const dto = {
			id: "550e8400-e29b-41d4-a716-446655440000",
			name: "Synthetic News Org",
			publisher: "",
			description: "",
			removed: false,
			twitterHandle: "",
			youTubeChannelId: "UCsyntheticChannel0000001",
			additionalYouTubeChannelIds: ["UCsyntheticChannel0000002"]
		};
		expect(newsOrganisationDtoSchema.parse(dto).additionalYouTubeChannelIds).toEqual(dto.additionalYouTubeChannelIds);
		expect(newsOrganisationDtoSchema.parse({ ...dto, additionalYouTubeChannelIds: [] }).additionalYouTubeChannelIds).toEqual([]);
	});

	it("parses news organisation additionalYouTubeChannels with optional per-channel playlists in PATCH and GET, and keeps them off TV shows (RPP #1370, synthetic)", () => {
		const change = {
			additionalYouTubeChannels: [
				{ youTubeChannelId: "UCsyntheticChannel0000002" },
				{ youTubeChannelId: "UCsyntheticChannel0000003", youTubePlaylistId: "PLsyntheticPlaylist0000001" },
				{ youTubeChannelId: "UCsyntheticChannel0000004", youTubePlaylistId: null }
			]
		};
		expect(newsOrganisationChangeRequestSchema.parse(change)).toEqual(change);
		expect(newsOrganisationChangeRequestSchema.parse({ additionalYouTubeChannels: [] })).toEqual({ additionalYouTubeChannels: [] });
		expect(newsOrganisationChangeRequestSchema.parse({ additionalYouTubeChannels: null })).toEqual({ additionalYouTubeChannels: null });
		expect(() => newsOrganisationChangeRequestSchema.parse({ additionalYouTubeChannels: ["UCsyntheticChannel0000002"] })).toThrow();
		expect(() => newsOrganisationChangeRequestSchema.parse({ additionalYouTubeChannels: [{ youTubePlaylistId: "PLx" }] })).toThrow();
		expect(tvShowChangeRequestSchema.parse(change)).not.toHaveProperty("additionalYouTubeChannels");
		const dto = {
			id: "550e8400-e29b-41d4-a716-446655440000",
			name: "Synthetic News Org",
			publisher: "",
			description: "",
			removed: false,
			twitterHandle: "",
			youTubeChannelId: "UCsyntheticChannel0000001",
			additionalYouTubeChannels: [
				{ youTubeChannelId: "UCsyntheticChannel0000002", youTubePlaylistId: null },
				{ youTubeChannelId: "UCsyntheticChannel0000003", youTubePlaylistId: "PLsyntheticPlaylist0000001" }
			],
			additionalYouTubeChannelIds: ["UCsyntheticChannel0000002", "UCsyntheticChannel0000003"]
		};
		const parsed = newsOrganisationDtoSchema.parse(dto);
		expect(parsed.additionalYouTubeChannels).toEqual(dto.additionalYouTubeChannels);
		expect(parsed.additionalYouTubeChannelIds).toEqual(dto.additionalYouTubeChannelIds);
	});

	it("parses the news organisation PATCH 503 body only with youTubePlaylistLookupFailed (RPP #1370, synthetic)", () => {
		const body = { message: "Synthetic lookup failure.", code: "youTubePlaylistLookupFailed" };
		expect(newsOrganisationPatchUnavailableSchema.parse(body)).toEqual(body);
		expect(() => newsOrganisationPatchUnavailableSchema.parse({ message: "x", code: "youTubePlaylistNotFound" })).toThrow();
	});

	it("parses publisher, description, cascading removed and episode-style post status in news/TV/film change requests (synthetic)", () => {
		const publisherEdit = { publisher: "Synthetic Studios", description: "", removed: true };
		expect(newsOrganisationChangeRequestSchema.parse(publisherEdit)).toEqual(publisherEdit);
		expect(tvShowChangeRequestSchema.parse(publisherEdit)).toEqual(publisherEdit);
		expect(filmChangeRequestSchema.parse({ publisher: "Synthetic Pictures" })).toEqual({ publisher: "Synthetic Pictures" });
		const postStatus = { posted: true, tweeted: false, blueskyPosted: false, unBluesky: true };
		expect(newsReportChangeRequestSchema.parse(postStatus)).toEqual(postStatus);
		expect(tvShowEpisodeChangeRequestSchema.parse(postStatus)).toEqual(postStatus);
		expect(filmChangeRequestSchema.parse(postStatus)).toEqual(postStatus);
		expect(newsReportChangeRequestSchema.parse({ blueskyPosted: true })).toEqual({ blueskyPosted: true });
		expect(() => newsReportChangeRequestSchema.parse({ unBluesky: "yes" })).toThrow();
		expect(() => newsReportChangeRequestSchema.parse({ blueskyPosted: "yes" })).toThrow();
		expect(() => tvShowChangeRequestSchema.parse({ removed: "true" })).toThrow();
		expect(() => newsOrganisationChangeRequestSchema.parse({ publisher: 1 })).toThrow();
	});

	it("requires publisher/description on the news organisation DTO and posted on the news report DTO, and accepts them on TV and film", () => {
		const org = {
			id: "550e8400-e29b-41d4-a716-446655440000",
			name: "Synthetic News Org",
			publisher: "Synthetic Broadcasting Corp",
			description: "Synthetic",
			removed: false,
			twitterHandle: ""
		};
		expect(newsOrganisationDtoSchema.parse(org).publisher).toBe("Synthetic Broadcasting Corp");
		const { publisher: _omitPublisher, ...orgWithoutPublisher } = org;
		expect(() => newsOrganisationDtoSchema.parse(orgWithoutPublisher)).toThrow();
		expect(tvShowDtoSchema.parse({ id: org.id, name: "Synthetic Show", publisher: "Synthetic Studios", description: "Synthetic" }).publisher).toBe(
			"Synthetic Studios"
		);
		expect(filmDtoSchema.parse({ id: org.id, name: "Synthetic Film", publisher: "Synthetic Pictures", posted: true }).posted).toBe(true);
		expect(
			tvShowEpisodeDtoSchema.parse({ id: org.id, tvShowId: org.id, title: "Synthetic", posted: false, blueskyPosted: false }).posted
		).toBe(false);
	});

	it("parses news organisation and news report GET DTOs (RPP #1053, synthetic)", () => {
		const org = newsOrganisationDtoSchema.parse({
			id: "550e8400-e29b-41d4-a716-446655440000",
			name: "Synthetic News Org",
			publisher: "Synthetic Broadcasting Corp",
			description: "",
			language: null,
			removed: false,
			twitterHandle: "@synthetic",
			blueskyHandle: null,
			hashTag: "#Synthetic",
			enrichmentHashTags: ["#A"],
			searchTerms: "synthetic terms",
			knownTerms: null,
			defaultSubject: null,
			ignoredSubjects: ["S"],
			ignoredAssociatedSubjects: null,
			latestReleased: "2026-10-03T00:00:00Z",
			lastIndexed: null
		});
		expect(org.twitterHandle).toBe("@synthetic");
		const report = newsReportDtoSchema.parse({
			id: "6ba7b810-9dad-11d1-80b4-00c04fd430c8",
			newsOrganisationId: "550e8400-e29b-41d4-a716-446655440000",
			newsOrganisationName: "Synthetic News Org",
			title: "Synthetic report",
			description: "",
			release: "2026-10-03",
			duration: "0:06:30",
			explicit: false,
			ignored: false,
			removed: false,
			posted: false,
			tweeted: true,
			blueskyPosted: false,
			subjects: ["Synthetic Subject"],
			searchTerms: null,
			hashTag: null,
			language: "de",
			guests: ["Synthetic Reporter"],
			services: { youtube: { url: "https://www.youtube.com/watch?v=synthetic", lang: "de" } }
		});
		expect(report.services?.youtube?.lang).toBe("de");
		expect(report.guests).toEqual(["Synthetic Reporter"]);
		expect(() => newsReportDtoSchema.parse({ ...report, release: "2026-10-03T10:00:00" })).toThrow();
		expect(() => newsOrganisationDtoSchema.parse({ ...org, id: "not-a-guid" })).toThrow();
	});

	it("parses news change requests: omitted/null unchanged, empty string and empty list allowed", () => {
		expect(newsOrganisationChangeRequestSchema.parse({})).toEqual({});
		expect(
			newsOrganisationChangeRequestSchema.parse({ language: "", searchTerms: "", knownTerms: [], hashTag: null })
		).toEqual({ language: "", searchTerms: "", knownTerms: [], hashTag: null });
		expect(
			newsReportChangeRequestSchema.parse({ release: "2026-10-03", duration: "0:06:30", removed: true, subjects: [] })
		).toEqual({ release: "2026-10-03", duration: "0:06:30", removed: true, subjects: [] });
		expect(() => newsReportChangeRequestSchema.parse({ explicit: "yes" })).toThrow();
		const servicesPatch = {
			services: {
				youtube: { url: "" },
				bbcIplayer: { url: "https://www.bbc.co.uk/iplayer/episode/synthetic" }
			}
		};
		expect(newsReportChangeRequestSchema.parse(servicesPatch)).toEqual(servicesPatch);
		expect(tvShowEpisodeChangeRequestSchema.parse(servicesPatch)).toEqual(servicesPatch);
		const removeKeyPatch = {
			services: {
				youtube: { url: "", image: "" },
				internetArchive: {}
			}
		};
		expect(newsReportChangeRequestSchema.parse(removeKeyPatch)).toEqual(removeKeyPatch);
		expect(tvShowEpisodeChangeRequestSchema.parse(removeKeyPatch)).toEqual(removeKeyPatch);
		expect(notFoundIdSchema.parse({ id: "550e8400-e29b-41d4-a716-446655440000" }).id).toBe(
			"550e8400-e29b-41d4-a716-446655440000"
		);
	});

	it("keeps subjectSuggestions on the supervised submit request, the detail result and the SubjectSuggestionRemoved history action (RPP #1995)", () => {
		const id = "550e8400-e29b-41d4-a716-446655440000";
		const input = { resultId: id, subject: "Flat Earth", reason: "The show is about it.", matchedTerms: ["flat earth"] };
		expect(discoverySubjectSuggestionInputSchema.parse(input)).toEqual(input);
		expect(discoverySubmitRequestSchema.parse({ ids: [id], resultIds: [id], subjectSuggestions: [input] }).subjectSuggestions).toEqual([input]);
		expect(discoverySubmitRequestSchema.parse({ ids: [id], resultIds: [id] }).subjectSuggestions).toBeUndefined();
		expect(() => discoverySubjectSuggestionInputSchema.parse({ ...input, matchedTerms: undefined })).toThrow();

		const stored = { id, subject: "Flat Earth", reason: "The show is about it.", matchedTerms: [] as string[] };
		const detail = discoverySubmissionDetailResponseSchema.parse({
			id, status: "Pending", etag: "e", canReview: true, submitterSubject: "auth0|a",
			submittedAt: "2026-10-11T09:00:00Z", submitterAcceptedResultIds: [id], itemComments: [],
			reports: [{
				id, discoveryBegan: "2026-10-11T08:00:00Z", state: "PendingSupervisor",
				results: [{
					id, released: "2026-10-11T07:00:00Z", urls: {}, subjects: [], discoverService: [],
					enrichedTimeFromApple: false, enrichedUrlFromSpotify: false, autoHidden: false,
					subjectSuggestions: [stored]
				}]
			}],
			history: [{ at: "2026-10-11T09:00:00Z", action: "SubjectSuggestionRemoved" }]
		});
		expect(detail.reports[0].results[0].subjectSuggestions).toEqual([stored]);
		expect(detail.history[0].action).toBe("SubjectSuggestionRemoved");
	});
});

describe("published news report and discovery conflict responses", () => {
	const id = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";

	it("keeps the news show fields of a news report", () => {
		const show = newsReportDtoSchema.pick({ newsShowId: true, newsShowName: true });
		expect(show.parse({ newsShowId: id, newsShowName: "Show" })).toEqual({ newsShowId: id, newsShowName: "Show" });
		expect(show.parse({})).toEqual({});
	});

	it("documents both 409 bodies of POST /discovery-curation", () => {
		const registered = registerOpenApiRoutes({ get: () => {}, post: () => {}, put: () => {}, patch: () => {}, delete: () => {} });
		const route = registered.find((r) => r.method === "post" && r.path === "/discovery-curation")!;
		const body = (route.route as any).prototype.schema.responses[409].content["application/json"].schema;
		const kindTarget = {
			message: "Success",
			errorsOccurred: true,
			results: [{ discoveryItemId: id, message: "Error", error: "KindTargetConflict" }],
			conflict: "KindTargetConflict"
		};

		expect(body.parse(kindTarget)).toEqual(kindTarget);
		expect(body.parse({ message: "busy", documentIds: [id] })).toEqual({ message: "busy", documentIds: [id] });
	});
});
