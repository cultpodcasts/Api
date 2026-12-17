/**
 * Canonical submit-URL case table. API business-rule tests execute Worker handlers
 * against these cases; they are the contract.
 *
 * Copy this file byte-for-byte to:
 *   website/cultpodcasts/src/app/submit-url-contract.ts
 * Do not invent a parallel API on the website. Playwright fake-api is a thin adapter.
 */
export const SUBMIT_URL_CONTRACT_COPY_FROM =
	"Api/tests/fixtures/submit-url-contract.ts" as const;

export const submitUrlIds = {
	pageId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
	otherId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
	pickId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
	episodeId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
} as const;

export const submitUrlNames = {
	extractedShow: "Extracted Show",
	storedShow: "Stored Show",
	typedShow: "Typed Show",
	pageShow: "Page Show",
	otherShow: "Other Show",
	duplicateSeries: "Duplicate Series"
} as const;

export const submitUrlUrls = {
	general: "https://open.spotify.com/episode/0exampleepisode00",
	known: "https://open.spotify.com/episode/knownunique0001",
	netflix: "https://www.netflix.com/watch/80057281",
	vimeo: "https://vimeo.com/999000111",
	/** Staged submissions (Api #352, RPP #1211): a YouTube video whose channel no podcast or parent claims. */
	youTubeUnknownOwner: "https://www.youtube.com/watch?v=stagedownr01",
	/** Staged submissions: a link already awaiting review. */
	alreadyStaged: "https://open.spotify.com/episode/stagedalready01"
} as const;

/** The request header that opts a `POST /submit` in to staging (RPP #1813). Exactly `1`; the Worker forwards it only then. */
export const SUBMIT_STAGING_HEADER = "X-Submit-Staging" as const;

export type SubmitUrlActor = "anonymous" | "member-submit" | "curator";

export type SubmitUrlBackend = "none" | "d1" | "azure";

export type SubmitUrlWorkerRoute = "lookup" | "submit" | "podcast";

export type SubmitUrlHttpStep = {
	method: "GET" | "POST";
	path: string;
	requestBody: Record<string, unknown> | null;
	responseStatus: number;
	responseBody: unknown;
	backend: SubmitUrlBackend;
	workerRoute: SubmitUrlWorkerRoute;
	xOrigin?: "true";
	/**
	 * Extra client request headers (staged cases only). Absent on every pre-staging step, which is what keeps them
	 * byte-for-byte as before: the Worker never adds `X-Submit-Staging` itself.
	 */
	requestHeaders?: Record<string, string>;
	/** Whether the Worker forwards `X-Submit-Staging: 1` to Azure for this step (staged cases only; default false). */
	forwardsStagingHeader?: boolean;
};

export type SubmitUrlClientExpect = {
	shouldCallLookup: boolean;
	/** Lookup body Curator helpers receive (null when the actor never looks up). */
	lookup: Record<string, unknown> | null;
	seriesForm: string | null;
	pagePodcastId: string | null;
	pagePodcastName: string | null;
	pageDropPlanKind: "submit-to-page" | "confirm-other-series" | null;
	confirmAccepted: boolean | null;
	persistBodies: Array<{
		url: string;
		podcastId?: string;
		podcastName?: string;
	}>;
};

export type SubmitUrlCase = {
	id: 1 | 2 | 3 | 4 | 5 | 6 | 7;
	rule: string;
	actor: SubmitUrlActor;
	url: string;
	client: SubmitUrlClientExpect;
	http: SubmitUrlHttpStep[];
};

export const d1SubmitOk = { success: "Submitted" } as const;

export const lookupUnauthorised = { error: "Unauthorised" } as const;
export const lookupForbidden = { error: "Forbidden" } as const;

export function azureSubmitCreated(podcastId: string) {
	return {
		success: {
			episode: "Created",
			podcast: "Created",
			episodeId: submitUrlIds.episodeId,
			podcastId
		}
	};
}

export const lookupKnownUnique = {
	known: true,
	podcastId: submitUrlIds.pageId,
	podcastName: submitUrlNames.storedShow,
	kind: "podcast-service"
} as const;

