import type { Env } from "./Env";
import { writeShadowDataPoint } from "./searchShadowSoak";

/** Service-binding origin; the search Worker ignores the host and routes on the path. */
export const SEARCH_SHADOW_ORIGIN = "https://search";

/** Fallback path when `apihost` is not a URL. The search Worker accepts any index name. */
export const SEARCH_SHADOW_FALLBACK_PATH = "/indexes/episode/docs/search";

/** Off until explicitly enabled. Turning this off is the kill switch. */
export const DEFAULT_SEARCH_SHADOW_ENABLED = false;

/** Low default sample of `/search` traffic when the kill switch is on. */
export const DEFAULT_SEARCH_SHADOW_SAMPLE_RATE = 0.01;

/** How many leading hit ids to compare. */
export const DEFAULT_SEARCH_SHADOW_TOP_N = 10;

/**
 * The first shadow D1 attempt is aborted after this long (Api #346). A healthy D1 answers well
 * inside it, so a slow first attempt is cut early and the one retry gets the longer budget below.
 * This replaces #335's 3 s on every attempt: still one retry, worst case 1.5 s + 0.6 s + 5 s = 7.1 s (retry budget raised to 5 s on 11 Dec 2026), all in `ctx.waitUntil` after the response is sent.
 *
 * Evidence (Workers Observability, 29 Nov 13:20 – 6 Dec 13:10 UTC, `search shadow`, `attempts = 1`,
 * `slo.d1Ok = true`; all 6,490 were browse): p95 550 ms, p99 804 ms, max 1,133 ms; 40 (0.62%) over
 * 1 s and **0** over 1.5 s. The 3 s timeouts of 23–29 Nov were before the #320 query fix. Posted
 * on #346; revisit if the share over 1.5 s ever reaches the 0.1% availability SLO.
 */
export const DEFAULT_SEARCH_SHADOW_TIMEOUT_MS = 1500;

/** The single retry is aborted after this long and then logged as unavailable (`error: "timeout"`). */
export const DEFAULT_SEARCH_SHADOW_RETRY_TIMEOUT_MS = 5000;

/** At most one retry per sample, whatever the reason (timeout or transient failure). */
export const SEARCH_SHADOW_MAX_ATTEMPTS = 2;

/**
 * Jittered pause before retrying a transient 503 / 429 / overload (Api #346). D1 overload is a
 * 10-second resource window, so an immediate retry tends to hit the same wall; a timeout retry
 * does not wait (the first attempt already spent its budget).
 */
export const SEARCH_SHADOW_RETRY_BACKOFF_MIN_MS = 200;
export const SEARCH_SHADOW_RETRY_BACKOFF_MAX_MS = 600;

/** Most of an engine error code/message kept in the shadow log (never the raw body). */
export const SEARCH_SHADOW_ERROR_LIMIT = 200;

export type SearchShadowConfig = {
	enabled: boolean;
	sampleRate: number;
	topN: number;
	/** First-attempt abort ({@link DEFAULT_SEARCH_SHADOW_TIMEOUT_MS}). */
	timeoutMs: number;
	/** Retry abort ({@link DEFAULT_SEARCH_SHADOW_RETRY_TIMEOUT_MS}); never shorter than `timeoutMs`. */
	retryTimeoutMs: number;
};

export type SearchEngineSnapshot = {
	status?: number;
	latencyMs: number;
	count: number | null;
	topIds: string[];
	error?: string;
	/** Azure only: the edge cache's `cf-cache-status` (HIT/MISS/…); D1 is never edge-cached. */
	cacheStatus?: string;
	servedByRegion?: string;
	sessionConstraint?: string;
};

/** Most of the client's `orderby` kept on a shadow line and data point (Api #421). */
export const SEARCH_SHADOW_ORDERBY_LIMIT = 200;

/**
 * The sort and paging both engines were asked for (Api #421), so an overlap miss can be classified.
 * `orderby` is `""` when the request sent none or an empty one (the website's default "rank" sort);
 * `skip` and `top` are absent when the request did not send them.
 */
export type SearchShadowPaging = { orderby?: string; skip?: number; top?: number };

