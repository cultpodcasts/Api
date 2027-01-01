import { contentJson } from "chanfana";
import { z } from "zod";
import {
	adminAuth,
	authResponses,
	ambiguousCatalogueNameConflict,
	ambiguousNewsOrganisationNameConflict,
	ambiguousPodcastNameConflict,
	bookmarkAuth,
	createOpenApiRoute,
	curateAuth,
	heroEpisodesAppendAuth,
	heroEpisodesWriterAuth,
	searchIndexWriteAuth,
	mcpReadAuth,
	curateOrAdminAuth,
	curatePermissionsClaimAuth,
	discoverySubmissionViewAuth,
	discoverySuperviseAuth,
	discoveryReportReleaseAuth,
	stagedSubmissionCommitAuth,
	stagedSubmissionDiscardAuth,
	stagedSubmissionReadAuth,
	stagedSubmissionSuperviseAuth,
	signedInAuth,
	submitOrCurateAuth,
	episodeIdParam,
	idParam,
	identifierParam,
	nameParam,
	notFoundResponse,
	podcastAndEpisodeParam,
	newsNestedPageDetailsParam,
	newsShowItemPageDetailsParam,
	pageDetailsParam,
	podcastIdAndEpisodeParam,
	serverErrorResponse
} from "./openapiRouteFactory";
import {
	GetPodcastByNameAndEpisodeIdRoute,
	GetPodcastByNameRoute,
	SubmitLookupRoute,
	SubmitPrepareRoute,
	SubmitRoute
} from "./openapiSubmitPodcastRoutes";
import {
	getStagedSubmission,
	getStagedSubmissions,
	postStagedSubmissionApprove,
	postStagedSubmissionCommit,
	postStagedSubmissionDiscard,
	postStagedSubmissionReturn,
	postStagedSubmissionsCommitHighConfidence,
	putStagedSubmissionChoices
} from "./stagedSubmissions";
import { getProposalEpisodeFields, getProposals, postProposalApprove, postProposalReject, postProposals } from "./proposals";
import { getSignedOutSubmissions, postSignedOutSubmissionDismiss, postSignedOutSubmissionPromote, postSignedOutSubmissionPromotePreview } from "./signedOutSubmissions";
import { streamingScrapeSurvey } from "./streamingScrapeSurvey";
import { searchAdminDocs, searchAdminInventory, searchAdminRebuild, searchAdminRebuildStatus } from "./searchAdminDocs";
import { searchDocById, searchLookupEpisode, searchQueryCounts, searchQueryDocs } from "./searchLookups";
import { getMcpEliminationTerms, getMcpKnownTerms } from "./mcpTermsLookups";
import { getMcpFilm, getMcpNewsShow, getMcpTvShow } from "./mcpRecordLookups";
import { getMcpSubjects } from "./mcpSubjects";
import { addBookmark } from "./addBookmark";
import { createPerson } from "./createPerson";
import { createSubject } from "./createSubject";
import { catalogueIdentityLookup } from "./catalogueIdentityLookup";
import { deleteBookmark } from "./deleteBookmark";
import { deletePodcastEpisode } from "./deleteEpisode";
import { deleteFilm, deleteNewsReport, deleteTvShowEpisode } from "./deleteCatalogue";
import { getBookmarks } from "./getBookmarks";
import { getDiscoveryInfo } from "./getDiscoveryInfo";
import { getDiscoveryReports } from "./getDiscoveryReports";
import { banDiscoveryChannel } from "./banDiscoveryChannel";
import {
	dismissDiscoveryIdentityHold,
	getDiscoveryIdentityHolds,
	resolveDiscoveryIdentityHold
} from "./discoveryIdentityHolds";
import { submitDiscoveryOutcome } from "./submitDiscoveryOutcome";
import {
	getDiscoveryCurationSession,
	postDiscoverySessionClearVotes,
	postDiscoverySessionInclude,
	postDiscoverySessionSyncDocuments,
	postDiscoverySessionVote,
	upgradeDiscoveryCurationSessionWs
} from "./discoveryCurationSession";
import {
	deleteDiscoverySubmissionSubjectSuggestion,
	getDiscoverySubmission,
	getDiscoverySubmissions,
	postDiscoverySubmissionApply,
	postDiscoverySubmissionRelease,
	postDiscoverySubmissionRetry,
	postDiscoverySubmissionState,
	postDiscoveryReportRelease,
	postDiscoverySubmissionsConvertToStaged,
	putDiscoverySubmissionReview
} from "./discoverySubmissions";
import { getEpisode, getPodcastEpisode } from "./getEpisode";
import { getFlairs } from "./getFlairs";
import { getLanguages } from "./getLanguages";
import { getAwaitingApproval } from "./getAwaitingApproval";
import { getOutgoing } from "./getOutgoing";
import { getNewsNestedPageDetails, getNewsShowItemPageDetails, getPageDetails } from "./getPageDetails";
import { getOgShareImage } from "./ogShareImage";
import { getOgShareImageOpenApiSchema } from "./ogShareImageOpenApi";
import { getPersonByName } from "./getPersonByName";
import { getSubjectByName } from "./getSubjectByName";
import { getPeople } from "./getPeople";
import { getSubjects } from "./getSubjects";
import { homepage } from "./homepage";
import { homepageSsr } from "./homepageSsr";
import { searchSuggestions } from "./searchSuggestions";
import { getPodcastBacklogStatusByName, indexPodcastBacklogByName, indexPodcastByName, previewPodcastBacklogByName } from "./indexPodcastByName";
import { indexNewsOrganisation, indexTvShow } from "./indexCatalogueParent";
import {
	bookmarksListResponseSchema,
	discoveryCurationResponseSchema,
	discoveryIdentityHoldResolveRequestSchema,
	discoveryIdentityHoldsResponseSchema,
	discoverySubmissionApplyRequestSchema,
	discoverySubmissionCommandResponseSchema,
	discoverySubmissionDetailResponseSchema,
	discoverySubmissionListResponseSchema,
	discoverySubmissionReviewRequestSchema,
	discoverySubmissionRetryRequestSchema,
	discoverySubmissionSetStateRequestSchema,
	discoverySubmissionReleaseRequestSchema,
	discoveryReportReleaseRequestSchema,
	discoverySubmissionConversionResponseSchema,
	discoveryReportReleaseResponseSchema,
	discoverySubmissionHeldResponseSchema,
	stagedSubmissionBulkResponseSchema,
	stagedSubmissionChoicesSchema,
	stagedSubmissionCommitOutcomeSchema,
	signedOutSubmissionListResponseSchema,
	signedOutSubmissionPromoteOutcomeSchema,
	signedOutSubmissionPromotePreviewSchema,
	stagedSubmissionCommitRequestSchema,
	stagedSubmissionListResponseSchema,
	stagedSubmissionMessageSchema,
	stagedSubmissionReasonRequestSchema,
	stagedSubmissionSchema,
	discoverySubmitConflictSchema,
	discoverySubmitBadRequestSchema,
	discoveryInfoResponseSchema,
	discoveryScheduleResponseSchema,
	discoveryScheduleUpdateRequestSchema,
	eliminationTermAddRequestSchema,
	eliminationTermMatchesResponseSchema,
	eliminationTermsResponseSchema,
	xPostOrderResponseSchema,
	xPostOrderUpdateRequestSchema,
	podcastMergePreviewResponseSchema,
	podcastMergeAcceptedResponseSchema,
	podcastMergeRequestSchema,
	podcastMergeStatusResponseSchema,
	mcpAuditRecentResponseSchema,
	xPostQueueResponseSchema,
	supportedLanguagesResponseSchema,
	supportedLanguageAddRequestSchema,
	neutralCulturesResponseSchema,
	languageTitleCasingRulesResponseSchema,
	titleCasingRulesAddLowerCaseTermRequestSchema,
	titleCasingRulesAddIgnoredSubjectRequestSchema,
	titleCasingRulesKnownTermRequestSchema,
	discoverySubmitRequestSchema,
	discoverySubmitResponseSchema,
	episodeChangeRequestSchema,
	episodeDeleteBlockedSchema,
	episodeDtoSchema,
	episodeListResponseSchema,
	episodePublishRequestSchema,
	episodePublishResponseSchema,
	episodeUpdateResponseSchema,
	errorSchema,
	flairsResponseSchema,
	homepageResponseSchema,
	preProcessedHomepageResponseSchema,
	searchSuggestionsResponseSchema,
	indexPodcastBacklogAcceptedResponseSchema,
	indexPodcastBacklogJobStatusResponseSchema,
	indexPodcastBacklogPreviewResponseSchema,
	indexPodcastBacklogRequestSchema,
	indexPodcastResponseSchema,
	optionalJsonBody,
	podcastIndexBusySchema,
	podcastIndexConflictSchema,
	indexerStateDtoSchema,
	jsonBody,
	languagesResponseSchema,
	messageResponseSchema,
	pageDetailsResponseSchema,
	peopleListResponseSchema,
	personChangeRequestSchema,
	personDtoSchema,
	podcastChangeRequestSchema,
	podcastDtoSchema,
	podcastKindTransferRequestSchema,
	podcastKindTransferEnqueueResponseSchema,
	podcastKindTransferJobStatusResponseSchema,
	episodeFilmMoveRequestSchema,
	podcastEpisodeFilmMoveRequestSchema,
	episodeFilmMoveResponseSchema,
	episodeMergeRequestSchema,
	episodeMergeResponseSchema,
	filmCandidatesResponseSchema,
	discoveryFilmCandidatesResponseSchema,
	filmCreateRequestSchema,
	filmCreateResponseSchema,
	episodeTrailerAttachRequestSchema,
	episodeTrailerAttachResponseSchema,
	episodeTvShowTrailerAttachRequestSchema,
	episodeTvShowTrailerAttachResponseSchema,
	episodeYouTubeAlternateAttachRequestSchema,
	episodeYouTubeAlternateAttachResponseSchema,
	episodeUndoAttachRequestSchema,
	episodeUndoAttachResponseSchema,
	episodeTvShowMoveRequestSchema,
	episodeTvShowMoveResponseSchema,
	episodePodcastMoveRequestSchema,
	episodePodcastMoveResponseSchema,
	episodeNewsMoveRequestSchema,
	podcastNewsMoveRequestSchema,
	episodeNewsMoveResponseSchema,
	podcastRenameRequestSchema,
	catalogueRenameRequestSchema,
	catalogueRenameResponseSchema,
	podcastRenameResponseSchema,
	publicEpisodeDtoSchema,
	publishHomepageResponseSchema,
	pushSubscriptionRequestSchema,
	searchRequestSchema,
	searchForwardedErrorSchema,
	searchResponseSchema,
	searchUpstreamErrorSchema,
	searchAdminDocsOutcomeSchema,
	searchAdminInventoryPageSchema,
	searchRebuildActionParam,
	searchRebuildConflictSchema,
	searchRebuildOutcomeSchema,
	searchRebuildRequestSchema,
	searchRebuildStatusSchema,
	searchAdminInventoryQuerySchema,
	searchDocSchema,
	mcpKnownTermsLanguageParam,
	mcpKnownTermsResponseSchema,
	searchDocsQueryParam,
	searchDocsQueryResponseSchema,
	searchCountsResponseSchema,
	searchLookupServiceParam,
	searchLookupConflictSchema,
	searchDocIdParam,
	searchLookupEpisodeResponseSchema,
	searchAdminDocsRequestSchema,
	searchWorkerErrorSchema,
	subjectChangeRequestSchema,
	subjectDtoSchema,
	subjectsNameListResponseSchema,
	tvShowChangeRequestSchema,
	tvShowDtoSchema,
	tvShowStaleTrailersConflictSchema,
	tvShowEpisodeChangeRequestSchema,
	tvShowEpisodeDtoSchema,
	filmChangeRequestSchema,
	filmStaleTrailersConflictSchema,
	staleAdditionalYouTubeConflictSchema,
	filmDtoSchema,
	newsOrganisationChangeRequestSchema,
	newsOrganisationPatchBadRequestSchema,
	newsOrganisationPatchUnavailableSchema,
	serviceIdConflictSchema,
	newsOrganisationDtoSchema,
	newsOrganisationDeleteConflictSchema,
	newsOrganisationDeleteQuerySchema,
	newsReportOrganisationMoveRequestSchema,
	newsReportOrganisationMoveResponseSchema,
	newsReportChangeRequestSchema,
	newsReportDtoSchema,
	newsShowCreateRequestSchema,
	newsShowCreateResponseSchema,
	newsShowDtoSchema,
	newsShowPatchRequestSchema,
	newsShowReportsMoveRequestSchema,
	newsShowReportsClearRequestSchema,
	notFoundIdSchema,
	discoverySubmitOutcomeResponseSchema,
	discoverySessionSnapshotSchema,
	catalogueIdentityLookupRequestSchema,
	catalogueIdentityLookupResponseSchema,
	catalogueIdentityLookupRetryableSchema,
	catalogueIndexResponseSchema,
	catalogueIndexRejectionSchema,
	catalogueIndexTimedOutSchema,
	catalogueIndexEnrichFailedSchema
} from "./openapiSchemas";
import { publicGetEpisode } from "./publicGetEpisode";
import { publishEpisode, publishPodcastEpisode } from "./publish";
import { publishFilm, publishNewsReport, publishTvShowEpisode } from "./publishCatalogue";
import { publishHomepage } from "./publishHomepage";
import { getPodcastMergePreview } from "./getPodcastMergePreview";
import { getPodcastMergeStatus, postPodcastMerge } from "./podcastMerge";
import { getEpisodeFilmCandidates } from "./getEpisodeFilmCandidates";
import { getDiscoveryFilmCandidates } from "./getDiscoveryFilmCandidates";
import { getDiscoverySchedule, putDiscoverySchedule } from "./discoverySchedule";
import {
	deleteEliminationTerms,
	getEliminationTermMatches,
	getEliminationTerms,
	postEliminationTerms
} from "./eliminationTerms";
import { getXPostOrder, getXPostQueue, putXPostOrder } from "./xPostOrder";
import { mcpAuditRecent } from "./mcpAuditRecent";
import { getSupportedLanguages, getNeutralCultures, postSupportedLanguages, deleteSupportedLanguages } from "./supportedLanguages";
import {
	getTitleCasingRulesByLanguage,
	postTitleCasingRulesLowerCaseTerm,
	deleteTitleCasingRulesLowerCaseTerm,
	putTitleCasingRulesKnownTerm,
	deleteTitleCasingRulesKnownTerm,
	postTitleCasingRulesIgnoredSubject,
	deleteTitleCasingRulesIgnoredSubject
} from "./titleCasingRules";
import { appendHeroCurationEpisodes, deleteHeroCurationEpisodes, getHeroCuration, getHeroCurationEpisodes, putHeroCuration } from "./heroCuration";
import {
	appendHeroCurationEpisodesOpenApiSchema,
	deleteHeroCurationEpisodesOpenApiSchema,
	getHeroCurationEpisodesOpenApiSchema,
	getHeroCurationOpenApiSchema,
	putHeroCurationOpenApiSchema
} from "./heroCurationOpenApi";
import { pushSubscription } from "./pushSubscription";
import { renamePodcast } from "./renamePodcast";
import { renameFilm, renameNewsOrganisation, renameTvShow } from "./renameCatalogue";
import { runSearchIndexer } from "./runSearchIndexer";
import { search } from "./search";
import { submitDiscovery } from "./submitDiscovery";
import { updatePodcastEpisode } from "./updateEpisode";
import { updatePerson } from "./updatePerson";
import { updatePodcast } from "./updatePodcast";
import { getPodcastKindTransferStatus } from "./getPodcastKindTransferStatus";
import { transferPodcastKind } from "./transferPodcastKind";
import { createFilm } from "./createFilm";
import { moveEpisodeToFilm } from "./moveEpisodeToFilm";
import { moveEpisodeToPodcast } from "./moveEpisodeToPodcast";
import { mergeEpisode } from "./mergeEpisode";
import { attachEpisodeAsTrailer } from "./attachEpisodeAsTrailer";
import { attachEpisodeAsTvShowTrailer } from "./attachEpisodeAsTvShowTrailer";
import { attachEpisodeYouTubeAlternate } from "./attachEpisodeYouTubeAlternate";
import { undoEpisodeAttach } from "./undoEpisodeAttach";
import { moveEpisodeToTvShow } from "./moveEpisodeToTvShow";
import { moveEpisodeToNews, movePodcastEpisodesToNews } from "./moveToNews";
import { moveNewsReportToFilm, moveNewsReportToTvShow } from "./moveNewsReport";
import { updateSubject } from "./updateSubject";
import { getTvShow } from "./getTvShow";
import { updateTvShow } from "./updateTvShow";
import { getTvShowEpisode } from "./getTvShowEpisode";
import { updateTvShowEpisode } from "./updateTvShowEpisode";
import { getFilm } from "./getFilm";
import { updateFilm } from "./updateFilm";
import { getNewsOrganisation } from "./getNewsOrganisation";
import { updateNewsOrganisation } from "./updateNewsOrganisation";
import { deleteNewsOrganisation } from "./deleteNewsOrganisation";
import { moveNewsOrganisationReports } from "./moveNewsOrganisationReports";
import { createNewsShow } from "./createNewsShow";
import { getNewsOrganisationShows } from "./getNewsOrganisationShows";
import { getNewsShow } from "./getNewsShow";
import { moveNewsShowReports } from "./moveNewsShowReports";
import { clearNewsShowReports } from "./clearNewsShowReports";
import { updateNewsShow } from "./updateNewsShow";
import { OpenApiTags, type OpenApiTag } from "./openapiTags";
import { getNewsReport } from "./getNewsReport";
import { updateNewsReport } from "./updateNewsReport";

export { GetPodcastByNameAndEpisodeIdRoute, GetPodcastByNameRoute, SubmitLookupRoute, SubmitPrepareRoute, SubmitRoute };