export const lookupStreamingExtracted = {
	known: false,
	kind: "streaming",
	service: "netflix",
	podcastName: submitUrlNames.extractedShow
} as const;

export const lookupOtherSeries = {
	known: true,
	podcastId: submitUrlIds.otherId,
	podcastName: submitUrlNames.otherShow,
	kind: "streaming",
	service: "vimeo"
} as const;

export const lookupUnknownPodcastService = {
	known: false,
	kind: "podcast-service"
} as const;

/** Fake-API lookup 200 bodies keyed by episode URL (Submitter/Curator). */
export const submitUrlLookupByUrl: Record<string, Record<string, unknown>> = {
	[submitUrlUrls.general]: lookupUnknownPodcastService,
	[submitUrlUrls.known]: lookupKnownUnique,
	[submitUrlUrls.netflix]: lookupStreamingExtracted,
	[submitUrlUrls.vimeo]: lookupOtherSeries
};

export const submitUrlPodcastByKey: Record<
	string,
	{ status: number; body: unknown }
> = {
	[submitUrlNames.typedShow]: {
		status: 200,
		body: { id: submitUrlIds.pageId, name: submitUrlNames.typedShow }
	},
	[submitUrlNames.pageShow]: {
		status: 200,
		body: { id: submitUrlIds.pageId, name: submitUrlNames.pageShow }
	},
	[submitUrlIds.pageId]: {
		status: 200,
		body: {
			id: submitUrlIds.pageId,
			name: submitUrlNames.duplicateSeries,
			spotifyId: "sp-page-row"
		}
	},
	[submitUrlIds.pickId]: {
		status: 200,
		body: {
			id: submitUrlIds.pickId,
			name: submitUrlNames.duplicateSeries,
			spotifyId: "sp-picked-row"
		}
	}
};

export function actorIsCurator(actor: SubmitUrlActor): boolean {
	return actor === "curator";
}

export function lookupDenialForActor(
	actor: SubmitUrlActor
): { status: number; body: object } | null {
	if (actor === "anonymous") {
		return { status: 401, body: lookupUnauthorised };
	}
	return null;
}

function lookupPath(url: string): string {
	return `/submit/lookup?url=${encodeURIComponent(url)}`;
}

function podcastPath(key: string): string {
	return `/podcast/${encodeURIComponent(key)}`;
}

/** Azure 200 for `POST /submit` with `X-Submit-Staging: 1` and staging on: a command acknowledgement, no resource (CQRS). */
export function azureSubmitStaged(id: string, kind = "Episode", confidence = "High") {
	return { staged: { id, kind, confidence } };
}

export const stagedIds = {
	stagedId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd"
} as const;

/** Lookup 200 with a staged item and no owner (the link is already staged). */
export const lookupStaged = {
	known: false,
	kind: "podcast-service",
	staged: { id: stagedIds.stagedId, kind: "Episode" }
} as const;

/** Lookup 200 for an unknown YouTube link: the server-derived owner (title only for YouTube). */
export const lookupUnknownYouTubeOwner = {
	known: false,
	kind: "podcast-service",
	owner: { title: "Stage Channel", ids: { youTubeChannelId: "UCstagechannel0001" } }
} as const;

/** Lookup 200 for an unknown Spotify link: ids only, `title` is null (Jon, 2026-12-16). */
export const lookupUnknownSpotifyOwner = {
	known: false,
	kind: "podcast-service",
	owner: { title: null, ids: { spotifyShowId: "stagespotifyshow01" } }
} as const;

export const stagedConflictMessage = {
	message: "This link is already awaiting review."
} as const;