function pagingNumber(value: unknown): number | undefined {
	const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
	return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}

/** Read {@link SearchShadowPaging} from the body sent to both engines. Empty when it is not a JSON object. */
export function shadowPaging(requestBody: string): SearchShadowPaging {
	let body: unknown;
	try {
		body = JSON.parse(requestBody);
	} catch {
		return {};
	}
	if (!isRecord(body)) return {};
	const paging: SearchShadowPaging = {
		orderby: typeof body.orderby === "string" ? body.orderby.trim().slice(0, SEARCH_SHADOW_ORDERBY_LIMIT) : ""
	};
	const skip = pagingNumber(body.skip);
	if (skip !== undefined) paging.skip = skip;
	const top = pagingNumber(body.top);
	if (top !== undefined) paging.top = top;
	return paging;
}

/** A comparison that failed its browse-overlap or count verdict (the samples whose ids are kept). */
export function shadowComparisonFailed(slo: SearchShadowSlo): boolean {
	return slo.overlapOk === false || slo.countWithin === false;
}

/** `browse`: no free text (empty or `*`), only a podcast/subject filter; `text`: a typed search. */
export type SearchQueryKind = "text" | "browse";

/**
 * Per-sample SLO verdicts for the SP-3.2 soak (cultpodcasts/RedditPodcastPoster#1323). Workers
 * Observability can only compare a field with a constant, so anything that compares Azure with D1
 * is computed here and logged as its own field (docs/search-shadow-soak.md).
 */
export type SearchShadowSlo = {
	/** D1 answered 200 with no error. */
	d1Ok: boolean;
	/** D1 was unavailable or overloaded: 429, any 5xx, or no answer at all (binding threw). */
	d1Unavailable: boolean;
	/** Both engines answered 200. Count and overlap verdicts exist only then. */
	bothOk: boolean;
	/** D1 count minus Azure count (both 200 with counts). */
	countDelta?: number;
	/** |countDelta| <= max(2, 0.1% of the Azure count). */
	countWithin?: boolean;
	/** Overlap needed: min(topN - 1, Azure's hit ids), i.e. 9 of the top 10 for a full page. Absent when Azure had no hits. */
	overlapNeeded?: number;
	/** `overlap.matched >= overlapNeeded`. */
	overlapOk?: boolean;
};

/** SLO: counts agree within max(SEARCH_SHADOW_COUNT_ABS, SEARCH_SHADOW_COUNT_REL × Azure count). */
export const SEARCH_SHADOW_COUNT_ABS = 2;
export const SEARCH_SHADOW_COUNT_REL = 0.001;

export type SearchShadowOverlap = {
	topN: number;
	matched: number;
	sameOrder: boolean;
};

export type SearchShadowLog = SearchShadowPaging & {
	message: "search shadow";
	requestId?: string;
	/**
	 * The typed search text. Deliberately not named `query`: every `/search` request also logs a
	 * `searchLog` line whose `query` is an object (`query.mode`, `query.filter`, ...), and Workers
	 * Observability keeps one type per key, so a string `query` on a shadow line is the only field
	 * that clashes. Zero shadow lines with a `query` string were found in 7 days (Api #348).
	 */
	queryText?: string;
	filter?: string;
	queryKind: SearchQueryKind;
	azure: SearchEngineSnapshot;
	d1: SearchEngineSnapshot;
	overlap: SearchShadowOverlap;
	slo: SearchShadowSlo;
	/**
	 * How many D1 fetch attempts ran (1 = first try; 2 = one retry, see `retryReason`).
	 * Final `d1` / `slo.d1Unavailable` always reflect the last attempt (Api#334).
	 */
	attempts?: number;
	/** Why the one retry ran; absent when `attempts` is 1 (Api #346). */
	retryReason?: ShadowRetryReason;
};

/**
 * Why a shadow D1 attempt is worth one more try (Api #346):
 * - `timeout`: the attempt hit its abort (a hung or slow D1 read).
 * - `transient`: D1 said it is busy: 503 (the search Worker's D1 failure / overload answer),
 *   429, or any 5xx or binding error whose message names an overload.
 * Anything else (200, 4xx, a non-overload binding error) is not retried.
 */