export const GetTvShowRoute = createOpenApiRoute(getTvShow, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.TvShows],
		summary: "Get TV show by id or name",
		description:
			"`identifier` is a guid, or a name in route form (case-insensitive). Names may contain `/` and must be percent-encoded (`%2F`); the Worker matches with `:identifier{.+}`.",
		request: { params: identifierParam },
		responses: {
			200: { description: "TV show", ...contentJson(tvShowDtoSchema) },
			409: ambiguousCatalogueNameConflict,
			...notFoundResponse,
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const GetTvShowEpisodeRoute = createOpenApiRoute(getTvShowEpisode, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.TvShows],
		summary: "Get TV-show episode by id",
		request: { params: idParam },
		responses: {
			200: { description: "TV-show episode", ...contentJson(tvShowEpisodeDtoSchema) },
			...notFoundResponse,
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const UpdateTvShowEpisodeRoute = createOpenApiRoute(updateTvShowEpisode, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.TvShows],
		summary: "Patch TV-show episode fields and IMDb/TheTVDB/TMDB identity ids",
		description:
			"`id` is the episode guid. Omitted or null fields are unchanged. Same playable fields and rules as `PATCH /newsreport/{id}`, " +
			"including `guests`, `services` (per-key link patch; blank url+image removes the key; absolute http(s) only), " +
			"`additionalYouTube`, `expectedAdditionalYouTubeIds` and `promoteYouTubeId` (RPP #1526, same keep-list as `PATCH /film/{id}`), " +
			"plus `imdbId` / `tvdbId` / `tmdbId`. The request is validated before anything is applied. " +
			"`removed: true` also deletes the episode's search document (RPP #1053)." +
			" When the episode has an IMDb or TheTVDB id, its empty name, overview, air date, runtime and still are filled from TMDB; values already set are never overwritten (RedditPodcastPoster#1430)." +
			" Post status follows the episode edit API: `posted` sets the flag; `tweeted` true → false deletes the tweet; `blueskyPosted` mirrors tweeted (true marks; true → false deletes); `unBluesky: true` is a backward-compat delete alias. The 202 body is the episode `EpisodeUpdateResponse` (`tweetDeleted`, `blueskyPostDeleted`, plus `tweetDeleteFailure` / `tweetPostId` only when the X delete did not happen). `markUnTweeted: true` (RPP #1934) clears the tweeted state and the stored tweet post id WITHOUT calling X, for a tweet already deleted on X or when X's delete quota is exhausted; it is idempotent, wins over `tweeted: false`, and leaves Posted and Bluesky untouched. When the X delete did not happen the 202 body also carries `tweetDeleteFailure` (`TooManyRequests` or `Failed`) and `tweetPostId` (the id still stored); both are omitted otherwise.",
		request: { params: idParam, body: jsonBody(tvShowEpisodeChangeRequestSchema) },
		responses: {
			202: { description: "TV-show episode updated; social-retraction outcome", ...contentJson(episodeUpdateResponseSchema) },
			400: {
				description:
					"Invalid URL (incl. non-absolute `services.*.url` / `services.*.image`), release (yyyy-MM-dd only) or duration (non-negative h:mm:ss); nothing applied",
				...contentJson(errorSchema)
			},
			409: {
				description:
					"Stored additional YouTube ids were not in expectedAdditionalYouTubeIds (`unexpectedAdditionalYouTubeIds`). The keep-list was not applied.",
				...contentJson(staleAdditionalYouTubeConflictSchema)
			},
			...notFoundResponse,
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const DeleteTvShowEpisodeRoute = createOpenApiRoute(deleteTvShowEpisode, {
	auth: adminAuth,
	schema: {
		tags: [OpenApiTags.TvShows],
		summary: "Delete TV-show episode by id",
		description:
			"`id` is the episode guid. Same admin hard-delete as a podcast episode: blocked when tweeted; removes Cosmos, search, and short link.",
		request: { params: idParam },
		responses: {
			200: { description: "Deleted (empty body)" },
			400: { description: "Delete blocked when episode is tweeted", ...contentJson(episodeDeleteBlockedSchema) },
			...notFoundResponse,
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const UpdateTvShowRoute = createOpenApiRoute(updateTvShow, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.TvShows],
		summary: "Patch TV show publisher fields and IMDb/TheTVDB/TMDB identity ids",
		description:
			"`id` is the show guid. Omitted or null fields are unchanged. Same publisher fields, service ids and rules as `PATCH /newsorganisation/{id}` except `additionalYouTubeChannels` / `additionalYouTubeChannelIds` (news organisations only, RPP #1370), " +
			"plus `imdbId` / `tvdbId` / `tmdbId`. `services` is a per-key patch of the show's watch links (RedditPodcastPoster#1895). When the show has an IMDb or TMDB id, an empty publisher is filled from TMDB (first named network, else first named production company); a publisher sent or cleared in this PATCH is left alone (RedditPodcastPoster#1436). A change to `imdbId`, `tvdbId` or `tmdbId` is also copied onto every episode of the show as series identity ids (RedditPodcastPoster#1437). `searchTerms`, `language` and `removed` are also copied to every episode of the show (RPP #1053). " +
			"Discovery flags (podcast wire names and rules, RPP #1135): `ignoreAllEpisodes`, `bypassShortEpisodeChecking`, `alwaysPromoteAsHero`, `skipEnrichingFromYouTube`, `minimumDuration` (`\"\"` clears), `releaseAuthority` / `unsetReleaseAuthority`, `youTubePublicationDelay` (`\"\"` clears) and the regexes (`titleRegex`, `descriptionRegex`, `episodeMatchRegex`, `episodeIncludeTitleRegex`). An explicit `false` is stored (it is not the same as omitting the field). TV shows have no flag defaults. " +
			"`removed` cascades like a podcast removal: each episode's `parentRemoved` is set / cleared (its own `removed` is untouched) " +
			"and on removal every episode's search document is deleted; restored episodes are re-added by the next indexer run. " +
			"`trailers` (RPP #1412) is the keep-list of the show's trailers in display order, each `{ id, title? }` with an optional rename; omitted trailers are removed and `[]` removes all. " +
			"Send `expectedTrailerIds` (the trailer ids the client saw) with it: when the show holds a trailer the client did not list, the PATCH is a 409 with `unexpectedTrailerIds` and nothing is saved.",
		request: { params: idParam, body: jsonBody(tvShowChangeRequestSchema) },
		responses: {
			202: { description: "TV show updated (empty body)" },
			400: { description: "Invalid URL, or a `trailers` id the show does not have or that is repeated", ...contentJson(errorSchema) },
			409: {
				description:
					"A `youTubeChannelId`, `spotifyId` or `appleId` is already owned by another news organisation / TV show or by a podcast (`ids` names the owner(s)), " +
					"or the show holds a trailer that was not in `expectedTrailerIds` (`unexpectedTrailerIds`). Nothing applied",
				...contentJson(z.union([serviceIdConflictSchema, tvShowStaleTrailersConflictSchema]))
			},
			...notFoundResponse,
			500: {
				description: "Update failed (e.g. the removal cascade's search delete failed); safe to retry the same PATCH",
				...contentJson(errorSchema)
			},
			...authResponses
		}
	}
});

export const GetFilmRoute = createOpenApiRoute(getFilm, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.Films],
		summary: "Get film by id or name",
		description:
			"`identifier` is a guid, or a name in route form (case-insensitive). Names may contain `/` and must be percent-encoded (`%2F`); the Worker matches with `:identifier{.+}`.",
		request: { params: identifierParam },
		responses: {
			200: { description: "Film", ...contentJson(filmDtoSchema) },
			409: ambiguousCatalogueNameConflict,
			...notFoundResponse,
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const UpdateFilmRoute = createOpenApiRoute(updateFilm, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.Films],
		summary: "Patch film publisher and playable fields and IMDb/TMDB identity ids",
		description:
			"`id` is the film guid. Omitted or null fields are unchanged. Accepts the publisher fields of `PATCH /newsorganisation/{id}` " +
			"(including `publisher`, `description` and `removed`; no propagation), plus `release` (`yyyy` or `yyyy-MM-dd`), `duration`, `image` (absolute http(s) URL, or `\"\"` to clear), `explicit`, `ignored`, " +
			"`subjects`, `guests`, `imdbId`, `tmdbId` and `alternativeTitles`. The request is validated before anything is applied. `removed: true` also deletes the film's search document (RPP #1053)." +
			" When the film has an IMDb or TMDB id, its empty description, release, runtime, image, publisher and alternative titles are filled from TMDB; values already set, and fields sent or cleared in this PATCH, are never overwritten (RedditPodcastPoster#1430, #1431, #1436)." +
			" Post status follows the episode edit API: `posted` sets the flag; `tweeted` true → false deletes the tweet; `blueskyPosted` mirrors tweeted (true marks; true → false deletes); `unBluesky: true` is a backward-compat delete alias. The 202 body is the episode `EpisodeUpdateResponse` (`tweetDeleted`, `blueskyPostDeleted`, plus `tweetDeleteFailure` / `tweetPostId` only when the X delete did not happen). `markUnTweeted: true` (RPP #1934) clears the tweeted state and the stored tweet post id WITHOUT calling X, for a tweet already deleted on X or when X's delete quota is exhausted; it is idempotent, wins over `tweeted: false`, and leaves Posted and Bluesky untouched. When the X delete did not happen the 202 body also carries `tweetDeleteFailure` (`TooManyRequests` or `Failed`) and `tweetPostId` (the id still stored); both are omitted otherwise.",
		request: { params: idParam, body: jsonBody(filmChangeRequestSchema) },
		responses: {
			202: { description: "Film updated; social-retraction outcome", ...contentJson(episodeUpdateResponseSchema) },
			400: {
				description: "Invalid image (absolute http(s) URL, or blank to clear), release (yyyy or yyyy-MM-dd) or duration (non-negative h:mm:ss); nothing applied",
				...contentJson(errorSchema)
			},
			409: {
				description:
					"Stored trailers include an id that was not in expectedTrailerIds, or stored additional YouTube ids were not in expectedAdditionalYouTubeIds. The keep-list was not applied.",
				...contentJson(filmStaleTrailersConflictSchema)
			},
			...notFoundResponse,
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const DeleteFilmRoute = createOpenApiRoute(deleteFilm, {
	auth: adminAuth,
	schema: {
		tags: [OpenApiTags.Films],
		summary: "Delete film by id",
		description:
			"`id` is the film guid. Same admin hard-delete as a podcast episode: blocked when tweeted; removes Cosmos, search, and short link.",
		request: { params: idParam },
		responses: {
			200: { description: "Deleted (empty body)" },
			400: { description: "Delete blocked when film is tweeted", ...contentJson(episodeDeleteBlockedSchema) },
			...notFoundResponse,
			...serverErrorResponse,
			...authResponses
		}
	}
});

/** News curation proxies (RPP #1053). Azure 401/404/500 bodies are forwarded, not rewritten. */
const newsNotFoundIdResponse = {
	404: { description: "No news item with that id", ...contentJson(notFoundIdSchema) }
};

export const GetNewsOrganisationRoute = createOpenApiRoute(getNewsOrganisation, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.NewsOrganisations],
		summary: "Get news organisation by id or name",
		description:
			"`identifier` is a guid, or a name in route form (case-insensitive match, like `/tvshow/{name}`). " +
			"Names may contain `/` and must be percent-encoded (`%2F`); the Worker matches with `:identifier{.+}`.",
		request: { params: identifierParam },
		responses: {
			200: { description: "News organisation", ...contentJson(newsOrganisationDtoSchema) },
			409: ambiguousNewsOrganisationNameConflict,
			...notFoundResponse,
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const UpdateNewsOrganisationRoute = createOpenApiRoute(updateNewsOrganisation, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.NewsOrganisations],
		summary: "Patch news organisation fields",
		description:
			"`id` is the organisation guid. Omitted or null fields are unchanged; `\"\"` clears a string and `[]` clears a list. " +
			"Editable: `publisher`, `description`, `removed`, the other publisher fields and the service ids (`youTubeChannelId`, `youTubePlaylistId`, `spotifyId`, `appleId` / `nullAppleId`, podcast rules; used by URL submission). Not `name` (rename endpoint only). " +
			"`additionalYouTubeChannels` (RPP #1370) lists extra YouTube channels the organisation owns and ingests from, as `{ youTubeChannelId, youTubePlaylistId? }`: with a playlist only that playlist's videos belong to the organisation, without one the whole channel does (`youTubePlaylistId` at the top level still scopes only the main channel). " +
			"A list replaces the stored list, `[]` clears it, omitted or null leaves it. The older ids-only `additionalYouTubeChannelIds` is still accepted: a channel already stored keeps its playlist and flags, new ids are added channel-wide, and only `additionalYouTubeChannels` can set or clear a playlist; sending both is a 400. GET returns both fields. " +
			"Each new or changed additional playlist is checked with YouTube like the main playlist: 400 `youTubePlaylistIdInvalid`, `youTubePlaylistNotFound`, or `youTubePlaylistChannelMismatch` (the playlist is not on that channel); 503 `youTubePlaylistLookupFailed` when YouTube could not be asked (retry). " +
			"400 `invalidAdditionalYouTubeChannelId` when an id is not a `UC…` channel id, a playlist has no channel id, both list fields are sent, or one channel is listed with two different playlists; 400 `additionalYouTubeChannelIsMainChannel` when one equals the main `youTubeChannelId`; 400 `channelWideYouTubeConflict` when a channel-wide TV show or podcast already claims a whole additional channel (checked before the 409; a playlist-scoped additional channel makes no channel-wide claim; another news organisation or TV show on the channel, with or without a playlist, is the 409). Changing `searchTerms`, `language` or `removed` is copied to the organisation's reports. " +
			"Discovery flags (podcast wire names and rules, RPP #1135): `ignoreAllEpisodes`, `bypassShortEpisodeChecking`, `alwaysPromoteAsHero`, `skipEnrichingFromYouTube`, `minimumDuration` (`\"\"` clears), `releaseAuthority` / `unsetReleaseAuthority`, `youTubePublicationDelay` (`\"\"` clears) and the regexes (`titleRegex`, `descriptionRegex`, `episodeMatchRegex`, `episodeIncludeTitleRegex`). An explicit `false` is stored (it is not the same as omitting the field). New news organisations are created with `bypassShortEpisodeChecking` and `alwaysPromoteAsHero` saved as `true`; there is no read-time default, so GET returns exactly what is stored. " +
			"`removed` cascades like a podcast removal: each report's `parentRemoved` is set / cleared (its own `removed` is untouched) and on removal " +
			"every report's search document is deleted; restored reports are re-added by the next indexer run.",
		request: { params: idParam, body: jsonBody(newsOrganisationChangeRequestSchema) },
		responses: {
			202: { description: "News organisation updated (empty body)" },
			400: {
				description: "Invalid request; `code` is set for playlist refusals (main or additional channel), channel-wide claim conflicts (main or additional channel) and the additional-channel refusals; absent for other 400s",
				...contentJson(newsOrganisationPatchBadRequestSchema)
			},
			409: {
				description: "A `youTubeChannelId`, an additional YouTube channel (with or without a playlist), `spotifyId` or `appleId` is already owned by another news organisation (main or additional channel), a TV show (main channel), or a podcast; `ids` names the owner(s). Nothing applied",
				...contentJson(serviceIdConflictSchema)
			},
			...newsNotFoundIdResponse,
			503: {
				description: "`youTubePlaylistLookupFailed`: YouTube could not be asked about the main or an additional channel's playlist. Nothing applied; retry the same PATCH",
				...contentJson(newsOrganisationPatchUnavailableSchema)
			},
			500: {
				description: "Update failed (e.g. the removal cascade's search delete failed); safe to retry the same PATCH",
				...contentJson(errorSchema)
			},
			...authResponses
		}
	}
});

export const GetNewsReportRoute = createOpenApiRoute(getNewsReport, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.NewsReports],
		summary: "Get news report by id",
		request: { params: idParam },
		responses: {
			200: { description: "News report", ...contentJson(newsReportDtoSchema) },
			...notFoundResponse,
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const UpdateNewsReportRoute = createOpenApiRoute(updateNewsReport, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.NewsReports],
		summary: "Patch news report fields",
		description:
			"`id` is the report guid. Omitted or null fields are unchanged. The request is validated before anything is applied. " +
			"`removed: true` also deletes the report's search document. `guests` follows the episode rule: it replaces the list, `[]` clears it, " +
			"blank names are dropped and names trimmed. `services` follows the film / episode link patch: per-key url/image; " +
			"blank url+image removes the key; absolute http(s) only (RPP #1130). " +
			"`additionalYouTube` lists extra YouTube uploads to keep, in display order (RPP #1526, same rules as `PATCH /film/{id}`). Existing entries are identified by `youTubeId`; a new entry is added from a YouTube url. Omitted entries are removed; `[]` removes all. Send `expectedAdditionalYouTubeIds` with this field. `promoteYouTubeId` swaps that upload into the primary YouTube link. GET returns `additionalYouTube` (omitted when there are none). " +
			"Post status follows the episode edit API: `posted` sets the flag; `tweeted` true → false deletes the tweet; `blueskyPosted` mirrors tweeted (true marks; true → false deletes); `unBluesky: true` is a backward-compat delete alias. The 202 body is the episode `EpisodeUpdateResponse` (`tweetDeleted`, `blueskyPostDeleted`, plus `tweetDeleteFailure` / `tweetPostId` only when the X delete did not happen). `markUnTweeted: true` (RPP #1934) clears the tweeted state and the stored tweet post id WITHOUT calling X, for a tweet already deleted on X or when X's delete quota is exhausted; it is idempotent, wins over `tweeted: false`, and leaves Posted and Bluesky untouched. When the X delete did not happen the 202 body also carries `tweetDeleteFailure` (`TooManyRequests` or `Failed`) and `tweetPostId` (the id still stored); both are omitted otherwise.",
		request: { params: idParam, body: jsonBody(newsReportChangeRequestSchema) },
		responses: {
			202: { description: "News report updated; social-retraction outcome", ...contentJson(episodeUpdateResponseSchema) },
			400: {
				description:
					"Invalid release (yyyy-MM-dd only), duration (non-negative h:mm:ss), or non-absolute `services.*.url` / `services.*.image`; nothing applied",
				...contentJson(errorSchema)
			},
			409: {
				description:
					"Stored additional YouTube ids were not in expectedAdditionalYouTubeIds (`unexpectedAdditionalYouTubeIds`). The keep-list was not applied.",
				...contentJson(staleAdditionalYouTubeConflictSchema)
			},
			...newsNotFoundIdResponse,
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const MoveNewsOrganisationReportsRoute = createOpenApiRoute(moveNewsOrganisationReports, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.NewsOrganisations],
		summary: "Move news reports from this news organisation into another (merge; keeps the guids)",
		description:
			"Curator command (RPP #1397). `id` is the source news organisation guid. Every requested id is planned before any write: " +
			"an id in a third organisation, already a TV episode or film, or whose YouTube video the target already has as another report refuses " +
			"the request (409), an id found nowhere refuses it (404), " +
			"and an id already only in the target is reported as alreadyMovedReportIds. Each report takes the target's properties, is saved " +
			"in the target, its search document is swapped (seriesName becomes the target name) and re-read, then the source row is deleted, " +
			"latestReleased is raised and its short link is deleted (the shortener falls back to search). reportIds omitted moves the next 500; " +
			"repeat until remainingReportCount is 0. moveYouTubeChannels also moves the source's YouTube channels into the target's " +
			"additionalYouTubeChannels; if that fails the source's channels are restored and re-sending with moveYouTubeChannels retries. " +
			"Both organisations hold the indexing lease for the request, so a 409 can also mean one is being indexed (retry shortly). " +
			"A failure returns 500: reports not yet moved are kept in the source, movedReportIds lists any that did move, and re-sending resumes. " +
			"The source is never deleted here: emptiedNewsOrganisationId marks an emptied source for DELETE /newsorganisation/:id (admin).",
		request: { params: idParam, body: jsonBody(newsReportOrganisationMoveRequestSchema) },
		responses: {
			202: { description: "Moved (command outcome; GET /newsorganisation/:id for the organisations)", ...contentJson(newsReportOrganisationMoveResponseSchema) },
			400: { description: "Missing or same target, empty or more than 500 reportIds, or a removed target; nothing written", ...contentJson(errorSchema) },
			404: { description: "Source or target organisation not found, or requested report ids not found (notFoundReportIds); nothing written", ...contentJson(newsReportOrganisationMoveResponseSchema) },
			409: { description: "Requested ids belong to a third organisation, are a TV episode or film, or are a video the target already has (conflictReportIds); or an organisation is being indexed (retryable: true, retry shortly). Nothing written", ...contentJson(newsReportOrganisationMoveResponseSchema) },
			500: { description: "Move did not finish (failureIndexing on a search swap failure). Reports not yet moved are kept in the source; movedReportIds lists any that did move; re-send resumes", ...contentJson(z.union([newsReportOrganisationMoveResponseSchema, errorSchema])) },
			...authResponses
		}
	}
});

export const GetNewsShowRoute = createOpenApiRoute(getNewsShow, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.NewsOrganisations],
		summary: "Get a news show by id (curator read model)",
		description:
			"`id` is the news show guid. The read model a client fetches after a create or change acknowledgement (CQRS).",
		request: { params: idParam },
		responses: {
			200: { description: "News show", ...contentJson(newsShowDtoSchema) },
			...newsNotFoundIdResponse,
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const GetNewsOrganisationShowsRoute = createOpenApiRoute(getNewsOrganisationShows, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.NewsOrganisations],
		summary: "List the news shows of a news organisation (curator read model)",
		description:
			"`id` is the news organisation guid. A bare array of news shows (the `GET /newsshow/{id}` shape), empty when the organisation has none. Registered before the identifier route `GET /newsorganisation/{identifier}` so `<guid>/shows` is not read as an organisation name (Api #411).",
		request: { params: idParam },
		responses: {
			200: { description: "News shows of the organisation", ...contentJson(z.array(newsShowDtoSchema)) },
			...newsNotFoundIdResponse,
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const CreateNewsShowRoute = createOpenApiRoute(createNewsShow, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.NewsOrganisations],
		summary: "Create a news show under a news organisation (curator command)",
		description:
			"Curator command (RPP #1642). `newsOrganisationId` is the owning organisation guid. Returns 202 with the command outcome; " +
			"GET /newsshow/:id for the read model. A conflicting show is refused with 409. Forwarded unchanged to the backend.",
		request: { body: jsonBody(newsShowCreateRequestSchema) },
		responses: {
			202: { description: "Accepted (command outcome)", ...contentJson(newsShowCreateResponseSchema) },
			400: { description: "Missing name or newsOrganisationId, or removed organisation; nothing written", ...contentJson(errorSchema) },
			404: { description: "Organisation not found; nothing written", ...contentJson(errorSchema) },
			409: { description: "Conflicting news show; nothing written", ...contentJson(errorSchema) },
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const UpdateNewsShowRoute = createOpenApiRoute(updateNewsShow, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.NewsOrganisations],
		summary: "Change a news show (curator command)",
		description:
			"Curator command (RPP #1642). `id` is the news show guid. Omitted fields keep their stored values. Returns 202 with an empty body.",
		request: { params: idParam, body: jsonBody(newsShowPatchRequestSchema) },
		responses: {
			202: { description: "Accepted (empty body)" },
			400: { description: "Invalid body; nothing written", ...contentJson(errorSchema) },
			404: { description: "News show not found; nothing written", ...contentJson(errorSchema) },
			409: { description: "Conflicting change; nothing written", ...contentJson(errorSchema) },
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const MoveNewsShowReportsRoute = createOpenApiRoute(moveNewsShowReports, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.NewsOrganisations],
		summary: "Move news reports onto this news show (curator command)",
		description:
			"Curator command (RPP #1644). `id` is the target news show guid. reportIds (1-500) keep their guids. Reports from another " +
			"organisation move organisations first. Returns 202 with the command outcome.",
		request: { params: idParam, body: jsonBody(newsShowReportsMoveRequestSchema) },
		responses: {
			202: { description: "Moved (command outcome)" },
			400: { description: "Empty or more than 500 reportIds; nothing written", ...contentJson(errorSchema) },
			404: { description: "News show or reports not found; nothing written", ...contentJson(errorSchema) },
			409: { description: "Conflicting reports; nothing written", ...contentJson(errorSchema) },
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const ClearNewsShowReportsRoute = createOpenApiRoute(clearNewsShowReports, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.NewsOrganisations],
		summary: "Clear the news show on news reports (curator command, inverse of move)",
		description:
			"Curator command (RPP #1644). The inverse of POST /newsshow/:id/reports/move and the rollback for a move: reportIds (1-500) " +
			"keep their guids, the news show is cleared and the reports return to the desk. Forwarded to Azure unchanged; returns 202 " +
			"with the command outcome.",
		request: { body: jsonBody(newsShowReportsClearRequestSchema) },
		responses: {
			202: { description: "Cleared (command outcome)" },
			400: { description: "Empty or more than 500 reportIds; nothing written", ...contentJson(errorSchema) },
			404: { description: "Reports not found; nothing written", ...contentJson(errorSchema) },
			409: { description: "Conflicting reports; nothing written", ...contentJson(errorSchema) },
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const DeleteNewsOrganisationRoute = createOpenApiRoute(deleteNewsOrganisation, {
	auth: adminAuth,
	schema: {
		tags: [OpenApiTags.NewsOrganisations],
		summary: "Delete an empty news organisation by id",
		description:
			"`id` is the news organisation guid (RPP #1397). Hard-deletes the organisation and releases its file key, so its name can be reused. " +
			"Refused with 409 while any report (removed ones included) remains: move them first with POST /newsorganisation/:id/reports/move. " +
			"Optional redirectToNewsOrganisationId (the organisation the reports went to): when its name differs, the old name route is " +
			"redirected to it, with the same redirect and loop guard as the admin rename (none while another news organisation still has the " +
			"old name). The redirect is written before the delete, so a failed delete can be retried.",
		request: { params: idParam, query: newsOrganisationDeleteQuerySchema },
		responses: {
			200: { description: "Deleted (empty body)" },
			400: { description: "redirectToNewsOrganisationId is not a guid, is missing, removed or the organisation itself, or the redirect would loop; nothing deleted", ...contentJson(errorSchema) },
			404: { description: "News organisation not found, or a non-guid id (empty body)" },
			409: { description: "The organisation still has reports (remainingReportCount), or is being indexed (retryable: true, retry shortly)", ...contentJson(newsOrganisationDeleteConflictSchema) },
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const DeleteNewsReportRoute = createOpenApiRoute(deleteNewsReport, {
	auth: adminAuth,
	schema: {
		tags: [OpenApiTags.NewsReports],
		summary: "Delete news report by id",
		description:
			"`id` is the report guid. Same admin hard-delete as a podcast episode: blocked when tweeted; removes Cosmos, search, and short link.",
		request: { params: idParam },
		responses: {
			200: { description: "Deleted (empty body)" },
			400: { description: "Delete blocked when report is tweeted", ...contentJson(episodeDeleteBlockedSchema) },
			...newsNotFoundIdResponse,
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const HomepageRoute = createOpenApiRoute(homepage, {
    schema: {
        tags: [OpenApiTags.Public],
        summary: "Get homepage payload",
        responses: {
            200: { description: "Homepage JSON (R2)", ...contentJson(homepageResponseSchema) },
            404: { description: "Homepage object missing" }
        }
    }
});

export const HomepageSsrRoute = createOpenApiRoute(homepageSsr, {
    schema: {
        tags: [OpenApiTags.Public],
        summary: "Get pre-processed homepage JSON",
        description:
            "Returns R2 key `homepage-ssr` (ContentOptions.PreProcessedHomepageKey): " +
            "PreProcessedHomePageModel JSON grouped by day. Despite the path name, this is application/json, not HTML. " +
            "Use `GET /homepage` for the flat HomePageModel (`recentEpisodes`).",
        responses: {
            200: {
                description: "PreProcessedHomePageModel — episodesByDay, totals",
                ...contentJson(preProcessedHomepageResponseSchema)
            },
            404: { description: "Pre-processed homepage object missing from R2" }
        }
    }
});

export const SearchSuggestionsRoute = createOpenApiRoute(searchSuggestions, {
    schema: {
        tags: [OpenApiTags.Public],
        summary: "Get search typeahead match index",
        description:
            "Returns R2 key `search-suggestions` (ContentOptions.SearchSuggestionsKey): " +
            "flat match index of subject names/aliases and podcast, TV show, news organisation and film names " +
            "for Flix typeahead. Film rows carry the film `id` (names can repeat); other rows omit it.",
        responses: {
            200: {
                description: "Search suggestions corpus",
                ...contentJson(searchSuggestionsResponseSchema)
            },
            404: { description: "Search-suggestions object missing from R2" }
        }
    }
});

export const GetSubjectsRoute = createOpenApiRoute(getSubjects, {
    auth: curatePermissionsClaimAuth,
    schema: {
        tags: [OpenApiTags.Subjects],
        summary: "List subjects",
        responses: {
            200: { description: "Subjects (R2 name list)", ...contentJson(subjectsNameListResponseSchema) },
            404: { description: "Subjects list is missing" },
            ...authResponses
        }
    }
});

export const GetPeopleRoute = createOpenApiRoute(getPeople, {
    auth: curatePermissionsClaimAuth,
    schema: {
        tags: [OpenApiTags.People],
        summary: "List people",
        responses: {
            200: { description: "People", ...contentJson(peopleListResponseSchema) },
            404: { description: "People list is missing" },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const GetPersonByNameRoute = createOpenApiRoute(getPersonByName, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.People],
        summary: "Get person by name",
        request: { params: nameParam },
        responses: {
            200: { description: "Person", ...contentJson(personDtoSchema) },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const UpdatePersonRoute = createOpenApiRoute(updatePerson, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.People],
        summary: "Patch person by id",
        request: { params: idParam, body: jsonBody(personChangeRequestSchema) },
        responses: {
            202: { description: "Person updated (empty body)" },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const CreatePersonRoute = createOpenApiRoute(createPerson, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.People],
        summary: "Create person",
        request: { body: jsonBody(personChangeRequestSchema) },
        responses: {
            202: { description: "Person created (empty body)" },
            400: { description: "Validation error", ...contentJson(errorSchema) },
            409: { description: "Conflict", ...contentJson(errorSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const GetFlairsRoute = createOpenApiRoute(getFlairs, {
    auth: curatePermissionsClaimAuth,
    schema: {
        tags: [OpenApiTags.Subjects],
        summary: "List flairs",
        responses: {
            200: { description: "Flairs", ...contentJson(flairsResponseSchema) },
            404: { description: "Flairs list is missing" },
            ...authResponses
        }
    }
});

export const SearchRoute = createOpenApiRoute(search, {
    schema: {
        tags: [OpenApiTags.Search],
        summary: "Search episodes",
        request: { body: jsonBody(searchRequestSchema) },
        description: "Proxies an OData search to the search service. Errors: 400 for a request body the Worker cannot read, or Azure's 400 forwarded (its message names the bad field). Upstream 4xx/5xx statuses are forwarded with their body and Retry-After; 502 means the upstream could not be reached or answered unreadably. 429, 502 and 503 are retryable.",
        responses: {
            200: { description: "Search results", ...contentJson(searchResponseSchema) },
            400: { description: "Bad request: `{ error: \"Bad request\" }` when the request body is not JSON the Worker can read, or Azure's error envelope (message names the bad field)", ...contentJson(searchForwardedErrorSchema) },
            429: { description: "Upstream search throttled. Azure's error body and its Retry-After header are forwarded; retry after that many seconds", ...contentJson(searchForwardedErrorSchema) },
            502: { description: "Upstream search unreachable, unexpected status or unreadable response. Retryable", ...contentJson(searchUpstreamErrorSchema) },
            503: { description: "Upstream search unavailable. Azure's error body and any Retry-After header are forwarded; retryable", ...contentJson(searchForwardedErrorSchema) }
        }
    }
});

export const SearchAdminDocsRoute = createOpenApiRoute(searchAdminDocs, {
    auth: searchIndexWriteAuth,
    schema: {
        tags: [OpenApiTags.Search],
        summary: "Write documents to the D1 search index",
        description:
            "SP-1.4. Server-to-server only: an Auth0 M2M (client_credentials) token with `write:search-index`, the search-index writer's own permission; a person's token is 403 even with it. " +
            "Upserts and deletes are applied in one D1 transaction by the search Worker (service binding). " +
            "An upsert whose `modifiedAt` is older than the stored document is dropped and listed in `stale`; an equal one applies (safe replay). " +
            "The served `/search` engine is `searchPrimaryEngine` (`azure` unless a Worker is switched to `d1`). This admin route writes the D1 index; on api-preview it writes the preview index only.",
        request: { body: jsonBody(searchAdminDocsRequestSchema) },
        responses: {
            200: { description: "Command outcome", ...contentJson(searchAdminDocsOutcomeSchema) },
            400: { description: "Bad body (field named in message); nothing written", ...contentJson(searchWorkerErrorSchema) },
            502: { description: "Search Worker unreachable over the service binding. Retryable", ...contentJson(searchUpstreamErrorSchema) },
            503: { description: "D1 unavailable or no search binding; nothing written. Retryable", ...contentJson(searchWorkerErrorSchema) },
            ...authResponses
        }
    }
});

export const SearchAdminInventoryRoute = createOpenApiRoute(searchAdminInventory, {
    auth: searchIndexWriteAuth,
    schema: {
        tags: [OpenApiTags.Search],
        summary: "Page through the D1 search index's id inventory",
        description:
            "SP-2.2. Server-to-server only, with the same auth as `POST /search/admin/docs`: an Auth0 M2M token with `write:search-index`. " +
            "Returns `{ id, modifiedAt }` for every document, ordered by id; pass `next` as `after` until it is null. " +
            "The RPP weekly reconcile diffs it against Cosmos to upsert missing or stale documents and delete orphans.",
        request: { query: searchAdminInventoryQuerySchema },
        responses: {
            200: { description: "One inventory page", ...contentJson(searchAdminInventoryPageSchema) },
            400: { description: "Bad `after` or `limit` (named in message)", ...contentJson(searchWorkerErrorSchema) },
            502: { description: "Search Worker unreachable over the service binding. Retryable", ...contentJson(searchUpstreamErrorSchema) },
            503: { description: "D1 unavailable or no search binding. Retryable", ...contentJson(searchWorkerErrorSchema) },
            ...authResponses
        }
    }
});

export const SearchAdminRebuildStatusRoute = createOpenApiRoute(searchAdminRebuildStatus, {
    auth: searchIndexWriteAuth,
    schema: {
        tags: [OpenApiTags.Search],
        summary: "State of a D1 search index rebuild",
        description:
            "SP-2.3. Server-to-server only, with the same auth as `POST /search/admin/docs`: an Auth0 M2M token with `write:search-index`. " +
            "The rebuild in progress (if any) and the document counts of the live, shadow and parked index generations.",
        responses: {
            200: { description: "Rebuild state", ...contentJson(searchRebuildStatusSchema) },
            502: { description: "Search Worker unreachable over the service binding. Retryable", ...contentJson(searchUpstreamErrorSchema) },
            503: { description: "D1 unavailable or no search binding. Retryable", ...contentJson(searchWorkerErrorSchema) },
            ...authResponses
        }
    }
});

export const SearchAdminRebuildRoute = createOpenApiRoute(searchAdminRebuild, {
    auth: searchIndexWriteAuth,
    schema: {
        tags: [OpenApiTags.Search],
        summary: "Rebuild the D1 search index into shadow tables and swap it in",
        description:
            "SP-2.3. Server-to-server only, with the same auth as `POST /search/admin/docs`: an Auth0 M2M token with `write:search-index`. " +
            "Driven by the RPP `D1SearchReconcile --rebuild` console: start creates shadow tables; docs loads them (pushes during the load go to both); " +
            "swap verifies the shadow (counts, full-text rows and structure) and swaps it in with one transaction, parking the previous index; " +
            "check reports the new index's full-text integrity, counts and sample hits; finish drops the parked index; swap-back restores it; abort drops the shadow. " +
            "The served `/search` engine is `searchPrimaryEngine` (`azure` unless a Worker is switched to `d1`). This admin route writes the D1 index; on api-preview it writes the preview index only.",
        request: { params: searchRebuildActionParam, body: jsonBody(searchRebuildRequestSchema) },
        responses: {
            200: { description: "Action outcome", ...contentJson(searchRebuildOutcomeSchema) },
            400: { description: "Bad body (field named in message); nothing changed", ...contentJson(searchWorkerErrorSchema) },
            404: { description: "Unknown action", ...contentJson(searchWorkerErrorSchema) },
            409: { description: "The rebuild's state does not allow this action, or the swap failed verification; nothing changed", ...contentJson(searchRebuildConflictSchema) },
            502: { description: "Search Worker unreachable over the service binding. Retryable", ...contentJson(searchUpstreamErrorSchema) },
            503: { description: "D1 unavailable or no search binding; nothing changed. Retryable", ...contentJson(searchWorkerErrorSchema) },
            ...authResponses
        }
    }
});

export const GetEpisodeRoute = createOpenApiRoute(getEpisode, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Episodes],
        summary: "Get episode by id (any kind)",
        description: "Resolves a podcast episode, news report, TV episode or film by id (curators also see removed items). The body is EpisodeDto plus contentKind, parentId, parentName, slug and path.",
        request: { params: idParam },
        responses: {
            200: { description: "Episode, news report, TV episode or film", ...contentJson(episodeDtoSchema) },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const GetPodcastEpisodeRoute = createOpenApiRoute(getPodcastEpisode, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Episodes],
        summary: "Get podcast episode by podcast name and episode id",
        description: "Same Azure lookup as GET /episode/:id: when no podcast episode has the id (for example after the catalogue migration) it resolves the news report, TV episode or film by id. The body is EpisodeDto plus contentKind, parentId, parentName, slug and path.",
        request: { params: podcastAndEpisodeParam },
        responses: {
            200: { description: "Episode", ...contentJson(episodeDtoSchema) },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const UpdatePodcastEpisodeRoute = createOpenApiRoute(updatePodcastEpisode, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Episodes],
        summary: "Patch podcast episode by podcast id and episode id",
        description:
            "Omitted or null fields are unchanged. `approvalDecision` approves or rejects an episode held for approval, e.g. a split-off (RPP #1484); a held episode is made public only by approving it. " +
            "`additionalYouTube`, `expectedAdditionalYouTubeIds` and `promoteYouTubeId` follow the film keep-list (RPP #1526): existing entries by `youTubeId`, new entries from a YouTube url, omitted entries removed, `[]` clears. A stored id missing from `expectedAdditionalYouTubeIds` is 409 (`unexpectedAdditionalYouTubeIds`) and nothing is saved. GET returns `additionalYouTube`. " +
            "Post status: `posted` sets the flag; `tweeted` true → false deletes the tweet; `markUnTweeted: true` (RPP #1934) clears the tweeted state and the stored tweet post id WITHOUT calling X, for a tweet already deleted on X or when X's delete quota is exhausted; it is idempotent, wins over `tweeted: false`, and leaves Posted and Bluesky untouched. When the X delete did not happen the 202 body also carries `tweetDeleteFailure` (`TooManyRequests` or `Failed`) and `tweetPostId` (the id still stored); both are omitted otherwise.",
        request: { params: podcastIdAndEpisodeParam, body: jsonBody(episodeChangeRequestSchema) },
        responses: {
            202: { description: "Accepted", ...contentJson(episodeUpdateResponseSchema) },
            400: {
                description: "Invalid request, e.g. an invalid split-off review (`message` says why, RPP #1484); nothing applied",
                ...contentJson(errorSchema)
            },
            409: {
                description:
                    "Stored additional YouTube ids were not in expectedAdditionalYouTubeIds (`unexpectedAdditionalYouTubeIds`). The keep-list was not applied.",
                ...contentJson(staleAdditionalYouTubeConflictSchema)
            },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const DeletePodcastEpisodeRoute = createOpenApiRoute(deletePodcastEpisode, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Episodes],
        summary: "Delete podcast episode by podcast id and episode id",
        request: { params: podcastIdAndEpisodeParam },
        responses: {
            200: { description: "Deleted (empty body)" },
            400: { description: "Delete blocked when episode is tweeted", ...contentJson(episodeDeleteBlockedSchema) },
            409: { description: "Conflict" },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const PublishPodcastEpisodeRoute = createOpenApiRoute(publishPodcastEpisode, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Episodes],
        summary: "Publish podcast episode by podcast id and episode id",
        request: { params: podcastIdAndEpisodeParam, body: jsonBody(episodePublishRequestSchema) },
        responses: {
            200: { description: "Published", ...contentJson(episodePublishResponseSchema) },
            400: { description: "Publish outcome with failure details; `message` says why when the publish was refused (e.g. held for approval, RPP #1484)", ...contentJson(episodePublishResponseSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

/** Guid-only: podcast episodes, plus catalogue fallback until clients use kind publish routes. */
export const PublishEpisodeRoute = createOpenApiRoute(publishEpisode, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Episodes],
        summary: "Publish by guid (podcast episode, or catalogue fallback)",
        description:
            "Prefer `POST /film|newsreport|tvshowepisode/{id}/publish` for catalogue playables. " +
            "This path remains for podcast episodes and legacy guid-only clients.",
        request: { params: episodeIdParam, body: jsonBody(episodePublishRequestSchema) },
        responses: {
            200: { description: "Published", ...contentJson(episodePublishResponseSchema) },
            400: { description: "Publish outcome with failure details; `message` says why when the publish was refused (e.g. held for approval, RPP #1484)", ...contentJson(episodePublishResponseSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

const kindPublishResponses = {
    200: { description: "Published (command outcome; GET the kind resource after)", ...contentJson(episodePublishResponseSchema) },
    400: { description: "Publish outcome with failure details; `message` says why when the publish was refused (e.g. held for approval, RPP #1484)", ...contentJson(episodePublishResponseSchema) },
    ...serverErrorResponse,
    ...authResponses
} as const;

export const PublishFilmRoute = createOpenApiRoute(publishFilm, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Films],
        summary: "Publish film by id",
        description: "Proxies Azure `POST /film/{id}/publish`. Outcome DTO only — GET `/film/{id}` for the resource.",
        request: { params: idParam, body: jsonBody(episodePublishRequestSchema) },
        responses: kindPublishResponses
    }
});

export const PublishNewsReportRoute = createOpenApiRoute(publishNewsReport, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.NewsReports],
        summary: "Publish news report by id",
        description: "Proxies Azure `POST /newsreport/{id}/publish`. Outcome DTO only — GET `/newsreport/{id}` for the resource.",
        request: { params: idParam, body: jsonBody(episodePublishRequestSchema) },
        responses: kindPublishResponses
    }
});

export const PublishTvShowEpisodeRoute = createOpenApiRoute(publishTvShowEpisode, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.TvShows],
        summary: "Publish TV show episode by id",
        description: "Proxies Azure `POST /tvshowepisode/{id}/publish`. Outcome DTO only — GET `/tvshowepisode/{id}` for the resource.",
        request: { params: idParam, body: jsonBody(episodePublishRequestSchema) },
        responses: kindPublishResponses
    }
});

export const GetAwaitingApprovalRoute = createOpenApiRoute(getAwaitingApproval, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Episodes],
        summary: "List split-offs awaiting approval",
        description:
            "Curate query (RPP #1491). Episodes whose approval status is `AwaitingApproval` (a split-off held after a submit overwrite), newest release first. " +
            "A rejected or approved episode is not included. Each item is the curator episode read model; approve or reject it with PATCH `approvalDecision`.",
        responses: {
            200: { description: "Episodes awaiting approval", ...contentJson(episodeListResponseSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const GetOutgoingRoute = createOpenApiRoute(getOutgoing, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Episodes],
        summary: "Get outgoing episodes",
        responses: {
            200: { description: "Outgoing episodes", ...contentJson(episodeListResponseSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const TransferPodcastKindRoute = createOpenApiRoute(transferPodcastKind, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Podcasts],
        summary: "Enqueue a podcast → TV show / news organisation transfer (keeps guids)",
        description:
            "Curate command. Enqueues the transfer and returns 202 immediately with status Queued and statusPath. " +
            "Poll GET /podcast/:id/kind for Queued / Running / Completed / Failed / Incomplete. " +
            "409 AlreadyRunning when a fresh single-flight marker is held.",
        request: { params: idParam, body: jsonBody(podcastKindTransferRequestSchema) },
        responses: {
            202: {
                description: "Queued (command outcome; GET statusPath / GET /podcast/:id/kind)",
                ...contentJson(podcastKindTransferEnqueueResponseSchema)
            },
            400: { description: "Invalid target kind", ...contentJson(errorSchema) },
            409: {
                description: "Transfer already running for this podcast",
                ...contentJson(podcastKindTransferEnqueueResponseSchema)
            },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const GetPodcastKindTransferStatusRoute = createOpenApiRoute(getPodcastKindTransferStatus, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Podcasts],
        summary: "Get podcast kind-transfer job status",
        description:
            "Curate query. Returns Idle / Queued / Running / Completed / Failed / Incomplete for the latest " +
            "kind-transfer job (or Completed when the podcast is gone and a same-id TV/News parent exists).",
        request: { params: idParam },
        responses: {
            200: { description: "Job status", ...contentJson(podcastKindTransferJobStatusResponseSchema) },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const GetPodcastMergePreviewRoute = createOpenApiRoute(getPodcastMergePreview, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Podcasts],
        summary: "Preview merging one podcast into another (admin)",
        description:
            "Query (RPP #2036), a dry run: per source episode Move, Merge, Conflict or LeftBehind, and the settings that differ. Writes nothing.",
        request: {
            params: z.object({ targetId: z.string().uuid() }),
            query: z.object({ sourceId: z.string().uuid().describe("The podcast that would be merged away.") })
        },
        responses: {
            200: { description: "What the merge would do", ...contentJson(podcastMergePreviewResponseSchema) },
            400: { description: "Bad `sourceId`, the same podcast, or a removed podcast", ...contentJson(errorSchema) },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const PostPodcastMergeRoute = createOpenApiRoute(postPodcastMerge, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Podcasts],
        summary: "Merge one podcast into another (admin)",
        description:
            "Command (RPP #2180). Queues merging `sourceId` into `targetId`; read the state at `statusPath`.",
        request: {
            params: z.object({ targetId: z.string().uuid() }),
            body: contentJson(podcastMergeRequestSchema)
        },
        responses: {
            202: { description: "Queued", ...contentJson(podcastMergeAcceptedResponseSchema) },
            400: { description: "Missing or bad `sourceId`, the same podcast, or a removed podcast", ...contentJson(errorSchema) },
            409: { description: "Conflicting episodes, or a merge or kind transfer holds a podcast", ...contentJson(errorSchema) },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const GetPodcastMergeStatusRoute = createOpenApiRoute(getPodcastMergeStatus, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Podcasts],
        summary: "State of a podcast merge (admin)",
        description: "Query (RPP #2180). The merge job's state and counts.",
        request: {
            params: z.object({ targetId: z.string().uuid(), mergeId: z.string().uuid() })
        },
        responses: {
            200: { description: "Merge state", ...contentJson(podcastMergeStatusResponseSchema) },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const GetEpisodeFilmCandidatesRoute = createOpenApiRoute(getEpisodeFilmCandidates, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Films],
        summary: "Existing films ranked for an episode",
        description:
            "Query (RPP #2058). Films ranked for one podcast episode, best first. Writes nothing.",
        request: {
            params: z.object({ podcastId: z.string().uuid(), episodeId: z.string().uuid() }),
            query: z.object({
                q: z.string().optional().describe("Typed text, or a film, IMDb or TMDB id or page address. Blank searches with the episode's title."),
                limit: z.string().optional().describe("Films returned: default 10, at most 200.")
            })
        },
        responses: {
            200: { description: "The ranked films; `total` counts every match", ...contentJson(filmCandidatesResponseSchema) },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const CreateFilmRoute = createOpenApiRoute(createFilm, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Films],
        summary: "Create an empty film from a TMDB / IMDb identity or a title",
        description:
            "Curator command (RPP #1413). Creates a film with no services, trailers or episode, so a trailer-only upload can then attach to it " +
            "(`POST /episode/{podcastId}/{episodeId}/trailer` with `filmId`). Give `tmdbId` and/or `imdbId`, or a `title` to look up. " +
            "Release, description, runtime, image, publisher and alternative titles are filled from the identity; a field sent is kept. " +
            "IMDb-only creation: an `imdbId` sent alone that TMDB does not have takes its title and year from IMDb, and the film gets no TMDB id (RPP #2118). " +
            "Responds 202 `{ filmId, name }` (a command outcome: GET /film/:id for the film). " +
            "A title with no ids that matches ambiguously returns 200 with `identityDecision` and nothing written; re-POST with `identityDecision` = select / continue / cancel (and `selectedIdentityKey`). " +
            "`continue` is the opt-in to a film with no identity; without it a title that finds no identity is a 404. " +
            "A film that already has the TMDB or IMDb id, or the name (case-insensitive), is a 409 carrying that film's `filmId`, so a re-send is safe and writes nothing. " +
            "If the search push fails after the film is saved, the film is kept and the response is a 500 with `failureIndexing: true` and the `filmId`.",
        request: { body: jsonBody(filmCreateRequestSchema) },
        responses: {
            202: { description: "Created (command outcome; GET /film/:id for the film)", ...contentJson(filmCreateResponseSchema) },
            200: { description: "Identity decision required or cancelled (nothing written)", ...contentJson(filmCreateResponseSchema) },
            400: { description: "No ids or title, a bad id, tmdbId and imdbId for different films, an imdbId sent alone that IMDb lists as something that is not a film, or a name containing '/'", ...contentJson(errorSchema) },
            404: { description: "No film for the id (no TMDB movie and, for an imdbId sent alone, nothing on IMDb either; with both ids, no TMDB movie for the IMDb id), or no identity found for a title without identityDecision continue", ...contentJson(errorSchema) },
            409: { description: "A film already has the TMDB or IMDb id or the name (filmId names it; no filmId when the winner of a create race was deleted: send again), or a live film/{name} redirect blocks creating the film (redirectKey, redirectTarget; retryable: true when the redirect store could not be read, nothing written)", ...contentJson(filmCreateResponseSchema) },
            500: { description: "Server error: `error` carries the message; with `failureIndexing: true` the film was created but the search push failed (`filmId` names the kept film)", ...contentJson(filmCreateResponseSchema) },
            503: { description: "TMDB could not be read for an imdbId sent alone: retryable: true, nothing written, send the request again shortly", ...contentJson(filmCreateResponseSchema) },
            ...authResponses
        }
    }
});

export const MoveEpisodeToFilmRoute = createOpenApiRoute(moveEpisodeToFilm, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Films],
        summary: "Move one podcast episode into a new film (keeps the guid)",
        description:
            "Curator command. Maps the episode with the catalogue migrator's film mapping (services, subjects, posted/tweeted/Bluesky state), " +
            "saves the film under the episode guid, swaps the search document to contentKind Film, then deletes the episode row. " +
            "The source podcast is kept. The short link is unchanged; old /podcast/{name}/{id} links redirect to /film/{name}/{shortId}. " +
            "A failed search swap keeps the episode row; re-sending the request resumes. " +
            "Ambiguous IMDb/TMDB returns 200 with identityDecision (nothing written); re-POST with identityDecision=select and selectedIdentityKey (or continue/cancel), same as URL-submit. " +
            "With filmId (RPP #1522 / #1411) the episode is merged into that existing film instead: its missing links and subjects are added to the film, a different YouTube upload becomes an additional YouTube link, the episode leaves search and is deleted, and its short link redirects to the film.",
        request: { params: podcastIdAndEpisodeParam, body: jsonBody(podcastEpisodeFilmMoveRequestSchema) },
        responses: {
            202: { description: "Moved, or merged into the existing film when filmId is set (command outcome; GET /film/:id for the film)", ...contentJson(episodeFilmMoveResponseSchema) },
            200: { description: "Identity decision required or cancelled (nothing written)", ...contentJson(episodeFilmMoveResponseSchema) },
            400: { description: "Title contains '/', or the episode is removed; with filmId also a removed film, the episode's own id, or an episode with no links", ...contentJson(errorSchema) },
            409: { description: "Another film already has the name; with filmId, the film already has a different Spotify, Apple or other non-YouTube link for one of the episode's services (filmId names it), or a live film/{name} redirect blocks creating the film (redirectKey, redirectTarget; retryable: true when the redirect store could not be read, nothing written)", ...contentJson(episodeFilmMoveResponseSchema) },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const MoveEpisodeToPodcastRoute = createOpenApiRoute(moveEpisodeToPodcast, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Episodes],
        summary: "Move one podcast episode into another podcast (keeps the guid / shortId)",
        description:
            "Admin only (RPP #1670). Re-parents the episode under the target podcast (same episode id), uploads search with the new series name, " +
            "deletes the source partition row, and rewrites the short-link KV value to `/podcast/{newName}/{shortId}`. " +
            "Neither podcast's YouTube / Spotify / Apple show ids or FileKey are changed. " +
            "Body is exactly one of `targetPodcastId` or `targetPodcastName` (name is podcasts only; ambiguous name is 409). " +
            "A failed search step keeps the source row when still present (`failureIndexing`); re-sending resumes. " +
            "CQRS: the 202 body is a command outcome — GET the episode under the target podcast for the read model.",
        request: { params: podcastIdAndEpisodeParam, body: jsonBody(episodePodcastMoveRequestSchema) },
        responses: {
            202: {
                description: "Moved (command outcome; GET the episode under the target podcast). `sitePath` is the canonical /podcast/… path.",
                ...contentJson(episodePodcastMoveResponseSchema)
            },
            400: {
                description: "Not exactly one of targetPodcastId / targetPodcastName, '/' in the name, same podcast, removed target, or removed/held episode",
                ...contentJson(errorSchema)
            },
            409: {
                description: "Several podcasts share the target name (pick by id)",
                ...contentJson(episodePodcastMoveResponseSchema)
            },
            500: {
                description: "Search upload failed (`failureIndexing: true`); re-send resumes",
                ...contentJson(episodePodcastMoveResponseSchema)
            },
            ...notFoundResponse,
            ...authResponses
        }
    }
});

export const MergeEpisodeRoute = createOpenApiRoute(mergeEpisode, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Episodes],
        summary: "Merge duplicate podcast episodes into one target",
        description:
            "Curator command (RPP #1471). Merges one or more same-podcast source episodes into the path target via service-link move. " +
            "Hard service-link conflicts are 409. Search upsert of the target then search-delete/hard-delete of sources; a failed search step keeps sources (`failureIndexing`) and a re-send resumes. " +
            "CQRS: the 202 body is a command outcome only — GET the target episode for the read model.",
        request: { params: podcastIdAndEpisodeParam, body: jsonBody(episodeMergeRequestSchema) },
        responses: {
            202: { description: "Merged (command outcome; GET the target episode). `mergedSourceEpisodeIds` lists retired sources.", ...contentJson(episodeMergeResponseSchema) },
            400: { description: "Missing/empty sourceEpisodeIds, held/removed target or source, or sources not in the same podcast", ...contentJson(errorSchema) },
            409: { description: "A source and the target (or accumulated planned target) both have a conflicting Spotify, Apple, YouTube or other link", ...contentJson(episodeMergeResponseSchema) },
            500: { description: "Search upsert/delete failed (`failureIndexing: true`); sources kept, re-send resumes. `mergedSourceEpisodeIds` omitted.", ...contentJson(episodeMergeResponseSchema) },
            ...notFoundResponse,
            ...authResponses
        }
    }
});

export const AttachEpisodeAsTvShowTrailerRoute = createOpenApiRoute(attachEpisodeAsTvShowTrailer, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.TvShows],
        summary: "Attach one podcast episode to a TV show as a trailer (optionally creating the show)",
        description:
            "Curator command (RPP #1412). Adds a trailer (id = episode guid) to the TV show, deletes the episode's search document, then deletes the episode row. " +
            "TV shows have no search document, so nothing else is pushed. The source podcast is kept. The episode's short link is pointed at /tv/{name}. " +
            "Body is `tvShowId`, or `createShow` with `tvShowName` (and optional `publisher`); giving both is a 400. " +
            "A failed search step keeps the episode row (`failureIndexing`); re-sending resumes without adding the trailer twice. " +
            "With `createShow`, the trailer goes to the show with that name (case-insensitive); when no show has it, one is created first holding the trailer. " +
            "Every episode check runs before the show is created. The 202 body is a command outcome: GET /tvshow/{id} for the show.",
        request: { params: podcastIdAndEpisodeParam, body: jsonBody(episodeTvShowTrailerAttachRequestSchema) },
        responses: {
            202: { description: "Attached (command outcome; GET /tvshow/:id for the show). showCreated is true when createShow created it.", ...contentJson(episodeTvShowTrailerAttachResponseSchema) },
            400: { description: "Missing tvShowId (or tvShowName with createShow), both tvShowId and createShow, an invalid show name, removed episode or show, or the episode has no link", ...contentJson(errorSchema) },
            409: {
                description:
                    "The episode is already a trailer of another show, or another attach of it is in progress (body tvShowId is that show; re-send to it to resume an interrupted attach), " +
                    "several shows have the name, the episode id is already a TV episode or a film, or a live tv/{name} redirect blocks creating the show (redirectKey, redirectTarget; retryable: true when the redirect store could not be read, nothing written).",
                ...contentJson(episodeTvShowTrailerAttachResponseSchema)
            },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const AttachEpisodeAsTrailerRoute = createOpenApiRoute(attachEpisodeAsTrailer, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Films],
        summary: "Attach one podcast episode to a film as a trailer (optionally creating the film)",
        description:
            "Curator command. Adds a trailer (id = episode guid; YouTube link first, otherwise a video link, otherwise an audio link) to the film, " +
            "pushes the film's search document (its `trailers` list), deletes the episode's search document, then deletes the episode row. " +
            "The source podcast is kept. The episode's short link is pointed at /film/{name}/{shortId}. " +
            "A failed search step keeps the episode row; re-sending resumes without adding the trailer twice. " +
            "With `createFilm` and `filmName` instead of `filmId`, the trailer goes to the film with that name (case-insensitive); when no film has it, " +
            "a film is created first with no release, services or video (an unreleased film), after the same IMDb/TMDB identity check as Move to film. " +
            "Every episode check runs before the film is created, and a re-send finds the film by its trailer or name, so it is never created twice.",
        request: { params: podcastIdAndEpisodeParam, body: jsonBody(episodeTrailerAttachRequestSchema) },
        responses: {
            200: {
                description:
                    "createFilm only: the new film's identity is ambiguous (identityDecision) or the prompt was cancelled (cancelled). Nothing was written.",
                ...contentJson(episodeTrailerAttachResponseSchema)
            },
            202: { description: "Attached (command outcome; GET /film/:id for the film). filmCreated is true when createFilm created it.", ...contentJson(episodeTrailerAttachResponseSchema) },
            400: { description: "Missing filmId (or filmName with createFilm), both filmId and createFilm, an invalid film name, removed episode or film, or the episode has no link", ...contentJson(errorSchema) },
            409: {
                description:
                    "The episode is already a trailer of another film (body filmId is that film; re-send to it to resume an interrupted attach), " +
                    "or, with createFilm, more than one film has the name or the film first created under that name has since been renamed " +
                    "(body filmId is one of those films, not a film to resume; attach by id instead), " +
                    "or, with createFilm, a live film/{name} redirect blocks creating the film (redirectKey, redirectTarget; retryable: true when the redirect store could not be read, nothing written).",
                ...contentJson(episodeTrailerAttachResponseSchema)
            },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});


export const AttachEpisodeYouTubeAlternateRoute = createOpenApiRoute(attachEpisodeYouTubeAlternate, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Episodes],
        summary: "Attach one podcast episode as an additional YouTube upload on an existing catalogue item",
        description:
            "Curator command (RPP #1411). Body `{ targetKind, targetId }` where targetKind is Film, NewsReport, " +
            "TvShowEpisode or Episode. The episode's YouTube upload (and any other non-conflicting service links) " +
            "is added to that item; a different YouTube becomes an additionalYouTube entry. The episode then leaves " +
            "search and is deleted, and its short link redirects to the owning item. A Film target is the same merge " +
            "as POST /episode/:podcastId/:episodeId/film with filmId. A failed search step keeps the episode row; re-sending resumes.",
        request: { params: podcastIdAndEpisodeParam, body: jsonBody(episodeYouTubeAlternateAttachRequestSchema) },
        responses: {
            202: { description: "Attached (command outcome; GET the target item for the resource)", ...contentJson(episodeYouTubeAlternateAttachResponseSchema) },
            400: { description: "Missing or invalid targetKind/targetId, a removed or held-for-approval episode, a removed target, no YouTube upload, or attaching an episode to itself", ...contentJson(errorSchema) },
            409: { description: "The target already has a different Spotify, Apple or other non-YouTube link for one of the episode's services", ...contentJson(episodeYouTubeAlternateAttachResponseSchema) },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const UndoEpisodeAttachRoute = createOpenApiRoute(undoEpisodeAttach, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Episodes],
        summary: "Undo one episode-to-catalogue attach (restore the podcast episode)",
        description:
            "Admin command (RPP #1876). Body `{ attachKind, targetKind, targetId, episode }` where `episode` is the " +
            "episode's raw row from the pre-apply downloader dump (episode/<id>.json), forwarded to Azure untouched. " +
            "Restores the row and removes that attach (alternate or trailer) from the target. Returns a 202 outcome, " +
            "never the episode: GET it afterwards. 409 carries a `reason` (AlreadyRestored, NotAttached, Mismatch, " +
            "IdentityInUse, HeldByAnother); a 500 with `failureIndexing` keeps the row and a re-send resumes.",
        request: { params: podcastIdAndEpisodeParam, body: jsonBody(episodeUndoAttachRequestSchema) },
        responses: {
            202: { description: "Undone or resumed (command outcome)", ...contentJson(episodeUndoAttachResponseSchema) },
            400: { description: "Invalid body, route ids differ from the row, or a removed row or target", ...contentJson(errorSchema) },
            409: { description: "Refused with a reason: AlreadyRestored, NotAttached, Mismatch, IdentityInUse or HeldByAnother", ...contentJson(episodeUndoAttachResponseSchema) },
            500: { description: "A step failed (failureIndexing when search failed); the row is kept and a re-send resumes", ...contentJson(episodeUndoAttachResponseSchema) },
            ...notFoundResponse,
            ...authResponses
        }
    }
});

export const MoveEpisodeToTvShowRoute = createOpenApiRoute(moveEpisodeToTvShow, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.TvShows],
        summary: "Move one podcast episode into a TV show (keeps the guid)",
        description:
            "Curator command. Target is exactly one of tvShowId or tvShowName (case-insensitive); createShow with tvShowName creates the show " +
            "(fresh id, publisher, no indexing) when no show has the name, otherwise joins it. Maps the episode with the catalogue migrator's " +
            "TV episode mapping (services, subjects, posted/tweeted/Bluesky state), saves the TV episode under the episode guid, swaps the search " +
            "document to contentKind TvShowEpisode, re-reads, then deletes the episode row. The source podcast is kept. The show's latestReleased " +
            "is raised and the episode's short link is pointed at /tv/{name}/{shortId}. A failed step keeps the episode row; re-sending resumes.",
        request: { params: podcastIdAndEpisodeParam, body: jsonBody(episodeTvShowMoveRequestSchema) },
        responses: {
            202: { description: "Moved (command outcome; GET /tvshow/:id for the show)", ...contentJson(episodeTvShowMoveResponseSchema) },
            400: { description: "Not exactly one of tvShowId / tvShowName, createShow or publisher misused, '/' in the name, or a removed episode or show", ...contentJson(errorSchema) },
            409: { description: "Several shows have the name, the episode id is already a TV episode of another show or a film, or a live tv/{name} redirect blocks creating the show (redirectKey, redirectTarget; retryable: true when the redirect store could not be read, nothing written)", ...contentJson(episodeTvShowMoveResponseSchema) },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

const newsMoveOutcomeOrError = z.union([episodeNewsMoveResponseSchema, errorSchema]);
const newsMoveDescription =
    "The target is exactly one of newsOrganisationId or newsOrganisationName (case-insensitive; only news organisations are matched). " +
    "createOrganisation with newsOrganisationName creates the organisation (fresh id, new news- file key, publisher, news creation indexing " +
    "defaults, no YouTube / Spotify / Apple ids copied, latestReleased from the moved reports) when none has the name, otherwise joins it without " +
    "changing its publisher. Each episode is mapped to a news report under the same guid (services, subjects, posted/tweeted/Bluesky state). " +
    "Length-derived Ignored is cleared, as the kind transfer does; a manual ignore is kept. Unlike the TV and film moves, a removed episode can " +
    "be moved: its removed flag is kept and its search document is deleted. Every other search document is swapped to contentKind NewsReport, " +
    "then only the moved episode rows are deleted. After that, an existing organisation's latestReleased is raised and the moved episodes' " +
    "short links are deleted (both best effort, neither fails the 202; the shortener falls back to search). An id deleted by someone else " +
    "during the move already has its report and is listed in movedEpisodeIds. " +
    "Not a kind transfer: the podcast, its other episodes, its Spotify / Apple / YouTube show ids and file key are kept, even when no episodes remain. " +
    "A 404 or 409 refuses the whole request before anything is written. A failed step returns 500 with the source episodes kept; re-sending resumes.";
const newsMoveResponses = {
    202: { description: "Moved (command outcome; GET /newsorganisation/:id for the organisation)", ...contentJson(episodeNewsMoveResponseSchema) },
    400: { description: "Invalid body (not exactly one of newsOrganisationId / newsOrganisationName, createOrganisation or publisher misused, '/' in the name, more than 500 episodeIds, or an empty guid 00000000-0000-0000-0000-000000000000 in episodeIds) or a removed organisation", ...contentJson(errorSchema) },
    404: { description: "Podcast or news organisation not found (a name without createOrganisation never creates one), or an id that is not an episode of the podcast (notFoundEpisodeIds)", ...contentJson(newsMoveOutcomeOrError) },
    409: { description: "Several news organisations have the name, an id is already a TV episode, a film or a news report of another organisation (conflictEpisodeIds), or a live news/{name} redirect blocks creating the organisation (redirectKey, redirectTarget; retryable: true when the redirect store could not be read, nothing written)", ...contentJson(episodeNewsMoveResponseSchema) },
    500: { description: "Move did not finish (failureIndexing on a search swap failure); source episodes kept, re-send resumes", ...contentJson(newsMoveOutcomeOrError) },
    ...authResponses
};

export const MoveEpisodeToNewsRoute = createOpenApiRoute(moveEpisodeToNews, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.NewsReports],
        summary: "Move one podcast episode into a news organisation as a news report (keeps the guid)",
        description: "Curator command (RPP #1388). " + newsMoveDescription,
        request: { params: podcastIdAndEpisodeParam, body: jsonBody(episodeNewsMoveRequestSchema) },
        responses: newsMoveResponses
    }
});

export const MovePodcastEpisodesToNewsRoute = createOpenApiRoute(movePodcastEpisodesToNews, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.NewsReports],
        summary: "Move the listed episodes of a podcast into a news organisation as news reports (keeps the guids)",
        description:
            "Curator command (RPP #1388). Batch form of POST /episode/:podcastId/:episodeId/news: episodeIds (1-500) plus the same organisation " +
            "fields; the organisation is created or resolved once and only the listed ids move. episodeId is not set on the outcome. " +
            newsMoveDescription,
        request: { params: idParam, body: jsonBody(podcastNewsMoveRequestSchema) },
        responses: newsMoveResponses
    }
});

const newsReportMoveDescription =
    "The news organisation is never changed or deleted, even when no reports remain; when the move took its last report the outcome carries " +
    "emptiedNewsOrganisationId so the client can offer to retire it (PATCH /newsorganisation/:id with removed: true, curate). " +
    "A removed news report is refused (400). The search document is swapped under the same guid before the report row is deleted, and " +
    "the report's short link is deleted afterwards (best effort; the shortener falls back to search). A failed step returns 500 with the " +
    "report kept; re-sending resumes (an interrupted move reuses the TV episode or film, a completed one is accepted again, without emptiedNewsOrganisationId, so a client must not rely on the retire prompt on a retry).";

export const MoveNewsReportToTvShowRoute = createOpenApiRoute(moveNewsReportToTvShow, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.TvShows],
        summary: "Move one news report into a TV show (keeps the guid)",
        description:
            "Curator command (RPP #1368). Same body, rules and outcome as POST /episode/:podcastId/:episodeId/tvshow: target is exactly one of " +
            "tvShowId or tvShowName (case-insensitive); createShow with tvShowName creates the show (fresh id, publisher, no indexing) when no " +
            "show has the name, otherwise joins it. The report is saved as a TV episode under the report guid (services, subjects, " +
            "posted/tweeted/Bluesky state), the search document is swapped to contentKind TvShowEpisode, the show and TV episode are re-read, " +
            "then the report row is deleted and the show's latestReleased is raised. episodeId on the outcome is the report guid. " +
            newsReportMoveDescription,
        request: { params: idParam, body: jsonBody(episodeTvShowMoveRequestSchema) },
        responses: {
            202: { description: "Moved (command outcome; GET /tvshow/:id for the show)", ...contentJson(episodeTvShowMoveResponseSchema) },
            400: { description: "Not exactly one of tvShowId / tvShowName, createShow or publisher misused, '/' in the name, or a removed report or show", ...contentJson(errorSchema) },
            404: { description: "News report or TV show not found (a name without createShow never creates a show)", ...contentJson(errorSchema) },
            409: { description: "Several shows have the name, the report id is already a TV episode of another show or a film, or a live tv/{name} redirect blocks creating the show (redirectKey, redirectTarget; retryable: true when the redirect store could not be read, nothing written)", ...contentJson(episodeTvShowMoveResponseSchema) },
            500: { description: "Move did not finish (failureIndexing on a search swap failure); report kept, re-send resumes", ...contentJson(z.union([episodeTvShowMoveResponseSchema, errorSchema])) },
            ...authResponses
        }
    }
});

export const MoveNewsReportToFilmRoute = createOpenApiRoute(moveNewsReportToFilm, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Films],
        summary: "Move one news report into a new film (keeps the guid)",
        description:
            "Curator command (RPP #1368). Same body, rules and outcome as POST /episode/:podcastId/:episodeId/film: the film is named from title " +
            "(else the report title), takes the report's services, subjects and posted/tweeted/Bluesky state and the news organisation's " +
            "publisher fields, is saved under the report guid, its search document is swapped to contentKind Film and re-read, then the report " +
            "row is deleted. Ambiguous IMDb/TMDB returns 200 with identityDecision (nothing written); re-POST with identityDecision=select and " +
            "selectedIdentityKey (or continue/cancel). " +
            newsReportMoveDescription,
        request: { params: idParam, body: jsonBody(episodeFilmMoveRequestSchema) },
        responses: {
            202: { description: "Moved (command outcome; GET /film/:id for the film)", ...contentJson(episodeFilmMoveResponseSchema) },
            200: { description: "Identity decision required or cancelled (nothing written)", ...contentJson(episodeFilmMoveResponseSchema) },
            400: { description: "Film name blank or containing '/', or a removed report", ...contentJson(errorSchema) },
            404: { description: "News report not found", ...contentJson(errorSchema) },
            409: { description: "Another film already has the name, the report id is already a TV episode, or a live film/{name} redirect blocks creating the film (redirectKey, redirectTarget; retryable: true when the redirect store could not be read, nothing written)", ...contentJson(episodeFilmMoveResponseSchema) },
            500: { description: "Move did not finish (failureIndexing on a search swap failure); report kept, re-send resumes", ...contentJson(z.union([episodeFilmMoveResponseSchema, errorSchema])) },
            ...authResponses
        }
    }
});

export const UpdatePodcastRoute = createOpenApiRoute(updatePodcast, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Podcasts],
        summary: "Patch podcast by id",
        description:
            "`carriesFilms` (RPP #1872), omitted or null leaves it unchanged: `true` marks the podcast as carrying films, so discovery offers an existing film on an exact title match for results held by this podcast (suggestion only); `false` clears it. GET reports `carriesFilms` only while true. `declinedFilmIds` (RPP #1938) replaces the list of films never offered to this podcast; `[]` clears it, omitted or null leaves it unchanged.",
        request: { params: idParam, body: jsonBody(podcastChangeRequestSchema) },
        responses: {
            202: { description: "Accepted (empty or indexing failure fields)" },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const IndexPodcastByNameRoute = createOpenApiRoute(indexPodcastByName, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Podcasts],
        summary: "Reindex podcast by name",
        description:
            "Curate only. Proxies to Azure `POST /api/podcast/index/{name}` with the short hub Index lookback. " +
            "For curator cold-start / full catalogue walk use `POST /podcast/index/{name}/backlog`. " +
            "409 means indexing is already running; 504 means the on-demand time budget cut the walk off (TimedOut).",
        request: {
            params: nameParam
        },
        responses: {
            200: { description: "Indexed", ...contentJson(indexPodcastResponseSchema) },
            400: { description: "Bad request", ...contentJson(indexPodcastResponseSchema) },
            409: {
                description: "A curator index is already running for this podcast (`indexingInProgress`)",
                ...contentJson(podcastIndexBusySchema)
            },
            504: {
                description: "The on-demand time budget cut the index off (`TimedOut`). Not a fault: try again later",
                ...contentJson(catalogueIndexTimedOutSchema)
            },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const IndexPodcastBacklogByNameRoute = createOpenApiRoute(indexPodcastBacklogByName, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Podcasts],
        summary: "Reindex podcast by name (backlog / cold-start)",
        description:
            "Admin only (a full walk spends provider quota; RPP #1433). Proxies to Azure `POST /api/podcast/index/{name}/backlog` so Azure clears the two-day hub Index lookback " +
            "and walks the full catalogue (RPP #1328 / #1310; Api #245). " +
            "Optional body `{ requirePreview: true }` confirms a kept preview hand-off (RPP #1660 / Api #341); empty/`{}` walks without requiring a preview. " +
            "Default short lookback remains `POST /podcast/index/{name}`. " +
            "409 is either `indexingInProgress` (lease held) or `previewExpired` (requirePreview confirm with no live hand-off — count again); " +
            "504 means the on-demand time budget cut the walk off (TimedOut). " +
            "RPP #1668: the confirm is a durable background job. Send `Prefer: respond-async` (forwarded to Azure; the Worker never adds it) " +
            "to get 202 `{ jobId, statusPath }` and poll `GET /podcast/index/{name}/backlog/status`. Without that header, RPP's temporary sync shim " +
            "(RPP #1842 / #1858) may still answer 200 with the old body for a small previewed backlog.",
        request: {
            params: nameParam,
            body: optionalJsonBody(indexPodcastBacklogRequestSchema)
        },
        responses: {
            200: { description: "Indexed synchronously (RPP's temporary shim only, no `Prefer: respond-async`)", ...contentJson(indexPodcastResponseSchema) },
            202: { description: "Accepted: a durable backlog-confirm job was queued; poll `statusPath`", ...contentJson(indexPodcastBacklogAcceptedResponseSchema) },
            400: { description: "Bad request", ...contentJson(indexPodcastResponseSchema) },
            409: {
                description:
                    "`indexingInProgress` (another index holds the lease) or `previewExpired` (requirePreview confirm found no live hand-off; count the backlog again)",
                ...contentJson(podcastIndexConflictSchema)
            },
            504: {
                description: "The on-demand time budget cut the index off (`TimedOut`). Not a fault: try again later",
                ...contentJson(catalogueIndexTimedOutSchema)
            },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const GetPodcastBacklogStatusByNameRoute = createOpenApiRoute(getPodcastBacklogStatusByName, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Podcasts],
        summary: "Poll the backlog confirm job status",
        description:
            "Admin only (same gate as the confirm). A query: proxies to Azure `GET /api/podcast/index/{name}/backlog/status` and returns the " +
            "job read model unchanged (`Idle`, `Queued`, `Running`, `Completed`, `Failed` with progress counts). Never cached (RPP #1668 / Api #388).",
        request: {
            params: nameParam
        },
        responses: {
            200: { description: "Job status", ...contentJson(indexPodcastBacklogJobStatusResponseSchema) },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const PreviewPodcastBacklogByNameRoute = createOpenApiRoute(previewPodcastBacklogByName, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Podcasts],
        summary: "Preview a podcast backlog index (episode count)",
        description:
            "Admin only. A query: proxies to Azure `GET /api/podcast/index/{name}/backlog/preview`, which counts the episodes " +
            "`POST /podcast/index/{name}/backlog` would ingest (short-episode, catalogue-owned URL and elimination rules applied) " +
            "without saving anything or taking an index lease. When a hand-off is kept, the body includes `previewExpiresUtc` and a freshness `message` " +
            "(confirm with `{ requirePreview: true }` within that window; RPP #1660). Enrichment is not run, so the count is an estimate. " +
            "504 means the on-demand time budget cut the dry run off (TimedOut). Never cached (RPP #1433).",
        request: {
            params: nameParam
        },
        responses: {
            200: { description: "Dry-run counts", ...contentJson(indexPodcastBacklogPreviewResponseSchema) },
            400: { description: "The podcast would not be indexed (removed or not auto-indexed)", ...contentJson(indexPodcastResponseSchema) },
            504: {
                description: "The on-demand time budget cut the dry run off (`TimedOut`). Not a fault: try again later",
                ...contentJson(catalogueIndexTimedOutSchema)
            },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const GetSubjectByNameRoute = createOpenApiRoute(getSubjectByName, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Subjects],
        summary: "Get subject by name",
        request: { params: nameParam },
        responses: {
            200: { description: "Subject", ...contentJson(subjectDtoSchema) },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const UpdateSubjectRoute = createOpenApiRoute(updateSubject, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Subjects],
        summary: "Patch subject by id",
        request: { params: idParam, body: jsonBody(subjectChangeRequestSchema) },
        responses: {
            202: { description: "Accepted (empty body)" },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const CreateSubjectRoute = createOpenApiRoute(createSubject, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Subjects],
        summary: "Create subject",
        request: { body: jsonBody(subjectChangeRequestSchema) },
        responses: {
            202: { description: "Subject created (empty body)" },
            400: { description: "Validation error", ...contentJson(errorSchema) },
            409: { description: "Conflict", ...contentJson(errorSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const CatalogueIdentityLookupRoute = createOpenApiRoute(catalogueIdentityLookup, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.Metadata],
		summary: "Look up catalogue identity ids (edit-time)",
		description:
			"Best-effort IMDb / TMDB / TheTVDB probe for Film, TvShow, or TvShowEpisode. Does not write Cosmos — " +
			"the curator applies returned ids to the form, then saves. Ambiguous matches return candidates with " +
			"optional pageUrl, thumbnailUrl, and description for a picker; send identityDecision=select with selectedIdentityKey to resolve. " +
			"A Film may instead send one of imdbId or tmdbId with no title: the answer carries the film's title and ids.",
		request: { body: jsonBody(catalogueIdentityLookupRequestSchema) },
		responses: {
			200: { description: "Matched, Ambiguous, or NoMatch", ...contentJson(catalogueIdentityLookupResponseSchema) },
			400: { description: "Invalid kind/title, both ids, or a malformed id", ...contentJson(errorSchema) },
			503: { description: "TMDB could not be read on a lookup by id (not a NoMatch); retryable", ...contentJson(catalogueIdentityLookupRetryableSchema) },
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const GetDiscoveryReportsRoute = createOpenApiRoute(getDiscoveryReports, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Discovery],
        summary: "Get discovery curation reports",
        responses: {
            200: { description: "Discovery reports", ...contentJson(discoveryCurationResponseSchema) },
            400: { description: "Bad request", ...contentJson(errorSchema) },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

const discoveryResultIdParam = z.object({ resultId: z.string().uuid() });

export const BanDiscoveryChannelRoute = createOpenApiRoute(banDiscoveryChannel, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Discovery],
        summary: "Remove the podcast behind a discovery result",
        description: "Requires `curate`. An existing podcast is set removed. Otherwise a minimal podcast is created from the result's YouTube channel, Spotify show, Apple podcast id, and show name, with removed set. The response is 202 with an empty body. The client then GETs /discovery-curation and GET /podcast/{id}.",
        request: { params: discoveryResultIdParam },
        responses: {
            202: { description: "Accepted (empty body)" },
            400: { description: "The result has no channel id or show name", ...contentJson(errorSchema) },
            409: { description: "More than one podcast matches, or a news organisation or TV show already owns the channel", ...contentJson(errorSchema) },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

const discoveryHoldIdParam = z.object({ id: z.string().uuid().describe("The hold id: the discovery result id.") });

export const GetDiscoveryFilmCandidatesRoute = createOpenApiRoute(getDiscoveryFilmCandidates, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Discovery],
        summary: "Existing films ranked for a discovery result",
        description:
            "Requires `curate`. Query (RPP #2058). Films ranked for one result in the discovery queue, best first. Writes nothing. " +
            "`carriesFilms` says whether the curator is asked about a film; when it is false and `q` is blank the list is empty. Not cached.",
        request: {
            params: z.object({ resultId: z.string().uuid() }),
            query: z.object({
                q: z.string().optional().describe("Typed text, or a film, IMDb or TMDB id or page address. Blank searches with the result's title."),
                limit: z.string().optional().describe("Films returned: default 10, at most 200.")
            })
        },
        responses: {
            200: { description: "The ranked films; `total` counts every match", ...contentJson(discoveryFilmCandidatesResponseSchema) },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const GetDiscoveryIdentityHoldsRoute = createOpenApiRoute(getDiscoveryIdentityHolds, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Discovery],
        summary: "List open discovery identity holds",
        description: "Requires `curate`. Query: open holds oldest first and `count` (the Discovery tab badge). A hold is an ambiguous shared-channel YouTube video waiting for a curator's podcast choice (RPP #1703). Not cached.",
        responses: {
            200: { description: "Open holds", ...contentJson(discoveryIdentityHoldsResponseSchema) },
            400: { description: "Bad request", ...contentJson(errorSchema) },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const ResolveDiscoveryIdentityHoldRoute = createOpenApiRoute(resolveDiscoveryIdentityHold, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Discovery],
        summary: "Resolve a discovery identity hold with a podcast choice",
        description: "Requires `curate`. Re-submits the held result with the chosen candidate podcast, then closes the hold. Command: 202 with an empty body; the client GETs /discovery-curation/holds again (a resolved hold has left the list). Azure answers 403 to a caller who also holds `curate:supervised` (a supervisor must resolve); the Worker forwards it. 400 the podcast is not a candidate, 404 unknown hold, 409 the hold was closed the other way, a different podcast was already chosen, or the report is not processed, 500 the ingest failed (the hold stays open, retry). Repeating the same choice is 202.",
        request: { params: discoveryHoldIdParam, body: jsonBody(discoveryIdentityHoldResolveRequestSchema) },
        responses: {
            202: { description: "Accepted (empty body)" },
            400: { description: "The podcast is not one of the hold's candidates", ...contentJson(errorSchema) },
            409: { description: "Hold closed the other way, a different podcast already chosen, or report not processed", ...contentJson(errorSchema) },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const DismissDiscoveryIdentityHoldRoute = createOpenApiRoute(dismissDiscoveryIdentityHold, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Discovery],
        summary: "Dismiss a discovery identity hold",
        description: "Requires `curate`. Closes the hold without ingesting. Command: 202 with an empty body; the client GETs /discovery-curation/holds again. 404 unknown hold, 409 already resolved. Repeating it is 202.",
        request: { params: discoveryHoldIdParam },
        responses: {
            202: { description: "Accepted (empty body)" },
            409: { description: "The hold was already resolved", ...contentJson(errorSchema) },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const SubmitDiscoveryRoute = createOpenApiRoute(submitDiscovery, {
    auth: curateAuth,
    schema: {
        tags: [OpenApiTags.Discovery],
        summary: "Submit discovery curation",
        description: "Requires `curate`. A caller whose token also has `curate:supervised` has the submit held for a supervisor: Azure returns 202 with `{submissionId, status: \"Pending\"}` and applies nothing. With `submitStaging:Enabled` on, that caller instead gets 200: each picked card is staged (`results[].message` is `Staged`, `AlreadyStaged`, `NeedsCurator` or `Error`, with `stagedSubmissionId`) and nothing is added to the catalogue. Supervised curators keep `curate` (the Worker gates on it). Held submissions are reviewed and applied via `/discovery-submissions`.",
        request: { body: jsonBody(discoverySubmitRequestSchema) },
        responses: {
            200: { description: "Discovery curation applied, or a supervised curator's picks staged", ...contentJson(discoverySubmitResponseSchema) },
            202: { description: "Held for supervisor review (curate:supervised caller)", ...contentJson(discoverySubmissionHeldResponseSchema) },
            400: { description: "Bad request. Supervised hold path lists `resultIds` not in the named reports.", ...contentJson(z.union([discoverySubmitBadRequestSchema, errorSchema])) },
            409: { description: "Either a requested report is awaiting supervisor review or otherwise not curatable, and `documentIds` lists them (normal and supervised paths); or the submit result with `conflict: \"KindTargetConflict\"`.", ...contentJson(z.union([discoverySubmitResponseSchema.extend({ conflict: z.literal("KindTargetConflict") }), discoverySubmitConflictSchema])) },
            422: { description: "Unprocessable", ...contentJson(errorSchema) },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const SubmitDiscoveryOutcomeRoute = createOpenApiRoute(submitDiscoveryOutcome, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.Discovery],
		summary: "Reconcile discovery submit outcomes",
		description:
			"Requires `curate`. Returns durable per-item stamps for a prior Save (`DiscoverySubmitOutcomeState`: Accepted / AcceptError / Rejected / Pending / Unknown). Use after a lost 200 / Worker 500 so the UI can show what landed.",
		request: { body: jsonBody(discoverySubmitRequestSchema) },
		responses: {
			200: { description: "Per-item submit stamps", ...contentJson(discoverySubmitOutcomeResponseSchema) },
			400: { description: "ids or resultIds missing", ...contentJson(errorSchema) },
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const GetDiscoveryCurationSessionRoute = createOpenApiRoute(getDiscoveryCurationSession, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.Discovery],
		summary: "Get global discovery curation session",
		responses: {
			200: { description: "Session snapshot", ...contentJson(discoverySessionSnapshotSchema) },
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const PostDiscoverySessionVoteRoute = createOpenApiRoute(postDiscoverySessionVote, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.Discovery],
		summary: "Add or remove a discovery session vote",
		request: {
			body: jsonBody(z.object({ resultId: z.string().uuid(), selected: z.boolean() }))
		},
		responses: {
			200: { description: "Updated session", ...contentJson(discoverySessionSnapshotSchema) },
			400: { description: "Bad request", ...contentJson(errorSchema) },
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const PostDiscoverySessionSyncDocumentsRoute = createOpenApiRoute(
	postDiscoverySessionSyncDocuments,
	{
		auth: curateAuth,
		schema: {
			tags: [OpenApiTags.Discovery],
			summary: "Sync open discovery document ids into the session room",
			request: { body: jsonBody(z.object({ documentIds: z.array(z.string().uuid()) })) },
			responses: {
				200: { description: "Updated session", ...contentJson(discoverySessionSnapshotSchema) },
				400: { description: "Bad request", ...contentJson(errorSchema) },
				...serverErrorResponse,
				...authResponses
			}
		}
	}
);

export const PostDiscoverySessionIncludeRoute = createOpenApiRoute(postDiscoverySessionInclude, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.Discovery],
		summary: "Include pending discovery documents into the sticky room set",
		request: {
			body: jsonBody(
				z.object({
					documentIds: z.union([z.literal("all"), z.array(z.string().uuid())]).optional()
				})
			)
		},
		responses: {
			200: { description: "Updated session", ...contentJson(discoverySessionSnapshotSchema) },
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const PostDiscoverySessionClearVotesRoute = createOpenApiRoute(postDiscoverySessionClearVotes, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.Discovery],
		summary: "Clear session votes after a successful Save",
		request: { body: jsonBody(z.object({ resultIds: z.array(z.string().uuid()) })) },
		responses: {
			200: { description: "Updated session", ...contentJson(discoverySessionSnapshotSchema) },
			400: { description: "Bad request", ...contentJson(errorSchema) },
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const DiscoveryCurationSessionWsRoute = createOpenApiRoute(upgradeDiscoveryCurationSessionWs, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.Discovery],
		summary: "WebSocket upgrade for discovery curation session",
		description:
			"Requires `curate`. Browsers cannot set `Authorization` on WebSocket; pass the access token only as `?access_token=` on this path together with `Upgrade: websocket` (not on other routes; spoofing Upgrade elsewhere does not enable the query token). Role for votes is taken from the JWT, never from client WS JSON.",
		responses: {
			101: { description: "Switching Protocols" },
			426: { description: "Upgrade Required", ...contentJson(errorSchema) },
			...serverErrorResponse,
			...authResponses
		}
	}
});

const submissionIdParam = z.object({ id: z.string().uuid() });
/** Submission command routes: Azure returns the command outcome (with `ids`/`message`/`etag`) on 400/404/409; Worker errors use errorSchema. */
const discoverySubmissionCommandOrError = z.union([discoverySubmissionCommandResponseSchema, errorSchema]);
const discoverySubmissionErrors = {
    400: { description: "Invalid command (e.g. result ids outside the held reports or not Failed, listed in `ids`; comment over 4000 chars; missing subject)", ...contentJson(discoverySubmissionCommandOrError) },
    404: { description: "Unknown submission", ...contentJson(discoverySubmissionCommandOrError) },
    409: { description: "Stale etag, wrong submission state, or a report no longer PendingSupervisor / concurrent apply. Nothing ingested.", ...contentJson(discoverySubmissionCommandOrError) }
};

export const GetDiscoverySubmissionsRoute = createOpenApiRoute(getDiscoverySubmissions, {
    auth: discoverySubmissionViewAuth,
    schema: {
        tags: [OpenApiTags.Discovery],
        summary: "List supervised discovery submissions",
        description: "`supervise`/`admin`: reviewable queue. `curate:supervised`: the caller's own submissions. Azure returns 403 for a permitted caller not allowed this view.",
        responses: {
            200: { description: "Submissions", ...contentJson(discoverySubmissionListResponseSchema) },
            400: { description: "Bad request", ...contentJson(errorSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const GetDiscoverySubmissionRoute = createOpenApiRoute(getDiscoverySubmission, {
    auth: discoverySubmissionViewAuth,
    schema: {
        tags: [OpenApiTags.Discovery],
        summary: "Get a supervised discovery submission",
        description: "Submitter or an allowed supervisor/admin; otherwise 403. Returns the `etag` to send on review/apply.",
        request: { params: submissionIdParam },
        responses: {
            200: { description: "Submission with held reports and history", ...contentJson(discoverySubmissionDetailResponseSchema) },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const PutDiscoverySubmissionReviewRoute = createOpenApiRoute(putDiscoverySubmissionReview, {
    auth: discoverySuperviseAuth,
    schema: {
        tags: [OpenApiTags.Discovery],
        summary: "Save a supervisor review (draft)",
        description: "Command. Saves comments and the supervisor's accepted set; nothing is ingested. Only mapped supervisors (or admin) may review; nobody but an admin may review their own submission (403).",
        request: { params: submissionIdParam, body: jsonBody(discoverySubmissionReviewRequestSchema) },
        responses: {
            202: { description: "Review saved (command outcome, not the read model; GET to rebind)", ...contentJson(discoverySubmissionCommandResponseSchema) },
            ...discoverySubmissionErrors,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const DeleteDiscoverySubmissionSubjectSuggestionRoute = createOpenApiRoute(deleteDiscoverySubmissionSubjectSuggestion, {
    auth: discoverySuperviseAuth,
    schema: {
        tags: [OpenApiTags.Discovery],
        summary: "Remove an advisory subject suggestion",
        description: "Command. Removes one subject suggestion (`id` from GET /discovery-submissions/{id}). No body, no etag. Removing an absent suggestion is also 202. Re-GET the submission to rebind.",
        request: { params: z.object({ id: z.string().uuid(), suggestionId: z.string().uuid() }) },
        responses: {
            202: { description: "Removed or already absent (empty body)" },
            404: { description: "Unknown submission", ...contentJson(errorSchema) },
            409: { description: "Submission is no longer reviewable (applied, applying, released, ...)", ...contentJson(errorSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const PostDiscoverySubmissionApplyRoute = createOpenApiRoute(postDiscoverySubmissionApply, {
    auth: discoverySuperviseAuth,
    schema: {
        tags: [OpenApiTags.Discovery],
        summary: "Apply a supervised discovery submission",
        description: "Command. Claims the submission (`Applying`) and runs the language / kind / identity preflight on the request. A decision prompt (or a no-op) is answered 200 as before. Otherwise the ingest is queued and the answer is **202** `status: \"Applying\"` with the claimed `etag`: a background worker moves held reports PendingSupervisor → Processed (all-or-nothing), ingests the final accepted set and records Applied / PartiallyApplied / ApplyFailed with `itemOutcomes` on the submission. Poll GET /discovery-submissions/{id} until `status` leaves Applying (RPP #1415). Re-applying an Applied submission is a no-op 200 (`message: \"Already applied.\"`). Apply on PartiallyApplied, or ApplyFailed with outcomes, is 409 (use retry); so is apply while Applying.",
        request: { params: submissionIdParam, body: jsonBody(discoverySubmissionApplyRequestSchema) },
        responses: {
            200: { description: "Answered on the request: a decision prompt (`languageDecisionsRequired` / `kindDecisionsRequired` / `identityDecisionsRequired`), an all-cancelled set, or the already-applied no-op", ...contentJson(discoverySubmissionCommandResponseSchema) },
            202: { description: "Queued: `status: \"Applying\"`; poll GET /discovery-submissions/{id} for the outcome", ...contentJson(discoverySubmissionCommandResponseSchema) },
            ...discoverySubmissionErrors,
            500: { description: "Ingest failed: `status: \"ApplyFailed\"` and `message`; reports returned to PendingSupervisor for retry with a fresh etag. Worker failures use the error shape.", ...contentJson(z.union([discoverySubmissionCommandResponseSchema, errorSchema])) },
            ...authResponses
        }
    }
});

export const PostDiscoverySubmissionRetryRoute = createOpenApiRoute(postDiscoverySubmissionRetry, {
    auth: discoverySuperviseAuth,
    schema: {
        tags: [OpenApiTags.Discovery],
        summary: "Retry failed items of a supervised discovery submission",
        description: "Command. For PartiallyApplied, or ApplyFailed with `itemOutcomes`. Re-ingests Failed items; `abandonResultIds` drops them instead. Abandoning all failed items closes the submission as Applied without ingesting (200). Like apply, a retry that passes its preflight is queued: **202** `status: \"Applying\"`, then poll GET /discovery-submissions/{id} (RPP #1415). 400 when abandoning an id that is not Failed (`ids`); 409 stale etag or nothing to retry.",
        request: { params: submissionIdParam, body: jsonBody(discoverySubmissionRetryRequestSchema) },
        responses: {
            200: { description: "Answered on the request: abandon-only close, a decision prompt or a refusal", ...contentJson(discoverySubmissionCommandResponseSchema) },
            202: { description: "Queued: `status: \"Applying\"`; poll GET /discovery-submissions/{id} for the outcome", ...contentJson(discoverySubmissionCommandResponseSchema) },
            ...discoverySubmissionErrors,
            500: { description: "Every retried item failed (`status: \"ApplyFailed\"`, see `itemOutcomes`). Worker failures use the error shape.", ...contentJson(z.union([discoverySubmissionCommandResponseSchema, errorSchema])) },
            ...authResponses
        }
    }
});

export const PostDiscoverySubmissionReleaseRoute = createOpenApiRoute(postDiscoverySubmissionRelease, {
    auth: discoverySuperviseAuth,
    schema: {
        tags: [OpenApiTags.Discovery],
        summary: "Release a supervised discovery submission",
        description: "Command (never `curate:supervised`). For a submission that has ingested nothing: moves each held report PendingSupervisor → Unprocessed, sets status Released with `releasedAt`/`releaseReason`. Ingests nothing. `ids` lists reports that were not held (left unchanged). 409 stale etag or submission already ingested/terminal.",
        request: { params: submissionIdParam, body: jsonBody(discoverySubmissionReleaseRequestSchema) },
        responses: {
            200: { description: "Released", ...contentJson(discoverySubmissionCommandResponseSchema) },
            ...discoverySubmissionErrors,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const PostDiscoverySubmissionStateRoute = createOpenApiRoute(postDiscoverySubmissionState, {
    auth: discoveryReportReleaseAuth,
    schema: {
        tags: [OpenApiTags.Discovery],
        summary: "Set a submission's status (admin override)",
        description: "Command. Sets `status`, clears `inProgressOperation`/`inProgressSince`, and appends a `StateChanged` history entry with `fromStatus`, `toStatus`, `actorSubject` and `reason`. Report states and item outcomes are not changed; fix those separately (e.g. POST /discovery-reports/{id}/release).",
        request: { params: submissionIdParam, body: jsonBody(discoverySubmissionSetStateRequestSchema) },
        responses: {
            200: { description: "Status set", ...contentJson(discoverySubmissionCommandResponseSchema) },
            400: { description: "Applying, None, numeric or unknown status, or reason over 4000 chars", ...contentJson(discoverySubmissionCommandOrError) },
            404: { description: "Unknown submission", ...contentJson(discoverySubmissionCommandOrError) },
            409: { description: "Missing or stale etag", ...contentJson(discoverySubmissionCommandOrError) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const PostDiscoverySubmissionsConvertToStagedRoute = createOpenApiRoute(postDiscoverySubmissionsConvertToStaged, {
    auth: discoveryReportReleaseAuth,
    schema: {
        tags: [OpenApiTags.Discovery],
        summary: "Convert held submissions into staged items (admin)",
        description: "Command, no body. Only with `submitStaging:Enabled` on (404 otherwise). Queues every held submission to be staged under its submitter; run once after the flag is turned on. A submission that cannot be staged stays held and the command can be run again.",
        responses: {
            202: { description: "Queued", ...contentJson(discoverySubmissionConversionResponseSchema) },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const PostDiscoveryReportReleaseRoute = createOpenApiRoute(postDiscoveryReportRelease, {
    auth: discoveryReportReleaseAuth,
    schema: {
        tags: [OpenApiTags.Discovery],
        summary: "Release a stuck discovery report (admin)",
        description: "Command. Releases a report stuck in PendingSupervisor with no live submission back to Unprocessed.",
        request: { params: submissionIdParam, body: jsonBody(discoveryReportReleaseRequestSchema) },
        responses: {
            200: { description: "Released", ...contentJson(discoveryReportReleaseResponseSchema) },
            400: { description: "Bad request", ...contentJson(errorSchema) },
            404: { description: "Unknown report", ...contentJson(z.union([discoveryReportReleaseResponseSchema, errorSchema])) },
            409: { description: "Report not PendingSupervisor, or still held by a live submission (`submissionIds`)", ...contentJson(z.union([discoveryReportReleaseResponseSchema, errorSchema])) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const GetDiscoveryInfoRoute = createOpenApiRoute(getDiscoveryInfo, {
    auth: curatePermissionsClaimAuth,
    schema: {
        tags: [OpenApiTags.Discovery],
        summary: "Get discovery info",
        responses: {
            200: { description: "Discovery info", ...contentJson(discoveryInfoResponseSchema) },
            404: { description: "Discovery info object is missing" },
            ...authResponses
        }
    }
});

export const RunSearchIndexerRoute = createOpenApiRoute(runSearchIndexer, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Search],
        summary: "Run search indexer",
        responses: {
            200: { description: "Indexer run response", ...contentJson(indexerStateDtoSchema) },
            400: { description: "Bad request", ...contentJson(indexerStateDtoSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const PublishHomepageRoute = createOpenApiRoute(publishHomepage, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Public],
        summary: "Publish homepage",
        // No request body — worker posts "{}" to Azure; PublishController has no [FromBody].
        responses: {
            200: { description: "Homepage published", ...contentJson(publishHomepageResponseSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const GetDiscoveryScheduleRoute = createOpenApiRoute(getDiscoverySchedule, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Discovery],
        summary: "Get Discovery UK schedule",
        responses: {
            200: { description: "Schedule", ...contentJson(discoveryScheduleResponseSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const PutDiscoveryScheduleRoute = createOpenApiRoute(putDiscoverySchedule, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Discovery],
        summary: "Update Discovery UK schedule",
        request: { body: jsonBody(discoveryScheduleUpdateRequestSchema) },
        responses: {
            202: { description: "Schedule updated (empty body)" },
            400: { description: "Bad request", ...contentJson(errorSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const GetEliminationTermsRoute = createOpenApiRoute(getEliminationTerms, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Metadata],
        summary: "List elimination terms (admin)",
        description: "Terms the indexer drops episodes for, lower-cased, distinct and sorted. Affects episodes at index time only.",
        responses: {
            200: { description: "Elimination terms", ...contentJson(eliminationTermsResponseSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const PostEliminationTermsRoute = createOpenApiRoute(postEliminationTerms, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Metadata],
        summary: "Add one elimination term (admin)",
        request: { body: jsonBody(eliminationTermAddRequestSchema) },
        responses: {
            202: { description: "Elimination term added (empty body); GET the list to read it. With applyRetroactively true, a sweep of stored items is also queued (also when the term was already listed)" },
            400: { description: "Bad request", ...contentJson(errorSchema) },
            409: { description: "Concurrent change on every attempt; nothing saved, retry", ...contentJson(errorSchema) },
            503: { description: "applyRetroactively only: the term is saved but no sweep was queued; send the same request again", ...contentJson(errorSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const GetEliminationTermMatchesRoute = createOpenApiRoute(getEliminationTermMatches, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Metadata],
        summary: "Count what a retroactive elimination term would remove (admin)",
        description:
            "Query (RPP #2120), changes nothing. The term is a path segment: URL-encode it. Counts the stored items a retroactive add would mark removed now, " +
            "already removed items left out, whether or not the term is listed. It reads every stored item: call on demand, never per keystroke.",
        request: { params: z.object({ term: z.string().min(1) }) },
        responses: {
            200: { description: "Match counts", ...contentJson(eliminationTermMatchesResponseSchema) },
            400: { description: "A term that could not be added (same rules as add)", ...contentJson(errorSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const DeleteEliminationTermsRoute = createOpenApiRoute(deleteEliminationTerms, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Metadata],
        summary: "Remove one elimination term (admin)",
        description: "The term is a path segment: URL-encode it. A missing term is a no-op 202.",
        request: { params: z.object({ term: z.string().min(1) }) },
        responses: {
            202: { description: "Elimination term removed (empty body)" },
            400: { description: "Bad request", ...contentJson(errorSchema) },
            409: { description: "Concurrent change on every attempt; nothing saved, retry", ...contentJson(errorSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const GetXPostOrderRoute = createOpenApiRoute(getXPostOrder, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Metadata],
        summary: "Get the curator X posting order (admin)",
        description: "The stored order of items to post to X first; an empty list when none was stored. The list may contain STALE entries (items already tweeted or aged out of the eligible set): the posting run ignores them, but PUT refuses them, so a GET, reorder, PUT round trip fails until the client strips stale ids.",
        responses: {
            200: { description: "Stored X posting order (possibly with stale entries)", ...contentJson(xPostOrderResponseSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const GetXPostQueueRoute = createOpenApiRoute(getXPostQueue, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Metadata],
        summary: "Get the X posting queue in default order (admin)",
        description: "Query (RPP #2034). The eligible items in the order they would post with nothing saved: heroes first, then newest. The saved order is not applied; read it from `GET /x-post-order`.",
        responses: {
            200: { description: "Eligible items in default order", ...contentJson(xPostQueueResponseSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const PutXPostOrderRoute = createOpenApiRoute(putXPostOrder, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Metadata],
        summary: "Replace the curator X posting order (admin)",
        description: "Replaces the whole order; first item posts first, at most 100 items, an empty list clears it. Every id must be in the current eligible set with a matching kind, otherwise 400 and nothing is stored. Ids returned by GET may be stale and are refused: strip ineligible ids before PUT.",
        request: { body: jsonBody(xPostOrderUpdateRequestSchema) },
        responses: {
            202: { description: "X posting order stored (empty body); GET it to read it" },
            400: { description: "An id is not in the current eligible set, a kind mismatches, or more than 100 items; nothing stored", ...contentJson(errorSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const GetSupportedLanguagesRoute = createOpenApiRoute(getSupportedLanguages, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Metadata],
        summary: "Get supported languages config",
        responses: {
            200: { description: "Supported languages", ...contentJson(supportedLanguagesResponseSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const GetNeutralCulturesRoute = createOpenApiRoute(getNeutralCultures, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Metadata],
        summary: "List .NET neutral culture names/codes for supported-language Add validation",
        responses: {
            200: { description: "Neutral cultures", ...contentJson(neutralCulturesResponseSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const PostSupportedLanguagesRoute = createOpenApiRoute(postSupportedLanguages, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Metadata],
        summary: "Add one supported language by culture name",
        request: { body: jsonBody(supportedLanguageAddRequestSchema) },
        responses: {
            202: { description: "Supported language added (empty body)" },
            400: { description: "Bad request", ...contentJson(errorSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const DeleteSupportedLanguagesRoute = createOpenApiRoute(deleteSupportedLanguages, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Metadata],
        summary: "Remove one supported language by code",
        request: { params: z.object({ code: z.string().min(1) }) },
        responses: {
            202: { description: "Supported language removed (empty body)" },
            400: { description: "Bad request", ...contentJson(errorSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const GetTitleCasingRulesByLanguageRoute = createOpenApiRoute(getTitleCasingRulesByLanguage, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Metadata],
        summary: "Get title casing rules for a language",
        request: { params: z.object({ language: z.string().min(1) }) },
        responses: {
            200: { description: "Title casing rules for language", ...contentJson(languageTitleCasingRulesResponseSchema) },
            404: { description: "Language rules not found", ...contentJson(errorSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const PostTitleCasingRulesLowerCaseTermRoute = createOpenApiRoute(postTitleCasingRulesLowerCaseTerm, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Metadata],
        summary: "Add one lower-case term for a language",
        request: {
            params: z.object({ language: z.string().min(1) }),
            body: jsonBody(titleCasingRulesAddLowerCaseTermRequestSchema)
        },
        responses: {
            202: { description: "Lower-case term added (empty body)" },
            400: { description: "Bad request", ...contentJson(errorSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const DeleteTitleCasingRulesLowerCaseTermRoute = createOpenApiRoute(deleteTitleCasingRulesLowerCaseTerm, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Metadata],
        summary: "Remove one lower-case term for a language",
        request: {
            params: z.object({ language: z.string().min(1), term: z.string().min(1) })
        },
        responses: {
            202: { description: "Lower-case term removed (empty body)" },
            400: { description: "Bad request", ...contentJson(errorSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const PutTitleCasingRulesKnownTermRoute = createOpenApiRoute(putTitleCasingRulesKnownTerm, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Metadata],
        summary: "Add or replace one known term for a language (literal in the path)",
        request: {
            params: z.object({ language: z.string().min(1), literal: z.string().min(1) }),
            body: jsonBody(titleCasingRulesKnownTermRequestSchema)
        },
        responses: {
            202: { description: "Known term saved (empty body)" },
            400: { description: "Bad request", ...contentJson(errorSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const DeleteTitleCasingRulesKnownTermRoute = createOpenApiRoute(deleteTitleCasingRulesKnownTerm, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Metadata],
        summary: "Remove one known term for a language by literal",
        request: {
            params: z.object({ language: z.string().min(1), literal: z.string().min(1) })
        },
        responses: {
            202: { description: "Known term removed (empty body)" },
            400: { description: "Bad request", ...contentJson(errorSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const PostTitleCasingRulesIgnoredSubjectRoute = createOpenApiRoute(postTitleCasingRulesIgnoredSubject, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Metadata],
        summary: "Add one ignored subject for a non-English language",
        request: {
            params: z.object({ language: z.string().min(1) }),
            body: jsonBody(titleCasingRulesAddIgnoredSubjectRequestSchema)
        },
        responses: {
            202: { description: "Ignored subject added (empty body)" },
            400: { description: "Bad request", ...contentJson(errorSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const DeleteTitleCasingRulesIgnoredSubjectRoute = createOpenApiRoute(deleteTitleCasingRulesIgnoredSubject, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Metadata],
        summary: "Remove one ignored subject for a non-English language",
        request: {
            params: z.object({ language: z.string().min(1), term: z.string().min(1) })
        },
        responses: {
            202: { description: "Ignored subject removed (empty body)" },
            400: { description: "Bad request", ...contentJson(errorSchema) },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const GetHeroCurationRoute = createOpenApiRoute(getHeroCuration, {
    schema: getHeroCurationOpenApiSchema
});

export const GetHeroCurationEpisodesRoute = createOpenApiRoute(getHeroCurationEpisodes, {
    auth: heroEpisodesWriterAuth,
    schema: getHeroCurationEpisodesOpenApiSchema
});

export const PutHeroCurationRoute = createOpenApiRoute(putHeroCuration, {
    auth: curateAuth,
    schema: putHeroCurationOpenApiSchema
});

export const AppendHeroCurationEpisodesRoute = createOpenApiRoute(appendHeroCurationEpisodes, {
    auth: heroEpisodesAppendAuth,
    schema: appendHeroCurationEpisodesOpenApiSchema
});

export const DeleteHeroCurationEpisodesRoute = createOpenApiRoute(deleteHeroCurationEpisodes, {
    auth: curateAuth,
    schema: deleteHeroCurationEpisodesOpenApiSchema
});

export const RenamePodcastRoute = createOpenApiRoute(renamePodcast, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Podcasts],
        summary: "Rename podcast",
        request: { params: nameParam, body: jsonBody(podcastRenameRequestSchema) },
        responses: {
            200: { description: "Podcast renamed", ...contentJson(podcastRenameResponseSchema) },
            400: { description: "Bad request" },
            409: { description: "Conflict" },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

function catalogueRenameSchema(tag: OpenApiTag, kind: string, root: string, children: string) {
    return {
        tags: [tag],
        summary: `Rename ${kind}`,
        description:
            `Admin only, like \`POST /podcast/name/:name\`. \`identifier\` is the ${kind} guid or its route-form name. ` +
            `Route-form names may contain \`/\` and must be percent-encoded (\`%2F\`); the Worker matches with \`:identifier{.+}\`. ` +
            `Records the redirect \`${root}/{old}\` → \`{new}\` in the website's redirects KV (not written while another ${kind} keeps the old name), ` +
            `${children}and keeps the stored fileKey. Safe to retry.`,
        request: { params: identifierParam, body: jsonBody(catalogueRenameRequestSchema) },
        responses: {
            200: { description: `${kind[0].toUpperCase()}${kind.slice(1)} renamed; state of the immediate search update`, ...contentJson(catalogueRenameResponseSchema) },
            400: { description: "Bad request: blank `newName` or one containing `/` (Worker, Azure not called), or the redirect would loop (Azure)", ...contentJson(errorSchema) },
            409: {
                description: "Another entity of the same kind has the new name (empty body), or the identifier name is ambiguous (JSON array of guids)",
                ...contentJson(z.array(z.string().uuid()))
            },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    };
}

function catalogueIndexSchema(tag: OpenApiTag, kind: string) {
    return {
        tags: [tag],
        summary: `Index ${kind} now`,
        description:
            `Curate only, like \`POST /podcast/index/:name\`. \`identifier\` is the ${kind} guid or its route-form name ` +
            `(may contain \`/\`, percent-encoded \`%2F\`; the Worker matches with \`:identifier{.+}\`). No request body. ` +
            `Runs the hourly indexer's pass for this one ${kind} and pushes what it saved to search. A ${kind} that is not ` +
            `auto-indexed but has a Spotify or Apple id gets an enrich-only pass instead (missing Spotify / Apple links only, ` +
            `no discovery; 200 with \`enrichOnly: true\`). Allowed at any time. ` +
            `Command outcome, not the read model: re-read the hub page after.`,
        request: { params: identifierParam },
        responses: {
            200: { description: `${kind[0].toUpperCase()}${kind.slice(1)} indexed`, ...contentJson(catalogueIndexResponseSchema) },
            400: {
                description:
                    "Not indexed: removed (`Removed`); not auto-indexed with no Spotify / Apple id (`NotAutoIndexed`); " +
                    "not auto-indexed, so an enrich-only pass looked up Spotify / Apple links and none was filled (`NothingToEnrich`); " +
                    "or the podcast it was migrated from still exists (`SourcePodcastStillExists`). `message` says why",
                ...contentJson(catalogueIndexRejectionSchema)
            },
            409: { description: "The identifier name is ambiguous (JSON array of guids)", ...contentJson(z.array(z.string().uuid())) },
            503: {
                description:
                    "Not auto-indexed, and the enrich-only pass's Spotify / Apple lookups failed or were rate-limited before " +
                    "finishing, so nothing was saved (`EnrichFailed`). Retryable: try again later",
                ...contentJson(catalogueIndexEnrichFailedSchema)
            },
            504: {
                description: "The on-demand time budget cut the index off (`TimedOut`). Not a fault: try again later",
                ...contentJson(catalogueIndexTimedOutSchema)
            },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    };
}

export const IndexTvShowRoute = createOpenApiRoute(indexTvShow, {
    auth: curateAuth,
    schema: catalogueIndexSchema(OpenApiTags.TvShows, "TV show")
});

export const IndexNewsOrganisationRoute = createOpenApiRoute(indexNewsOrganisation, {
    auth: curateAuth,
    schema: catalogueIndexSchema(OpenApiTags.NewsOrganisations, "news organisation")
});

export const RenameNewsOrganisationRoute = createOpenApiRoute(renameNewsOrganisation, {
    auth: adminAuth,
    schema: catalogueRenameSchema(OpenApiTags.NewsOrganisations, "news organisation", "news",
        "copies the new name onto every report's `newsOrganisationName`, patches `seriesName` in search ")
});

export const RenameTvShowRoute = createOpenApiRoute(renameTvShow, {
    auth: adminAuth,
    schema: catalogueRenameSchema(OpenApiTags.TvShows, "TV show", "tv",
        "copies the new name onto every episode's `tvShowName`, patches `seriesName` in search ")
});

export const RenameFilmRoute = createOpenApiRoute(renameFilm, {
    auth: adminAuth,
    schema: catalogueRenameSchema(OpenApiTags.Films, "film", "film", "patches the film's search `title` ")
});

export const PushSubscriptionRoute = createOpenApiRoute(pushSubscription, {
    auth: adminAuth,
    schema: {
        tags: [OpenApiTags.Notifications],
        summary: "Create push subscription",
        request: { body: jsonBody(pushSubscriptionRequestSchema) },
        responses: {
            200: { description: "Subscription stored (empty body)" },
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const GetPageDetailsRoute = createOpenApiRoute(getPageDetails, {
    schema: {
        tags: [OpenApiTags.Public],
        summary: "Get page details by podcast and episode, or for a news outlet / TV show hub",
        description:
            "`/pagedetails/{podcastName}/{episodeId}` for an episode. `/pagedetails/news/{name}` and `/pagedetails/tv/{name}` (second segment not a UUID or short id) return the hub: title = name, description = item count, image from the newest item. For `news`, `{name}` is always the news organisation (reports filtered on `seriesName`): a news show name on its own no longer resolves (the flat `/news/{show}` route is dropped); a show is reached through `/pagedetails/news/{outlet}/{show}`. `tv` is always a TV show. Caller: website server render of `/news/{name}` and `/tv/{name}` (website #530, `connectCatalogueHubSeo`).",
        request: { params: pageDetailsParam },
        responses: {
            200: { description: "Page details", ...contentJson(pageDetailsResponseSchema) },
            400: {
                description:
                    "Plain text. `No item found` (no matching episode or hub item), `Search-api error` (search upstream failed; kept as 400 to match the episode lookup), or missing params.",
                content: { "text/plain": { schema: z.string() } }
            }
        }
    }
});

export const GetNewsNestedPageDetailsRoute = createOpenApiRoute(getNewsNestedPageDetails, {
    schema: {
        tags: [OpenApiTags.Public],
        summary: "Get page details for a news show hub, or a news desk item",
        description:
            "`/pagedetails/news/{outlet}/{second}`. When `{second}` is a UUID or catalogue short id it is a desk item of the outlet, served exactly like `/pagedetails/{outlet}/{id}`. Otherwise it is the news show hub `/news/{outlet}/{show}`: `{show}` (name or slug, case-insensitive) is resolved within the organisation `{outlet}` and must be exactly one show (reports filtered on `newsShowId`, title = the show name). An unknown show, a show of another organisation, or a slug that fits two shows of the organisation is `No item found` (never the organisation hub, which is `/pagedetails/news/{outlet}`). Caller: website server render of `/news/{outlet}/{show}` (RPP #1652).",
        request: { params: newsNestedPageDetailsParam },
        responses: {
            200: { description: "Page details", ...contentJson(pageDetailsResponseSchema) },
            400: {
                description:
                    "Plain text. `No item found` (no such show or item, or the show has no reports), `Search-api error` (search upstream failed), or missing params.",
                content: { "text/plain": { schema: z.string() } }
            }
        }
    }
});

export const GetNewsShowItemPageDetailsRoute = createOpenApiRoute(getNewsShowItemPageDetails, {
    schema: {
        tags: [OpenApiTags.Public],
        summary: "Get page details for a report under a news show",
        description:
            "`/pagedetails/news/{outlet}/{show}/{id}`. The report is looked up under the outlet like an episode and must belong to the show in the path (its `newsShowId` / `newsShowName` matches `{show}` by name or slug). A mismatch (a desk report, a report of another show, another outlet's report) is `No item found`: the Worker never serves a report under a path it does not belong to, the website canonicalises the URL instead. Caller: website server render of `/news/{outlet}/{show}/{id}` (RPP #1652).",
        request: { params: newsShowItemPageDetailsParam },
        responses: {
            200: { description: "Page details", ...contentJson(pageDetailsResponseSchema) },
            400: {
                description:
                    "Plain text. `No item found` (no such report, or it does not belong to the show), `Search-api error` (search upstream failed), or missing params.",
                content: { "text/plain": { schema: z.string() } }
            }
        }
    }
});

export const GetOgShareImageRoute = createOpenApiRoute(getOgShareImage, {
    schema: getOgShareImageOpenApiSchema
});

export const AddBookmarkRoute = createOpenApiRoute(addBookmark, {
    auth: bookmarkAuth,
    schema: {
        tags: [OpenApiTags.Bookmarks],
        summary: "Save bookmark by episode id",
        request: { params: episodeIdParam },
        responses: {
            200: { description: "Bookmark saved", ...contentJson(messageResponseSchema) },
            400: { description: "Unable to create", ...contentJson(messageResponseSchema) },
            ...authResponses
        }
    }
});

export const DeleteBookmarkRoute = createOpenApiRoute(deleteBookmark, {
    auth: bookmarkAuth,
    schema: {
        tags: [OpenApiTags.Bookmarks],
        summary: "Delete bookmark by episode id",
        request: { params: episodeIdParam },
        responses: {
            200: { description: "Bookmark deleted", ...contentJson(messageResponseSchema) },
            400: { description: "Unable to delete", ...contentJson(messageResponseSchema) },
            ...authResponses
        }
    }
});

export const GetBookmarksRoute = createOpenApiRoute(getBookmarks, {
    auth: bookmarkAuth,
    schema: {
        tags: [OpenApiTags.Bookmarks],
        summary: "List current user bookmarks",
        responses: {
            200: { description: "Bookmarks", ...contentJson(bookmarksListResponseSchema) },
            500: { description: "Could not retrieve bookmarks", ...contentJson(messageResponseSchema) },
            ...authResponses
        }
    }
});

export const PublicGetEpisodeRoute = createOpenApiRoute(publicGetEpisode, {
    auth: signedInAuth,
    schema: {
        tags: [OpenApiTags.Episodes],
        summary: "Get episode read model by id (any kind)",
        description: "Resolves a podcast episode, news report, TV episode or film by id; 404 when it or its parent is removed. The body is PublicEpisodeDto, including contentKind, parentId, parentName, slug and path, and imageRemoved when a curator removed the image.",
        request: { params: idParam },
        responses: {
            200: { description: "Public episode, news report, TV episode or film", ...contentJson(publicEpisodeDtoSchema) },
            ...notFoundResponse,
            ...serverErrorResponse,
            ...authResponses
        }
    }
});

export const GetLanguagesRoute = createOpenApiRoute(getLanguages, {
    auth: curateOrAdminAuth,
    schema: {
        tags: [OpenApiTags.Metadata],
        summary: "List languages",
        responses: {
            200: { description: "Languages", ...contentJson(languagesResponseSchema) },
            404: { description: "Languages object is missing" },
            ...authResponses
        }
    }
});
export const StreamingScrapeSurveyRoute = createOpenApiRoute(streamingScrapeSurvey, {
	auth: submitOrCurateAuth,
	schema: {
		tags: [OpenApiTags.Ops],
		summary: "Streaming scrape survey (PoP-gated)",
		description:
			"Requires JWT submit or curate. Runs PoP preflight (cdn-cgi/trace) for each enabled CF leg; " +
			"aborts with contaminated=true if observed loc/colo is outside expectedPop. " +
			"Then surveys azure prepare, edge fetch, edge Browser Run (hydration), and US placed fetch (geo — never BR).",
		request: {
			body: jsonBody(
				z.object({
					targets: z.array(
						z.object({
							id: z.string(),
							service: z.string(),
							url: z.string().url(),
							assumedTechnique: z.string().optional()
						})
					),
					legs: z.array(z.enum(["azure", "cfFetch", "cfBr", "cfUsFetch"])).optional(),
					expectedPop: z.record(
						z.string(),
						z.object({
							locs: z.array(z.string()).optional(),
							colos: z.array(z.string()).optional()
						})
					)
				})
			)
		},
		responses: {
			200: { description: "Survey matrix" },
			409: {
				description: "Contaminated — PoP preflight failed; no catalogue rows",
				...contentJson(errorSchema)
			},
			...authResponses,
			...serverErrorResponse
		}
	}
});

export const SearchLookupEpisodeRoute = createOpenApiRoute(searchLookupEpisode, {
	auth: mcpReadAuth,
	schema: {
		tags: [OpenApiTags.Search],
		summary: "Look up an episode by its Spotify, Apple or YouTube id (read-only, read:mcp)",
		description:
			"Read-only (cultpodcasts/Api#359). Requires an Auth0 M2M (client_credentials) token with `read:mcp`, or a person's token for the MCP audience (`<api>/mcp`) carrying `use:mcp` AND an allowed API role (`admin`; MCP_PERSON_ALLOWED_ROLES) (Api#416); an ordinary API token, a person's `read:mcp` alone, or an M2M token with only `use:mcp`, is 403. " +
			"Reads the D1 search index by service id. 404 when no document has the id; 409 with `ids` when more than one does.",
		request: { params: searchLookupServiceParam },
		responses: {
			200: { description: "The document with that id", ...contentJson(searchLookupEpisodeResponseSchema) },
			400: { description: "Unknown service or bad id", ...contentJson(searchWorkerErrorSchema) },
			404: { description: "No document has that id", ...contentJson(searchWorkerErrorSchema) },
			409: { description: "More than one document has that id; `ids` names them", ...contentJson(searchLookupConflictSchema) },
			429: { description: "This client is over its read limit; `Retry-After` gives the wait in seconds (cultpodcasts/Api#364)", ...contentJson(errorSchema) },
			502: { description: "Search Worker unreachable over the service binding. Retryable", ...contentJson(searchUpstreamErrorSchema) },
			503: { description: "D1 unavailable or no search binding. Retryable", ...contentJson(searchWorkerErrorSchema) },
			...authResponses
		}
	}
});

const mcpReadRouteErrors = {
	429: { description: "This client is over its read limit; `Retry-After` gives the wait in seconds (cultpodcasts/Api#364)", ...contentJson(errorSchema) },
	502: { description: "Search Worker unreachable over the service binding. Retryable", ...contentJson(searchUpstreamErrorSchema) },
	503: { description: "D1 unavailable or no search binding. Retryable", ...contentJson(searchWorkerErrorSchema) }
};

export const SearchQueryDocsRoute = createOpenApiRoute(searchQueryDocs, {
	auth: mcpReadAuth,
	schema: {
		tags: [OpenApiTags.Search],
		summary: "List or search documents (read-only, read:mcp)",
		description:
			"Read-only (cultpodcasts/Api#442); the route behind the `search_docs` MCP tool. Same callers as `GET /search/docs/{id}`. " +
			"Parameters are an allow-list: an unknown or repeated one is 400.",
		request: { query: searchDocsQueryParam },
		responses: {
			200: { description: "Matching documents", ...contentJson(searchDocsQueryResponseSchema) },
			400: { description: "Unknown, repeated or bad parameter", ...contentJson(searchWorkerErrorSchema) },
			...mcpReadRouteErrors,
			...authResponses
		}
	}
});

export const SearchCountsRoute = createOpenApiRoute(searchQueryCounts, {
	auth: mcpReadAuth,
	schema: {
		tags: [OpenApiTags.Search],
		summary: "Count documents by kind (read-only, read:mcp)",
		description: "Read-only (cultpodcasts/Api#442); the route behind the `get_counts` MCP tool. Same callers as `GET /search/docs/{id}`.",
		responses: {
			200: { description: "Total and per-kind counts", ...contentJson(searchCountsResponseSchema) },
			...mcpReadRouteErrors,
			...authResponses
		}
	}
});

const mcpTermsErrors = {
	429: { description: "MCP read rate limit" }
};

export const McpEliminationTermsRoute = createOpenApiRoute(getMcpEliminationTerms, {
	auth: mcpReadAuth,
	schema: {
		tags: [OpenApiTags.Search],
		summary: "Elimination terms for MCP callers (read-only, read:mcp)",
		description:
			"Read-only (cultpodcasts/Api#455); the route behind the `get_elimination_terms` MCP tool. Same callers as " +
			"`GET /search/docs/{id}`. Proxies Azure `GET elimination-terms` with the caller's token; Azure's refusal is relayed.",
		responses: {
			200: { description: "The terms", ...contentJson(eliminationTermsResponseSchema) },
			...mcpTermsErrors,
			...authResponses
		}
	}
});

export const McpKnownTermsRoute = createOpenApiRoute(getMcpKnownTerms, {
	auth: mcpReadAuth,
	schema: {
		tags: [OpenApiTags.Search],
		summary: "Known terms for MCP callers (read-only, read:mcp)",
		description:
			"Read-only (cultpodcasts/Api#455); the route behind the `get_known_terms` MCP tool. Returns only the known terms " +
			"of the `*` or `en` title-casing document. Azure's refusal is relayed.",
		request: { params: mcpKnownTermsLanguageParam },
		responses: {
			200: { description: "The known terms", ...contentJson(mcpKnownTermsResponseSchema) },
			400: { description: "Language is not * or en" },
			404: { description: "No rules for that language" },
			502: { description: "Unexpected upstream body" },
			...mcpTermsErrors,
			...authResponses
		}
	}
});

export const McpSubjectsRoute = createOpenApiRoute(getMcpSubjects, {
	auth: mcpReadAuth,
	schema: {
		tags: [OpenApiTags.Metadata],
		summary: "Canonical subjects for MCP callers (read-only, read:mcp)",
		description:
			"Read-only (cultpodcasts/Api#570); the route behind the `list_subjects` MCP tool. Returns the published subjects " +
			"object that `GET /subjects` serves, unchanged. A supervised curator's sign-in is admitted only for that tool's own call.",
		responses: {
			200: { description: "The published subjects" },
			404: { description: "No subject list is published" },
			503: { description: "The subject list could not be read. Retryable" },
			...mcpTermsErrors,
			...authResponses
		}
	}
});

function mcpRecordRoute(handler: Parameters<typeof createOpenApiRoute>[0], record: string, tool: string) {
	return createOpenApiRoute(handler, {
		auth: mcpReadAuth,
		schema: {
			tags: [OpenApiTags.Metadata],
			summary: `One ${record} for MCP callers (read-only, read:mcp)`,
			description:
				`Read-only (cultpodcasts/Api#498); the route behind the \`${tool}\` MCP tool. Proxies the Azure GET with the ` +
				"caller's token and returns its body; Azure's refusal is relayed.",
			request: { params: z.object({ identifier: z.string() }) },
			responses: {
				200: { description: `The ${record}` },
				404: { description: "Not found" },
				409: { description: "More than one has that name" },
				500: { description: "Upstream failure; its body is not relayed" },
				...mcpTermsErrors,
				...authResponses
			}
		}
	});
}

export const McpNewsShowRoute = mcpRecordRoute(getMcpNewsShow, "news show", "get_newsshow");
export const McpFilmRoute = mcpRecordRoute(getMcpFilm, "film", "get_film");
export const McpTvShowRoute = mcpRecordRoute(getMcpTvShow, "TV show", "get_tv_show");

export const McpAuditRecentRoute = createOpenApiRoute(mcpAuditRecent, {
	auth: mcpReadAuth,
	schema: {
		tags: [OpenApiTags.Metadata],
		summary: "Recent MCP tool calls (read-only, read:mcp)",
		description: "Read-only (cultpodcasts/Api#412); the route behind the `audit_recent` MCP tool. Same callers as `GET /search/docs/{id}`.",
		request: { query: z.object({ limit: z.string().optional().describe("1 to 50, default 20.") }) },
		responses: {
			200: { description: "Newest first", ...contentJson(mcpAuditRecentResponseSchema) },
			400: { description: "Bad `limit`", ...contentJson(errorSchema) },
			429: { description: "This client is over its read limit; `Retry-After` gives the wait in seconds", ...contentJson(errorSchema) },
			503: { description: "The audit log is not configured or unavailable", ...contentJson(errorSchema) },
			...authResponses
		}
	}
});

export const SearchDocByIdRoute = createOpenApiRoute(searchDocById, {
	auth: mcpReadAuth,
	schema: {
		tags: [OpenApiTags.Search],
		summary: "Get one search document by id (read-only, read:mcp)",
		description:
			"Read-only (cultpodcasts/Api#359). Requires an Auth0 M2M (client_credentials) token with `read:mcp`, or a person's token for the MCP audience (`<api>/mcp`) carrying `use:mcp` AND an allowed API role (`admin`; MCP_PERSON_ALLOWED_ROLES) (Api#416); an ordinary API token, a person's `read:mcp` alone, or an M2M token with only `use:mcp`, is 403. " +
			"Reads the D1 search index. Optional `series` must equal the document's series name (case-insensitive), or the answer is 404.",
		request: { params: searchDocIdParam, query: z.object({ series: z.string().min(1).optional() }) },
		responses: {
			200: { description: "The document", ...contentJson(searchDocSchema) },
			400: { description: "Bad id or series", ...contentJson(searchWorkerErrorSchema) },
			404: { description: "No document with that id (and series, when given)", ...contentJson(searchWorkerErrorSchema) },
			429: { description: "This client is over its read limit; `Retry-After` gives the wait in seconds (cultpodcasts/Api#364)", ...contentJson(errorSchema) },
			502: { description: "Search Worker unreachable over the service binding. Retryable", ...contentJson(searchUpstreamErrorSchema) },
			503: { description: "D1 unavailable or no search binding. Retryable", ...contentJson(searchWorkerErrorSchema) },
			...authResponses
		}
	}
});

// Staged submissions (cultpodcasts/Api#351, RPP #1211). Every route sits behind the Azure flag `submitStaging:Enabled`
// (default off): with it off Azure answers 404 to every caller before any auth check and the Worker forwards that.
const stagedSubmissionIdParam = z.object({ id: z.string().uuid() });
const stagedSubmissionIfMatchHeader = z.object({
	"If-Match": z.string().describe("The item's `etag` (the body field, or the `ETag` response header of GET by id), sent back verbatim. Missing is 428; stale is 412.")
});
const stagedSubmissionFlagNote = "Behind the Azure flag `submitStaging:Enabled` (default off): with it off every caller gets 404.";
const stagedSubmissionOutcomeOrMessage = z.union([stagedSubmissionCommitOutcomeSchema, stagedSubmissionMessageSchema, errorSchema]);
/** Refusals of commit, approve and return: Azure answers the command outcome (or `{ Message }`) with the mapped status. */
const stagedSubmissionCommandErrors = {
	400: { description: "Invalid command (unknown kind, bad parent, missing body or reason) or an outcome such as InvalidDecision, DecisionRequired or ReasonRequired", ...contentJson(stagedSubmissionOutcomeOrMessage) },
	404: { description: "Unknown item, or the flag is off", ...contentJson(stagedSubmissionOutcomeOrMessage) },
	409: { description: "InProgress, AlreadyExists, NotStaged or Cancelled", ...contentJson(stagedSubmissionOutcomeOrMessage) },
	412: { description: "Stale ETag (outcome Conflict): GET the item again", ...contentJson(stagedSubmissionOutcomeOrMessage) },
	422: { description: "Rejected by a business rule; the item returns to Staged", ...contentJson(stagedSubmissionOutcomeOrMessage) },
	428: { description: "`If-Match` is required", ...contentJson(stagedSubmissionOutcomeOrMessage) }
};

// Signed-out queue promote (cultpodcasts/Api#353).
const signedOutQueueUnavailable = {
	503: { description: "The queue database is unavailable or not yet migrated; nothing was sent. Retryable", ...contentJson(errorSchema) }
};
const signedOutPromoteRefusal = z.union([signedOutSubmissionPromoteOutcomeSchema, stagedSubmissionMessageSchema, errorSchema]);

export const GetSignedOutSubmissionsRoute = createOpenApiRoute(getSignedOutSubmissions, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.Submission],
		summary: "List the signed-out submit queue",
		description:
			"Query. The links sent by signed-out callers that have not been promoted or dismissed, newest first. The same link " +
			"is one entry: `id`, `url` and `createdAt` are its newest submission's. Does not depend on `submitStaging:Enabled`.",
		request: {
			query: z.object({
				limit: z.string().optional().describe("1 to 200, default 100."),
				before: z.string().optional().describe("Only links whose `id` is lower (paging).")
			})
		},
		responses: {
			200: { description: "Rows neither promoted nor dismissed", ...contentJson(signedOutSubmissionListResponseSchema) },
			400: { description: "Bad `limit` or `before`", ...contentJson(errorSchema) },
			...signedOutQueueUnavailable,
			...authResponses
		}
	}
});

export const PostSignedOutSubmissionDismissRoute = createOpenApiRoute(postSignedOutSubmissionDismiss, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.Submission],
		summary: "Dismiss a signed-out submission",
		description:
			"Command. Hides the row and every other submission of the same link from the queue list; rows are kept. Dismissing again is a no-op. Nothing is sent to Azure.",
		request: { params: z.object({ id: z.string().describe("The queue row id.") }) },
		responses: {
			202: { description: "Dismissed (empty body); GET the list to read it" },
			400: { description: "Bad id", ...contentJson(errorSchema) },
			404: { description: "Unknown row", ...contentJson(errorSchema) },
			...signedOutQueueUnavailable,
			...authResponses
		}
	}
});

export const PostSignedOutSubmissionPromotePreviewRoute = createOpenApiRoute(postSignedOutSubmissionPromotePreview, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.Submission],
		summary: "Preview promoting a signed-out submission",
		description:
			`Query. ${stagedSubmissionFlagNote} What the row's link is and what promoting it would do. Writes nothing. It can ` +
			"spend platform lookups and a page scrape, so ask once per row.",
		request: { params: z.object({ id: z.string().describe("The queue row id.") }) },
		responses: {
			200: { description: "What the link is and what a promote would do", ...contentJson(signedOutSubmissionPromotePreviewSchema) },
			400: { description: "Bad id, or Azure refused the request", ...contentJson(signedOutPromoteRefusal) },
			404: { description: "Unknown row, or the flag is off", ...contentJson(signedOutPromoteRefusal) },
			...signedOutQueueUnavailable,
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const PostSignedOutSubmissionPromoteRoute = createOpenApiRoute(postSignedOutSubmissionPromote, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.Submission],
		summary: "Promote a signed-out submission to a staged submission",
		description:
			`Command. ${stagedSubmissionFlagNote} Sends only the row's \`url\` to Azure, never the submitter's details. The row is marked promoted on a 200 (` +
			"`Staged`, `AlreadyStaged`, `AlreadyInCatalogue`) and left otherwise. A promoted row answers `AlreadyPromoted` without calling Azure. " +
			"Nothing is written to the catalogue.",
		request: { params: z.object({ id: z.string().describe("The queue row id.") }) },
		responses: {
			200: { description: "Staged, AlreadyStaged, AlreadyInCatalogue or AlreadyPromoted", ...contentJson(signedOutSubmissionPromoteOutcomeSchema) },
			400: { description: "Bad id, or Azure refused the request", ...contentJson(signedOutPromoteRefusal) },
			404: { description: "Unknown row, or the flag is off", ...contentJson(signedOutPromoteRefusal) },
			409: { description: "InProgress: retry", ...contentJson(signedOutPromoteRefusal) },
			422: { description: "Rejected; the row stays in the queue", ...contentJson(signedOutPromoteRefusal) },
			...signedOutQueueUnavailable,
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const GetStagedSubmissionsRoute = createOpenApiRoute(getStagedSubmissions, {
	auth: stagedSubmissionReadAuth,
	schema: {
		tags: [OpenApiTags.Submission],
		summary: "List staged submissions",
		description:
			`Query. ${stagedSubmissionFlagNote} Curators (\`curate\`, \`curate:supervised\`) list every item unless \`mine=true\`; a submitter (\`submit\`) always gets only their own. ` +
			"Each item carries its `etag` for the write routes.",
		request: {
			query: z.object({
				state: z.string().optional().describe("Staged, AwaitingSupervisorReview, Committing, Committed or Discarded. Unknown is 400."),
				mine: z.string().optional().describe("`true` or `1`: only the caller's own items.")
			})
		},
		responses: {
			200: { description: "Staged submissions", ...contentJson(stagedSubmissionListResponseSchema) },
			400: { description: "Unknown state", ...contentJson(z.union([stagedSubmissionMessageSchema, errorSchema])) },
			...notFoundResponse,
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const GetStagedSubmissionRoute = createOpenApiRoute(getStagedSubmission, {
	auth: stagedSubmissionReadAuth,
	schema: {
		tags: [OpenApiTags.Submission],
		summary: "Get a staged submission",
		description:
			`Query. ${stagedSubmissionFlagNote} A curator reads any item; a submitter only their own (another subject's item is 404, never 403). ` +
			"The `etag` body field is also the `ETag` response header (exposed to browsers).",
		request: { params: stagedSubmissionIdParam },
		responses: {
			200: {
				description: "The staged submission",
				headers: { ETag: { description: "The item's ETag, same value as the body's `etag`.", schema: { type: "string" } } },
				...contentJson(stagedSubmissionSchema)
			},
			...notFoundResponse,
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const PostStagedSubmissionCommitRoute = createOpenApiRoute(postStagedSubmissionCommit, {
	auth: stagedSubmissionCommitAuth,
	schema: {
		tags: [OpenApiTags.Submission],
		summary: "Commit a staged submission",
		description:
			`Command. ${stagedSubmissionFlagNote} Needs \`If-Match\` (428 without it, 412 when stale). A caller with only \`curate:supervised\` does not commit: the outcome is \`AwaitingSupervisorReview\`. ` +
			"The answer is a **command outcome, not the staged document**: GET the item to rebind. `urls` carries one outcome per stored URL other than the submitted one, and a URL that is not attached never undoes the commit. " +
			"A parent created from the draft never indexes all episodes (the server forces it off). " +
			"The body carries `kind` and, for Episode, TvShowEpisode and NewsReport, a `parent` (existing id or new draft name); a Film sends no `parent` (a Film with one is refused with 400 InvalidDecision, as is a missing parent for the other kinds). " +
			"A 422 Rejected outcome for a claimed owner may carry `claimantId` and `claimantKind` so the client can link to the holder.",
		request: { params: stagedSubmissionIdParam, headers: stagedSubmissionIfMatchHeader, body: jsonBody(stagedSubmissionCommitRequestSchema) },
		responses: {
			202: { description: "Committed, AlreadyCommitted or AwaitingSupervisorReview", ...contentJson(stagedSubmissionCommitOutcomeSchema) },
			...stagedSubmissionCommandErrors,
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const PutStagedSubmissionChoicesRoute = createOpenApiRoute(putStagedSubmissionChoices, {
	auth: stagedSubmissionCommitAuth,
	schema: {
		tags: [OpenApiTags.Submission],
		summary: "Save the curator's choices on a staged submission",
		description:
			"Command. Does not depend on `submitStaging:Enabled`. Replaces the whole set; `{}` clears it. Needs `If-Match` (428 without it, 412 when stale). " +
			"Azure allows `curate` without `curate:supervised`; on a supervised submitter's item, only their supervisor or an admin. " +
			"The answer is an empty 202; GET the item for the new `etag` and `choices`. They are applied when the podcast episode is created; committing another kind while choices are saved is `InvalidDecision`.",
		request: { params: stagedSubmissionIdParam, headers: stagedSubmissionIfMatchHeader, body: jsonBody(stagedSubmissionChoicesSchema) },
		responses: {
			202: { description: "Saved (empty body)" },
			400: { description: "Unsupported language, a subject both added and removed, or a missing body", ...contentJson(z.union([stagedSubmissionMessageSchema, errorSchema])) },
			404: { description: "Unknown item" },
			409: { description: "Being committed, or already committed or discarded", ...contentJson(z.union([stagedSubmissionMessageSchema, errorSchema])) },
			412: { description: "Stale ETag: GET the item again", ...contentJson(z.union([stagedSubmissionMessageSchema, errorSchema])) },
			428: { description: "`If-Match` is required", ...contentJson(z.union([stagedSubmissionMessageSchema, errorSchema])) },
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const PostStagedSubmissionDiscardRoute = createOpenApiRoute(postStagedSubmissionDiscard, {
	auth: stagedSubmissionDiscardAuth,
	schema: {
		tags: [OpenApiTags.Submission],
		summary: "Discard a staged submission",
		description:
			`Command. ${stagedSubmissionFlagNote} A curator discards any item, a submitter only their own (another's is 404). The reason is required. The answer is an empty 202; GET the item to see it Discarded.`,
		request: { params: stagedSubmissionIdParam, body: jsonBody(stagedSubmissionReasonRequestSchema) },
		responses: {
			202: { description: "Accepted (empty body)" },
			400: { description: "A discard needs a non-blank reason", ...contentJson(z.union([stagedSubmissionMessageSchema, errorSchema])) },
			404: { description: "Unknown item (or another subject's, for a submitter), or the flag is off" },
			409: { description: "Already committed or discarded", ...contentJson(z.union([stagedSubmissionMessageSchema, errorSchema])) },
			412: { description: "The item changed while it was being discarded; read it again", ...contentJson(z.union([stagedSubmissionMessageSchema, errorSchema])) },
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const PostStagedSubmissionApproveRoute = createOpenApiRoute(postStagedSubmissionApprove, {
	auth: stagedSubmissionSuperviseAuth,
	schema: {
		tags: [OpenApiTags.Submission],
		summary: "Approve a staged submission awaiting supervisor review",
		description:
			`Command. ${stagedSubmissionFlagNote} Runs the commit with the decision a supervised curator stored. Needs \`If-Match\`. Azure refuses a caller who also holds \`curate:supervised\`, or who is not the named supervisor (403, a command outcome). ` +
			"No request body. The answer is a command outcome, not the staged document.",
		request: { params: stagedSubmissionIdParam, headers: stagedSubmissionIfMatchHeader },
		responses: {
			202: { description: "Committed or AlreadyCommitted", ...contentJson(stagedSubmissionCommitOutcomeSchema) },
			...stagedSubmissionCommandErrors,
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const PostStagedSubmissionReturnRoute = createOpenApiRoute(postStagedSubmissionReturn, {
	auth: stagedSubmissionSuperviseAuth,
	schema: {
		tags: [OpenApiTags.Submission],
		summary: "Return a staged submission to Staged",
		description:
			`Command. ${stagedSubmissionFlagNote} A supervisor sends an item awaiting review back to Staged with a reason, clearing the stored decision. Needs \`If-Match\` and a non-blank reason. ` +
			"The answer is a command outcome (`outcome: \"Returned\"`), not the staged document.",
		request: { params: stagedSubmissionIdParam, headers: stagedSubmissionIfMatchHeader, body: jsonBody(stagedSubmissionReasonRequestSchema) },
		responses: {
			202: { description: "Returned", ...contentJson(stagedSubmissionCommitOutcomeSchema) },
			...stagedSubmissionCommandErrors,
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const PostStagedSubmissionsCommitHighConfidenceRoute = createOpenApiRoute(postStagedSubmissionsCommitHighConfidence, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.Submission],
		summary: "Add all high-confidence staged submissions",
		description:
			`Command. ${stagedSubmissionFlagNote} Commits every staged Discovery item with a High-confidence guess and a settled kind and parent. Full curators only (\`curate\`); \`curate:supervised\` is 403. No request body. ` +
			"Answers one row per item (a command outcome, never the documents); one failing item never undoes the others.",
		responses: {
			200: { description: "One outcome per item", ...contentJson(stagedSubmissionBulkResponseSchema) },
			...notFoundResponse,
			...serverErrorResponse,
			...authResponses
		}
	}
});

// Agent proposals (cultpodcasts/Api#569).
const proposalFieldValuesSchema = z.object({
	title: z.string(),
	description: z.string(),
	subjects: z.array(z.string()),
	searchTerms: z.string(),
	ignored: z.boolean(),
	removed: z.boolean()
}).partial();
const proposalValueSchema = z.union([z.string(), z.boolean(), z.array(z.string())]);
const proposalSchema = z.object({
	id: z.string(),
	type: z.enum(["episode"]),
	podcastId: z.string(),
	episodeId: z.string(),
	podcastName: z.string(),
	episodeTitle: z.string(),
	changes: z.array(z.object({
		field: z.string(),
		before: proposalValueSchema,
		after: proposalValueSchema,
		applied: proposalValueSchema.optional(),
		current: proposalValueSchema.optional()
	})),
	removesEpisode: z.boolean(),
	reason: z.string(),
	submitter: z.string(),
	status: z.enum(["pending", "applying", "applied", "rejected", "stale", "failed", "superseded"]),
	note: z.string().optional(),
	createdAt: z.string(),
	decidedAt: z.string().optional(),
	canDecide: z.boolean()
});
const proposalSubmitterAuth = { anyOf: ["curate:supervised"] };
const proposalViewerAuth = { anyOf: ["admin", "supervise", "curate:supervised"] };
const proposalDeciderAuth = { anyOf: ["admin", "supervise"] };
const proposalIdParams = z.object({ id: z.string() });
const proposalUnavailable = {
	503: { description: "The proposal store is unavailable", ...contentJson(errorSchema) }
};

export const GetProposalsRoute = createOpenApiRoute(getProposals, {
	auth: proposalViewerAuth,
	schema: {
		tags: [OpenApiTags.Episodes],
		summary: "List agent proposals",
		description:
			"Query. An admin sees all, a supervisor those they may decide, a submitter their own. `pendingCount` counts the " +
			"ones waiting for this caller.",
		request: { query: z.object({ status: z.enum(["pending", "decided"]).optional() }) },
		responses: {
			200: { description: "Proposals", ...contentJson(z.object({ proposals: z.array(proposalSchema), pendingCount: z.number() })) },
			400: { description: "Bad status", ...contentJson(errorSchema) },
			...proposalUnavailable,
			...authResponses
		}
	}
});

export const PostProposalsRoute = createOpenApiRoute(postProposals, {
	auth: proposalSubmitterAuth,
	schema: {
		tags: [OpenApiTags.Episodes],
		summary: "Propose episode changes",
		description: "Command. Holds up to 20 items for a person to decide and changes nothing else. The caller also needs `curate`.",
		request: {
			body: contentJson(z.object({
				idempotencyKey: z.string(),
				items: z.array(z.object({
					podcastId: z.string(),
					episodeId: z.string(),
					reason: z.string(),
					changes: proposalFieldValuesSchema
				}))
			}))
		},
		responses: {
			200: {
				description: "One outcome per item",
				...contentJson(z.object({
					results: z.array(z.object({
						index: z.number(),
						status: z.enum(["held", "refused"]),
						proposalId: z.string().optional(),
						error: z.string().optional(),
						superseded: z.array(z.object({ id: z.string(), fields: z.array(z.string()) })).optional()
					}))
				}))
			},
			400: { description: "Bad batch", ...contentJson(errorSchema) },
			...proposalUnavailable,
			...authResponses
		}
	}
});

export const GetProposalEpisodeFieldsRoute = createOpenApiRoute(getProposalEpisodeFields, {
	auth: proposalSubmitterAuth,
	schema: {
		tags: [OpenApiTags.Episodes],
		summary: "Get the proposable fields of an episode",
		description: "Query. The caller also needs `curate`.",
		request: { params: z.object({ podcastId: z.string(), episodeId: z.string() }) },
		responses: {
			200: {
				description: "Fields as they are now",
				...contentJson(proposalFieldValuesSchema.extend({ podcastId: z.string(), episodeId: z.string(), podcastName: z.string() }))
			},
			400: { description: "Bad id", ...contentJson(errorSchema) },
			404: { description: "No such podcast episode", ...contentJson(errorSchema) },
			...authResponses
		}
	}
});

export const PostProposalApproveRoute = createOpenApiRoute(postProposalApprove, {
	auth: proposalDeciderAuth,
	schema: {
		tags: [OpenApiTags.Episodes],
		summary: "Approve a proposal and apply it",
		description:
			"Command. `changes` edits proposed values first. An admin, or a supervisor named for the submitter (any " +
			"supervisor when none are named), never their own. Without `curate` the backend applies the proposed values " +
			"as they are, and `changes` is refused (403).",
		request: { params: proposalIdParams, body: contentJson(z.object({ changes: proposalFieldValuesSchema.optional() })) },
		responses: {
			202: { description: "Applied" },
			400: { description: "Bad edit", ...contentJson(errorSchema) },
			404: { description: "Unknown, or not the caller's to decide", ...contentJson(errorSchema) },
			409: {
				description: "Already decided, stale, or not applied and still waiting (nothing written)",
				...contentJson(z.object({ status: z.string(), error: z.string().optional(), current: proposalFieldValuesSchema.optional() }))
			},
			422: { description: "The update was refused", ...contentJson(z.object({ status: z.string(), error: z.string() })) },
			502: { description: "Read or update failed", ...contentJson(errorSchema) },
			...proposalUnavailable,
			...authResponses
		}
	}
});

export const PostProposalRejectRoute = createOpenApiRoute(postProposalReject, {
	auth: proposalDeciderAuth,
	schema: {
		tags: [OpenApiTags.Episodes],
		summary: "Reject a proposal",
		description: "Command. Same callers as approve.",
		request: { params: proposalIdParams, body: contentJson(z.object({ note: z.string().optional() })) },
		responses: {
			202: { description: "Rejected" },
			400: { description: "Bad note", ...contentJson(errorSchema) },
			404: { description: "Unknown, or not the caller's to decide", ...contentJson(errorSchema) },
			409: { description: "Already decided", ...contentJson(z.object({ error: z.string(), status: z.string() })) },
			...proposalUnavailable,
			...authResponses
		}
	}
});