export const submitUrlCases: SubmitUrlCase[] = [
	{
		id: 1,
		rule: "Case 1 of 7 — signed out: homepage general drop POSTs /submit only (D1), never GET /submit/lookup",
		actor: "anonymous",
		url: submitUrlUrls.general,
		client: {
			shouldCallLookup: false,
			lookup: null,
			seriesForm: null,
			pagePodcastId: null,
			pagePodcastName: null,
			pageDropPlanKind: null,
			confirmAccepted: null,
			persistBodies: [{ url: submitUrlUrls.general }]
		},
		http: [
			{
				method: "POST",
				path: "/submit",
				requestBody: { url: submitUrlUrls.general },
				responseStatus: 200,
				responseBody: d1SubmitOk,
				backend: "d1",
				workerRoute: "submit"
			}
		]
	},
	{
		id: 2,
		rule: "Case 2 of 7 — Curator: homepage drop looks up then POSTs extracted podcastName",
		actor: "curator",
		url: submitUrlUrls.netflix,
		client: {
			shouldCallLookup: true,
			lookup: lookupStreamingExtracted,
			seriesForm: null,
			pagePodcastId: null,
			pagePodcastName: null,
			pageDropPlanKind: null,
			confirmAccepted: null,
			persistBodies: [
				{ url: submitUrlUrls.netflix, podcastName: submitUrlNames.extractedShow }
			]
		},
		http: [
			{
				method: "GET",
				path: lookupPath(submitUrlUrls.netflix),
				requestBody: null,
				responseStatus: 200,
				responseBody: lookupStreamingExtracted,
				backend: "azure",
				workerRoute: "lookup"
			},
			{
				method: "POST",
				path: "/submit",
				requestBody: {
					url: submitUrlUrls.netflix,
					podcastName: submitUrlNames.extractedShow
				},
				responseStatus: 200,
				responseBody: azureSubmitCreated(submitUrlIds.pageId),
				backend: "azure",
				workerRoute: "submit",
				xOrigin: "true"
			}
		]
	},
	{
		id: 3,
		rule: "Case 3 of 7 — Submitter: Add Podcast looks up then POSTs URL-only to Azure (known unique)",
		actor: "member-submit",
		url: submitUrlUrls.known,
		client: {
			shouldCallLookup: true,
			lookup: lookupKnownUnique,
			seriesForm: null,
			pagePodcastId: null,
			pagePodcastName: null,
			pageDropPlanKind: null,
			confirmAccepted: null,
			persistBodies: [{ url: submitUrlUrls.known }]
		},
		http: [
			{
				method: "GET",
				path: lookupPath(submitUrlUrls.known),
				requestBody: null,
				responseStatus: 200,
				responseBody: lookupKnownUnique,
				backend: "azure",
				workerRoute: "lookup"
			},
			{
				method: "POST",
				path: "/submit",
				requestBody: { url: submitUrlUrls.known },
				responseStatus: 200,
				responseBody: azureSubmitCreated(submitUrlIds.pageId),
				backend: "azure",
				workerRoute: "submit",
				xOrigin: "true"
			}
		]
	},
	{
		id: 4,
		rule: "Case 4 of 7 — Curator: Add Podcast streaming URL plus a series name POSTs url + podcastId + podcastName",
		actor: "curator",
		url: submitUrlUrls.netflix,
		client: {
			shouldCallLookup: true,
			lookup: lookupStreamingExtracted,
			seriesForm: submitUrlNames.typedShow,
			pagePodcastId: submitUrlIds.pageId,
			pagePodcastName: submitUrlNames.typedShow,
			pageDropPlanKind: null,
			confirmAccepted: null,
			persistBodies: [
				{
					url: submitUrlUrls.netflix,
					podcastId: submitUrlIds.pageId,
					podcastName: submitUrlNames.typedShow
				}
			]
		},
		http: [
			{
				method: "GET",
				path: lookupPath(submitUrlUrls.netflix),
				requestBody: null,
				responseStatus: 200,
				responseBody: lookupStreamingExtracted,
				backend: "azure",
				workerRoute: "lookup"
			},
			{
				method: "GET",
				path: podcastPath(submitUrlNames.typedShow),
				requestBody: null,
				responseStatus: 200,
				responseBody: {
					id: submitUrlIds.pageId,
					name: submitUrlNames.typedShow
				},
				backend: "azure",
				workerRoute: "podcast"
			},
			{
				method: "POST",
				path: "/submit",
				requestBody: {
					url: submitUrlUrls.netflix,
					podcastId: submitUrlIds.pageId,
					podcastName: submitUrlNames.typedShow
				},
				responseStatus: 200,
				responseBody: azureSubmitCreated(submitUrlIds.pageId),
				backend: "azure",
				workerRoute: "submit",
				xOrigin: "true"
			}
		]
	},
	{
		id: 5,
		rule: "Case 5 of 7 — Curator: submit to this page already on another series — No does not POST /submit",
		actor: "curator",
		url: submitUrlUrls.vimeo,
		client: {
			shouldCallLookup: true,
			lookup: lookupOtherSeries,
			seriesForm: null,
			pagePodcastId: submitUrlIds.pageId,
			pagePodcastName: submitUrlNames.pageShow,
			pageDropPlanKind: "confirm-other-series",
			confirmAccepted: false,
			persistBodies: []
		},
		http: [
			{
				method: "GET",
				path: podcastPath(submitUrlNames.pageShow),
				requestBody: null,
				responseStatus: 200,
				responseBody: {
					id: submitUrlIds.pageId,
					name: submitUrlNames.pageShow
				},
				backend: "azure",
				workerRoute: "podcast"
			},
			{
				method: "GET",
				path: lookupPath(submitUrlUrls.vimeo),
				requestBody: null,
				responseStatus: 200,
				responseBody: lookupOtherSeries,
				backend: "azure",
				workerRoute: "lookup"
			}
		]
	},
	{
		id: 6,
		rule: "Case 6 of 7 — Curator: submit to this page already on another series — Yes POSTs the page podcastId",
		actor: "curator",
		url: submitUrlUrls.vimeo,
		client: {
			shouldCallLookup: true,
			lookup: lookupOtherSeries,
			seriesForm: null,
			pagePodcastId: submitUrlIds.pageId,
			pagePodcastName: submitUrlNames.pageShow,
			pageDropPlanKind: "confirm-other-series",
			confirmAccepted: true,
			persistBodies: [
				{
					url: submitUrlUrls.vimeo,
					podcastId: submitUrlIds.pageId,
					podcastName: submitUrlNames.pageShow
				}
			]
		},
		http: [
			{
				method: "GET",
				path: podcastPath(submitUrlNames.pageShow),
				requestBody: null,
				responseStatus: 200,
				responseBody: {
					id: submitUrlIds.pageId,
					name: submitUrlNames.pageShow
				},
				backend: "azure",
				workerRoute: "podcast"
			},
			{
				method: "GET",
				path: lookupPath(submitUrlUrls.vimeo),
				requestBody: null,
				responseStatus: 200,
				responseBody: lookupOtherSeries,
				backend: "azure",
				workerRoute: "lookup"
			},
			{
				method: "POST",
				path: "/submit",
				requestBody: {
					url: submitUrlUrls.vimeo,
					podcastId: submitUrlIds.pageId,
					podcastName: submitUrlNames.pageShow
				},
				responseStatus: 200,
				responseBody: azureSubmitCreated(submitUrlIds.pageId),
				backend: "azure",
				workerRoute: "submit",
				xOrigin: "true"
			}
		]
	},
	{
		id: 7,
		rule: "Case 7 of 7 — Curator: name collision POST 409 then pick persists a second POST with podcastId",
		actor: "curator",
		url: submitUrlUrls.netflix,
		client: {
			shouldCallLookup: true,
			lookup: lookupStreamingExtracted,
			seriesForm: submitUrlNames.duplicateSeries,
			pagePodcastId: null,
			pagePodcastName: null,
			pageDropPlanKind: null,
			confirmAccepted: null,
			persistBodies: [
				{
					url: submitUrlUrls.netflix,
					podcastName: submitUrlNames.duplicateSeries
				},
				{
					url: submitUrlUrls.netflix,
					podcastId: submitUrlIds.pickId,
					podcastName: submitUrlNames.duplicateSeries
				}
			]
		},
		http: [
			{
				method: "GET",
				path: lookupPath(submitUrlUrls.netflix),
				requestBody: null,
				responseStatus: 200,
				responseBody: lookupStreamingExtracted,
				backend: "azure",
				workerRoute: "lookup"
			},
			{
				method: "GET",
				path: podcastPath(submitUrlNames.duplicateSeries),
				requestBody: null,
				responseStatus: 404,
				responseBody: {},
				backend: "azure",
				workerRoute: "podcast"
			},
			{
				method: "POST",
				path: "/submit",
				requestBody: {
					url: submitUrlUrls.netflix,
					podcastName: submitUrlNames.duplicateSeries
				},
				responseStatus: 409,
				responseBody: [submitUrlIds.pageId, submitUrlIds.pickId],
				backend: "azure",
				workerRoute: "submit"
			},
			{
				method: "GET",
				path: podcastPath(submitUrlIds.pageId),
				requestBody: null,
				responseStatus: 200,
				responseBody: submitUrlPodcastByKey[submitUrlIds.pageId].body,
				backend: "azure",
				workerRoute: "podcast"
			},
			{
				method: "GET",
				path: podcastPath(submitUrlIds.pickId),
				requestBody: null,
				responseStatus: 200,
				responseBody: submitUrlPodcastByKey[submitUrlIds.pickId].body,
				backend: "azure",
				workerRoute: "podcast"
			},
			{
				method: "POST",
				path: "/submit",
				requestBody: {
					url: submitUrlUrls.netflix,
					podcastId: submitUrlIds.pickId,
					podcastName: submitUrlNames.duplicateSeries
				},
				responseStatus: 200,
				responseBody: azureSubmitCreated(submitUrlIds.pickId),
				backend: "azure",
				workerRoute: "submit",
				xOrigin: "true"
			}
		]
	}
];