export type ShadowRetryReason = "timeout" | "transient";

/**
 * Same wording as `classifyD1Error` in workers/search/src/errors.ts (not imported: the api bundle
 * must not pull in the search Worker). tests/search-overload-pattern-parity.spec.ts pins the two.
 */
const OVERLOAD_PATTERN = /overloaded|too many resources consumed|too many requests queued/i;

export function shadowRetryReason(snap: SearchEngineSnapshot): ShadowRetryReason | null {
	if (snap.error === "timeout" && snap.status === undefined) return "timeout";
	if (snap.status === 429 || snap.status === 503) return "transient";
	const serverSide = snap.status === undefined || snap.status >= 500;
	if (serverSide && snap.error && OVERLOAD_PATTERN.test(snap.error)) return "transient";
	return null;
}

/** Jittered delay before a transient retry, in [MIN, MAX] ms. `random` is in [0, 1). */
export function shadowRetryBackoffMs(random: () => number = Math.random): number {
	const r = Math.min(Math.max(random(), 0), 1);
	return Math.round(SEARCH_SHADOW_RETRY_BACKOFF_MIN_MS + r * (SEARCH_SHADOW_RETRY_BACKOFF_MAX_MS - SEARCH_SHADOW_RETRY_BACKOFF_MIN_MS));
}

export function searchQueryKind(query: string | undefined): SearchQueryKind {
	const q = (query ?? "").trim();
	return q === "" || q === "*" ? "browse" : "text";
}

function answered(snap: SearchEngineSnapshot): boolean {
	return snap.status === 200 && !snap.error;
}

/** The soak's per-sample verdicts (see {@link SearchShadowSlo}). */
export function shadowSlo(azure: SearchEngineSnapshot, d1: SearchEngineSnapshot, overlap: SearchShadowOverlap): SearchShadowSlo {
	const d1Ok = answered(d1);
	const d1Unavailable = !d1Ok && (d1.status === undefined || d1.status === 429 || d1.status >= 500);
	const bothOk = d1Ok && answered(azure);
	const slo: SearchShadowSlo = { d1Ok, d1Unavailable, bothOk };
	if (!bothOk) return slo;
	if (azure.count !== null && d1.count !== null) {
		slo.countDelta = d1.count - azure.count;
		slo.countWithin = Math.abs(slo.countDelta) <= Math.max(SEARCH_SHADOW_COUNT_ABS, SEARCH_SHADOW_COUNT_REL * azure.count);
	}
	// An empty Azure page has nothing to overlap with: no verdict, so it stays out of SLO 4's
	// denominator instead of passing vacuously. Its count verdict above still applies.
	if (azure.topIds.length === 0) return slo;
	slo.overlapNeeded = Math.min(Math.max(overlap.topN - 1, 1), azure.topIds.length);
	slo.overlapOk = overlap.matched >= slo.overlapNeeded;
	return slo;
}

function parseBooleanEnv(value: string | undefined, defaultValue: boolean): boolean {
	if (value === undefined) return defaultValue;
	const v = value.trim().toLowerCase();
	if (v === "true" || v === "1" || v === "yes" || v === "on") return true;
	if (v === "false" || v === "0" || v === "no" || v === "off" || v === "") return false;
	return defaultValue;
}

function parseRateEnv(value: string | undefined, defaultValue: number): number {
	if (value === undefined || value.trim() === "") return defaultValue;
	const n = Number(value);
	if (!Number.isFinite(n) || n < 0 || n > 1) return defaultValue;
	return n;
}

function parseTopNEnv(value: string | undefined, defaultValue: number): number {
	if (value === undefined || value.trim() === "") return defaultValue;
	const n = Number(value);
	if (!Number.isSafeInteger(n) || n < 1 || n > 100) return defaultValue;
	return n;
}

function parseTimeoutEnv(value: string | undefined, defaultValue: number): number {
	if (value === undefined || value.trim() === "") return defaultValue;
	const n = Number(value);
	if (!Number.isSafeInteger(n) || n < 100 || n > 30000) return defaultValue;
	return n;
}

