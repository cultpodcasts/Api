import { contentJson } from "chanfana";
import { z } from "zod";
import { getPodcastByName } from "./getPodcastByName";
import { getPodcastByNameAndEpisodeId } from "./getPodcastByNameAndEpisodeId";
import {
	ambiguousPodcastNameConflict,
	authResponses,
	createOpenApiRoute,
	curateAuth,
	optionalSubmitAuth,
	submitOrCurateAuth,
	nameParam,
	notFoundResponse,
	podcastNameAndIdParam,
	serverErrorResponse
} from "./openapiRouteFactory";
import {
	errorSchema,
	jsonBody,
	podcastDtoSchema,
	submitUrlBadRequestSchema,
	submitUrlRequestSchema,
	submitUrlResponseSchema,
	submitUrlStagedResponseSchema,
	submitUrlRetryableRefusalSchema,
	submitUrlLookupQuerySchema,
	submitUrlLookupResponseSchema,
	submitUrlPrepareRequestSchema,
	submitUrlPrepareResponseSchema
} from "./openapiSchemas";
import { OpenApiTags } from "./openapiTags";
import { submit } from "./submit";
import { submitLookup } from "./submitLookup";
import { submitPrepare } from "./submitPrepare";

const submitStagingHeader = z.object({
	"X-Submit-Staging": z.literal("1").optional().describe(
		"Opt in to staging (RPP #1813). Exactly `1`; any other value, or no header, is the immediate submit. Only takes effect with a `submit` or `curate` token and the Functions setting `submitStaging:Enabled`; with the setting off the response is the pre-staging one."
	)
});