/**
 * Staged submissions (Api #352, RPP #1211 S11). Kept apart from `submitUrlCases` so the seven pre-staging cases, and
 * the website consumers that iterate them, are unchanged: everything here is inert unless the client sends
 * `X-Submit-Staging: 1`.
 */
export type SubmitUrlStagedCase = Omit<SubmitUrlCase, "id"> & { id: 8 | 9 | 10 | 11 | 12 | 13 };

export const submitUrlStagedCases: SubmitUrlStagedCase[] = [
	{
		id: 8,
		rule: "Case 8 of 13 — Curator: X-Submit-Staging: 1 is forwarded to Azure and the staged acknowledgement { staged } comes back unchanged",
		actor: "curator",
		url: submitUrlUrls.general,
		client: {
			shouldCallLookup: false,
			lookup: null,
			seriesForm: null,
			pagePodcastId: null,
			pagePodcastName: null,
			pageDropPlanKind: null,
			confirmAccepted: null,
			persistBodies: [{ url: submitUrlUrls.general }]
		},
		http: [
			{
				method: "POST",
				path: "/submit",
				requestBody: { url: submitUrlUrls.general },
				requestHeaders: { [SUBMIT_STAGING_HEADER]: "1" },
				forwardsStagingHeader: true,
				responseStatus: 200,
				responseBody: azureSubmitStaged(stagedIds.stagedId, "Episode", "Medium"),
				backend: "azure",
				workerRoute: "submit",
				xOrigin: "true"
			}
		]
	},
	{
		id: 9,
		rule: "Case 9 of 13 — Submitter: staged link looks up with staged { id, kind } (a query), then a repeat staged POST answers the same acknowledgement",
		actor: "member-submit",
		url: submitUrlUrls.alreadyStaged,
		client: {
			shouldCallLookup: true,
			lookup: lookupStaged,
			seriesForm: null,
			pagePodcastId: null,
			pagePodcastName: null,
			pageDropPlanKind: null,
			confirmAccepted: null,
			persistBodies: [{ url: submitUrlUrls.alreadyStaged }]
		},
		http: [
			{
				method: "GET",
				path: lookupPath(submitUrlUrls.alreadyStaged),
				requestBody: null,
				responseStatus: 200,
				responseBody: lookupStaged,
				backend: "azure",
				workerRoute: "lookup"
			},
			{
				method: "POST",
				path: "/submit",
				requestBody: { url: submitUrlUrls.alreadyStaged },
				requestHeaders: { [SUBMIT_STAGING_HEADER]: "1" },
				forwardsStagingHeader: true,
				responseStatus: 200,
				responseBody: azureSubmitStaged(stagedIds.stagedId, "Episode", "Medium"),
				backend: "azure",
				workerRoute: "submit",
				xOrigin: "true"
			}
		]
	},
	{
		id: 10,
		rule: "Case 10 of 13 — Curator: unknown YouTube link looks up with owner { title, ids } so the Add dialog can steer a new podcast or parent",
		actor: "curator",
		url: submitUrlUrls.youTubeUnknownOwner,
		client: {
			shouldCallLookup: true,
			lookup: lookupUnknownYouTubeOwner,
			seriesForm: null,
			pagePodcastId: null,
			pagePodcastName: null,
			pageDropPlanKind: null,
			confirmAccepted: null,
			persistBodies: []
		},
		http: [
			{
				method: "GET",
				path: lookupPath(submitUrlUrls.youTubeUnknownOwner),
				requestBody: null,
				responseStatus: 200,
				responseBody: lookupUnknownYouTubeOwner,
				backend: "azure",
				workerRoute: "lookup"
			}
		]
	},
	{
		id: 11,
		rule: "Case 11 of 13 — Submitter: unknown Spotify link looks up with owner { title: null, ids } (ids only, no title)",
		actor: "member-submit",
		url: submitUrlUrls.general,
		client: {
			shouldCallLookup: true,
			lookup: lookupUnknownSpotifyOwner,
			seriesForm: null,
			pagePodcastId: null,
			pagePodcastName: null,
			pageDropPlanKind: null,
			confirmAccepted: null,
			persistBodies: []
		},
		http: [
			{
				method: "GET",
				path: lookupPath(submitUrlUrls.general),
				requestBody: null,
				responseStatus: 200,
				responseBody: lookupUnknownSpotifyOwner,
				backend: "azure",
				workerRoute: "lookup"
			}
		]
	},
	{
		id: 12,
		rule: "Case 12 of 13 — Submitter: staged POST on a link another submitter has staged is a 409 { message } with no id, forwarded unchanged",
		actor: "member-submit",
		url: submitUrlUrls.alreadyStaged,
		client: {
			shouldCallLookup: false,
			lookup: null,
			seriesForm: null,
			pagePodcastId: null,
			pagePodcastName: null,
			pageDropPlanKind: null,
			confirmAccepted: null,
			persistBodies: [{ url: submitUrlUrls.alreadyStaged }]
		},
		http: [
			{
				method: "POST",
				path: "/submit",
				requestBody: { url: submitUrlUrls.alreadyStaged },
				requestHeaders: { [SUBMIT_STAGING_HEADER]: "1" },
				forwardsStagingHeader: true,
				responseStatus: 409,
				responseBody: stagedConflictMessage,
				backend: "azure",
				workerRoute: "submit"
			}
		]
	},
	{
		id: 13,
		rule: "Case 13 of 13 — Curator: with staging off at Azure, X-Submit-Staging: 1 still gets the pre-staging success body, never staged",
		actor: "curator",
		url: submitUrlUrls.netflix,
		client: {
			shouldCallLookup: false,
			lookup: null,
			seriesForm: null,
			pagePodcastId: null,
			pagePodcastName: null,
			pageDropPlanKind: null,
			confirmAccepted: null,
			persistBodies: [
				{ url: submitUrlUrls.netflix, podcastName: submitUrlNames.extractedShow }
			]
		},
		http: [
			{
				method: "POST",
				path: "/submit",
				requestBody: {
					url: submitUrlUrls.netflix,
					podcastName: submitUrlNames.extractedShow
				},
				requestHeaders: { [SUBMIT_STAGING_HEADER]: "1" },
				forwardsStagingHeader: true,
				responseStatus: 200,
				responseBody: azureSubmitCreated(submitUrlIds.pageId),
				backend: "azure",
				workerRoute: "submit",
				xOrigin: "true"
			}
		]
	}
];