/**
 * Sample rate and kill switch from Worker vars. Defaults are safe and low: off, 1%, top 10,
 * 1.5 s first attempt and 5 s retry. A retry budget below the first-attempt budget is raised to it.
 */
export function parseSearchShadowConfig(
	env: Pick<
		Env,
		"searchShadowEnabled" | "searchShadowSampleRate" | "searchShadowTopN" | "searchShadowTimeoutMs" | "searchShadowRetryTimeoutMs"
	>
): SearchShadowConfig {
	const timeoutMs = parseTimeoutEnv(env.searchShadowTimeoutMs, DEFAULT_SEARCH_SHADOW_TIMEOUT_MS);
	return {
		enabled: parseBooleanEnv(env.searchShadowEnabled, DEFAULT_SEARCH_SHADOW_ENABLED),
		sampleRate: parseRateEnv(env.searchShadowSampleRate, DEFAULT_SEARCH_SHADOW_SAMPLE_RATE),
		topN: parseTopNEnv(env.searchShadowTopN, DEFAULT_SEARCH_SHADOW_TOP_N),
		timeoutMs,
		retryTimeoutMs: Math.max(timeoutMs, parseTimeoutEnv(env.searchShadowRetryTimeoutMs, DEFAULT_SEARCH_SHADOW_RETRY_TIMEOUT_MS))
	};
}

export function shouldSampleShadow(config: SearchShadowConfig, random: () => number = Math.random): boolean {
	return config.enabled && config.sampleRate > 0 && random() < config.sampleRate;
}