export const SubmitRoute = createOpenApiRoute(submit, {
	auth: optionalSubmitAuth,
	schema: {
		tags: [OpenApiTags.Submission],
		summary: "Submit episode URL",
		description:
			"With `X-Submit-Staging: 1` (RPP #1813, `submitStaging:Enabled`) a `submit` or `curate` caller stages the link and gets `200 { staged: { id, kind, confidence } }`. " +
			"A `submit`-only caller whose link another submitter has staged gets 409 `{ message }` (no id) in place of the ambiguous-name id array; every 409 body is forwarded unchanged. " +
			"Without the header the Worker behaves exactly as before. " +
			"A supervised curator (`curate:supervised`) is refused with 400 `{ rejected, message }` when the submit would write to the catalogue without review, including every submit while staging is off (RPP #2021).",
		request: { headers: submitStagingHeader, body: jsonBody(submitUrlRequestSchema) },
		responses: {
			200: {
				description:
					"Submission accepted. With `X-Submit-Staging: 1` and staging on, a command acknowledgement `{ staged: { id, kind, confidence } }` and nothing else (CQRS; GET `/staged-submissions/{id}` for the item). Otherwise the `success` body, never `staged`.",
				...contentJson(z.union([submitUrlResponseSchema, submitUrlStagedResponseSchema]))
			},
			400: {
				description:
					"Bad request — missing or invalid Url, Azure SubmitUrl binding failure, or missing url on D1 fallback. " +
					"Parent attach (RPP #1054): unknown `parentKind`, `parentKind` without `parentId`, or parent fields combined with `podcastId` / `podcastName`. " +
					"Content-type rejection (RPP #1357, `submitContentTypes` on): `{ contentKind?, rejected: true, message? }`, passed through unchanged.",
				...contentJson(submitUrlBadRequestSchema)
			},
			409: ambiguousPodcastNameConflict,
			404: {
				description:
					"Not found — the target podcast was not found, or (parent attach, RPP #1054) `parentId` is not a row of `parentKind` (ParentNotFound)",
				...contentJson(errorSchema)
			},
			503: {
				description:
					"Retryable refusal (RPP #1800): the name-redirect check was unavailable. Forwarded only when the backend body is JSON with `retryable: true`; retry shortly. " +
					"The Worker does not gateway-retry it. A bare 502/503 (HTML, empty or without `retryable: true`) is retried once, then returned as 500.",
				...contentJson(submitUrlRetryableRefusalSchema)
			},
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const SubmitPrepareRoute = createOpenApiRoute(submitPrepare, {
	auth: submitOrCurateAuth,
	schema: {
		tags: [OpenApiTags.Submission],
		summary: "Prepare streaming URL meta (HTML fetch + extract)",
		description:
			"Requires JWT `submit` or `curate`. Classifies via lookup. For BitChute the Worker POSTs " +
			"`api.bitchute.com/api/beta/video` then Azure `SubmitUrl/extract` maps that JSON. For Tubi the Worker GETs " +
			"catalogue HTML then Azure `SubmitUrl/extract` maps that HTML (Azure UK may be geo-walled). On fetch/extract miss: " +
			"Browser Rendering when `service` is in secret `browserRenderingServices`, else Azure `SubmitUrl/prepare`. " +
			"Caches meta in StreamMeta KV. Client must not send HTML or meta.",
		request: { body: jsonBody(submitUrlPrepareRequestSchema) },
		responses: {
			200: {
				description: "Prepare result (service, htmlFetchMode, podcastName, title)",
				...contentJson(submitUrlPrepareResponseSchema)
			},
			400: {
				description: "Invalid url or not a streaming URL",
				...contentJson(errorSchema)
			},
			...serverErrorResponse,
			...authResponses,
			403: {
				description:
					"Forbidden — authenticated without `submit` or `curate` permission",
				...contentJson(errorSchema)
			}
		}
	}
});

export const SubmitLookupRoute = createOpenApiRoute(submitLookup, {
	auth: submitOrCurateAuth,
	schema: {
		tags: [OpenApiTags.Submission],
		summary: "Look up series membership for an episode URL",
		description:
			"Cosmos URL membership plus streaming service classification. Requires JWT `submit` or `curate` permission (unsigned is 401). " +
			"200 with known true when one series already stores the URL. " +
			"Unknown URLs return known false and kind podcast-service, streaming, or unrecognised; streaming responses include " +
			"`service` (ServiceKeys wire value). Lookup does not scrape HTML — membership returns kind and service only. " +
			"Show name (`podcastName`) comes from POST /submit/prepare. " +
			"When the same URL is stored on more than one podcast, 200 with known false, ambiguous true, and podcastIds " +
			"(not 409) so the client can still show Series. " +
			"With `submitStaging:Enabled` (RPP #1813) 200 may also carry `staged { id, kind }` (the caller's own active staged item, or any for a curator) and, for an unknown Spotify, Apple or YouTube link nobody claims, `owner { title, ids }`. " +
			"The response is per caller: `Cache-Control: private, no-store`.",
		request: {
			query: submitUrlLookupQuerySchema
		},
		responses: {
			200: {
				description: "Lookup result (known, unknown, or ambiguous)",
				...contentJson(submitUrlLookupResponseSchema)
			},
			400: {
				description: "Url must be an absolute http or https URL",
				...contentJson(errorSchema)
			},
			404: {
				description:
					"Azure GET /api/SubmitUrl not found (api-infra before SubmitUrl lookup). Not a Cosmos miss.",
				...contentJson(errorSchema)
			},
			...serverErrorResponse,
			...authResponses,
			403: {
				description:
					"Forbidden — authenticated without `submit` or `curate` permission",
				...contentJson(errorSchema)
			}
		}
	}
});

export const GetPodcastByNameRoute = createOpenApiRoute(getPodcastByName, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.Podcasts],
		summary: "Get podcast by name",
		request: { params: nameParam },
		responses: {
			200: { description: "Podcast", ...contentJson(podcastDtoSchema) },
			409: ambiguousPodcastNameConflict,
			...notFoundResponse,
			...serverErrorResponse,
			...authResponses
		}
	}
});

export const GetPodcastByNameAndEpisodeIdRoute = createOpenApiRoute(getPodcastByNameAndEpisodeId, {
	auth: curateAuth,
	schema: {
		tags: [OpenApiTags.Podcasts],
		summary: "Get podcast by name and episode id",
		request: { params: podcastNameAndIdParam },
		responses: {
			200: { description: "Podcast", ...contentJson(podcastDtoSchema) },
			409: ambiguousPodcastNameConflict,
			...notFoundResponse,
			...serverErrorResponse,
			...authResponses
		}
	}
});