/** Point the SEARCH service binding at the same docs/search path the api Worker sends Azure. */
export function searchShadowUrl(apihost: string): string {
	try {
		const url = new URL(apihost);
		if (!url.pathname || url.pathname === "/") {
			return `${SEARCH_SHADOW_ORIGIN}${SEARCH_SHADOW_FALLBACK_PATH}`;
		}
		return `${SEARCH_SHADOW_ORIGIN}${url.pathname}${url.search}`;
	} catch {
		return `${SEARCH_SHADOW_ORIGIN}${SEARCH_SHADOW_FALLBACK_PATH}`;
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hitIds(value: unknown, topN: number): string[] {
	if (!Array.isArray(value)) return [];
	const ids: string[] = [];
	for (const hit of value) {
		if (ids.length >= topN) break;
		if (isRecord(hit) && typeof hit.id === "string" && hit.id) {
			ids.push(hit.id);
		}
	}
	return ids;
}

function resultCount(body: Record<string, unknown>, topIdsLength: number): number | null {
	const count = body["@odata.count"];
	if (typeof count === "number" && Number.isFinite(count)) return count;
	if (Array.isArray(body.value)) return body.value.length;
	return topIdsLength > 0 ? topIdsLength : null;
}

function truncateError(value: string): string {
	return value.length <= SEARCH_SHADOW_ERROR_LIMIT ? value : value.slice(0, SEARCH_SHADOW_ERROR_LIMIT);
}

/**
 * Compact code/message from an Azure-shaped `{ error: { code, message } }` (or a string
 * `error`), else `status_N` when the caller only has a non-200 status.
 */
export function compactSearchError(body: unknown, status?: number): string | undefined {
	if (isRecord(body) && "error" in body) {
		const err = body.error;
		if (typeof err === "string" && err.trim()) {
			return truncateError(err.trim());
		}
		if (isRecord(err)) {
			const code = typeof err.code === "string" ? err.code.trim() : "";
			const message = typeof err.message === "string" ? err.message.trim() : "";
			const parts = [code, message].filter(Boolean);
			if (parts.length) return truncateError(parts.join(": "));
		}
	}
	if (status !== undefined && status !== 200) return `status_${status}`;
	return undefined;
}

function hasErrorEnvelope(body: unknown, topIds: string[]): boolean {
	return isRecord(body) && "error" in body && topIds.length === 0 && !Array.isArray(body.value);
}

/** Compact snapshot of one engine's answer, including a short error when the envelope has no hits. */
export function snapshotSearchResponse(status: number | undefined, latencyMs: number, body: unknown, topN: number, error?: string): SearchEngineSnapshot {
	const snap: SearchEngineSnapshot = {
		latencyMs: Math.max(0, Math.round(latencyMs)),
		count: null,
		topIds: []
	};
	if (status !== undefined) snap.status = status;
	if (isRecord(body)) {
		snap.topIds = hitIds(body.value, topN);
		snap.count = resultCount(body, snap.topIds.length);
	}
	if (error) {
		snap.error = truncateError(error);
	} else if ((status !== undefined && status !== 200) || hasErrorEnvelope(body, snap.topIds)) {
		const compact = compactSearchError(body, status);
		if (compact) snap.error = compact;
	}
	return snap;
}

export function compareSearchSnapshots(azureIds: string[], d1Ids: string[], topN: number): SearchShadowOverlap {
	const d1 = new Set(d1Ids);
	let matched = 0;
	for (const id of azureIds) {
		if (d1.has(id)) matched += 1;
	}
	const sameOrder = azureIds.length === d1Ids.length && azureIds.every((id, i) => id === d1Ids[i]);
	return { topN, matched, sameOrder };
}

export type SearchShadowRun = {
	fetcher: Fetcher;
	url: string;
	requestBody: string;
	azure: SearchEngineSnapshot;
	topN: number;
	requestId?: string;
	query?: string;
	filter?: string;
	/** Abort the first D1 attempt after this long (default {@link DEFAULT_SEARCH_SHADOW_TIMEOUT_MS}). */
	timeoutMs?: number;
	/**
	 * Abort the retry after this long (default {@link DEFAULT_SEARCH_SHADOW_RETRY_TIMEOUT_MS});
	 * never shorter than `timeoutMs`.
	 */
	retryTimeoutMs?: number;
	/** Waits before a transient retry; injectable for tests. Default `setTimeout`. */
	sleep?: (ms: number) => Promise<void>;
	/** Jitter source for the transient-retry backoff; injectable for tests. Default `Math.random`. */
	random?: () => number;
	log?: (payload: SearchShadowLog) => void;
	/** Soak dashboard store: one Analytics Engine data point per sample (cultpodcasts/Api#304). */
	analytics?: AnalyticsEngineDataset;
};

class ShadowTimeout extends Error {
	constructor() {
		super("timeout");
		this.name = "ShadowTimeout";
	}
}

/** One timed D1 fetch; aborts on {@link timeoutMs}. Latency is wall time for this attempt only. */
async function fetchShadowD1Once(
	args: Pick<SearchShadowRun, "fetcher" | "url" | "requestBody" | "topN" | "requestId">,
	timeoutMs: number
): Promise<SearchEngineSnapshot> {
	const started = Date.now();
	const controller = new AbortController();
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timedOut = new Promise<never>((_, reject) => {
		timer = setTimeout(() => {
			controller.abort();
			reject(new ShadowTimeout());
		}, timeoutMs);
	});
	const call = async (): Promise<SearchEngineSnapshot> => {
		const headers: Record<string, string> = {
			"content-type": "application/json;charset=UTF-8"
		};
		if (args.requestId) {
			headers["x-request-id"] = args.requestId;
		}
		const response = await args.fetcher.fetch(args.url, {
			method: "POST",
			headers,
			body: args.requestBody,
			signal: controller.signal
		});
		const latencyMs = Date.now() - started;
		let body: unknown;
		let error: string | undefined;
		try {
			const raw = await response.text();
			if (raw) {
				try {
					body = JSON.parse(raw);
				} catch {
					error = "non_json_body";
				}
			} else if (response.status !== 200) {
				error = `status_${response.status}`;
			}
		} catch {
			error = "unreadable_body";
		}
		const snap = snapshotSearchResponse(response.status, latencyMs, body, args.topN, error);
		const region = response.headers.get("x-search-served-by-region");
		if (region) snap.servedByRegion = region;
		const sessionConstraint = response.headers.get("x-search-session-constraint");
		if (sessionConstraint) snap.sessionConstraint = sessionConstraint;
		return snap;
	};
	try {
		const pending = call();
		// If the timeout wins, the aborted call rejects later; that rejection is expected and ignored.
		pending.catch(() => {});
		return await Promise.race([pending, timedOut]);
	} catch (e) {
		return {
			latencyMs: Math.max(0, Math.round(Date.now() - started)),
			count: null,
			topIds: [],
			error: e instanceof ShadowTimeout ? "timeout" : e instanceof Error ? e.message : String(e)
		};
	} finally {
		clearTimeout(timer);
	}
}

/**
 * Query the D1 search Worker with the same rewritten body Azure just saw, then log a compact
 * comparison. Never throws: waitUntil work must not surface as an unhandled rejection.
 * The caller's Azure result is already on its way to the client.
 */
export async function runSearchShadow(args: SearchShadowRun): Promise<SearchShadowLog> {
	const write = args.log ?? ((payload: SearchShadowLog) => console.info(payload));
	const timeoutMs = args.timeoutMs ?? DEFAULT_SEARCH_SHADOW_TIMEOUT_MS;
	const retryTimeoutMs = Math.max(timeoutMs, args.retryTimeoutMs ?? DEFAULT_SEARCH_SHADOW_RETRY_TIMEOUT_MS);
	const sleep = args.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
	// Race the whole call (answer and body) against the timeout, and abort it: a hung binding must
	// still produce a shadow line (as unavailable) rather than sit in waitUntil until the isolate dies.
	// One retry at most (SEARCH_SHADOW_MAX_ATTEMPTS): on a timeout (Api#334; soak week of 23–29 Nov
	// was 100% browse timeouts) or on a transient 503 / 429 / overload (Api #346; its Workers Observability
	// reading was that the unavailable samples of 29 Nov – 6 Dec were fast 503s, but Api #361 / #362 report
	// most as timeouts: unreconciled, see docs/search-shadow-soak.md). The first attempt gets the short budget and
	// the retry the long one, so the two retries of #335 and #346 never stack.
	// Final d1.latencyMs is the last attempt only (not cumulative), so a successful retry does not
	// poison soak SLO 1 (D1 p95 among bothOk samples).
	let attempts = 1;
	let d1 = await fetchShadowD1Once(args, timeoutMs);
	const retryReason = shadowRetryReason(d1);
	if (retryReason && attempts < SEARCH_SHADOW_MAX_ATTEMPTS) {
		if (retryReason === "transient") await sleep(shadowRetryBackoffMs(args.random));
		attempts += 1;
		d1 = await fetchShadowD1Once(args, retryTimeoutMs);
	}
	const overlap = compareSearchSnapshots(args.azure.topIds, d1.topIds, args.topN);
	const payload: SearchShadowLog = {
		message: "search shadow",
		queryKind: searchQueryKind(args.query),
		azure: args.azure,
		d1,
		overlap,
		slo: shadowSlo(args.azure, d1, overlap),
		attempts,
		...shadowPaging(args.requestBody)
	};
	if (attempts > 1 && retryReason) payload.retryReason = retryReason;
	if (args.requestId) payload.requestId = args.requestId;
	if (args.query) payload.queryText = args.query;
	if (args.filter) payload.filter = args.filter;
	write(payload);
	writeShadowDataPoint(args.analytics, payload);
	return payload;
}

export function scheduleSearchShadow(
	ctx: { waitUntil: (promise: Promise<unknown>) => void } | undefined,
	work: Promise<unknown>
): void {
	const pending = work.catch((e) => {
		console.error({
			message: "search shadow failed",
			error: e instanceof Error ? e.message : String(e)
		});
	});
	if (ctx && typeof ctx.waitUntil === "function") {
		ctx.waitUntil(pending);
		return;
	}
	void pending;
}

type WaitUntilCtx = { waitUntil: (promise: Promise<unknown>) => void };

export function executionCtxOf(c: { executionCtx?: WaitUntilCtx }): WaitUntilCtx | undefined {
	try {
		const ctx = c.executionCtx;
		if (ctx && typeof ctx.waitUntil === "function") return ctx;
		return undefined;
	} catch {
		return undefined;
	}
}
