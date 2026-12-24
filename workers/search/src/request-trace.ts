import { SearchWorkerEngine } from "./d1-session";

/**
 * Per-request instrumentation for the search Worker's Worker-to-D1 stalls (cultpodcasts/Api#392,
 * RPP #1863). Logging only: nothing here changes a response, a retry, a query or a header.
 *
 * What the investigation found: a failed shadow sample (the api Worker aborted after its timeout)
 * left no `search` Worker line, because the Worker only logged on completion. The slow requests lose
 * their time outside SQL (1-2 ms of `sql_duration_ms`) in 1-3 minute bursts. So:
 *
 * - {@link ARRIVAL_LOG} is written the moment the handler starts, before any D1 work. A `requestId`
 *   that has an arrival line but no `search: d1 read`, `search: D1 failure` or `search: bad request`
 *   line is a request that never finished on this side: the missing completion is the signal.
 * - {@link CALLER_ABORT_LOG} is written when the caller aborts (the api Worker's shadow timeout), if
 *   the runtime lets the handler see it; best effort, never relied on.
 * - `search: d1 read` and `search: D1 failure` gain `colo`, `phase`, `batchMs` and `subjectsMs`.
 * - {@link SLOW_LOG} is written once for a request at or over {@link SLOW_REQUEST_MS}, keyed by
 *   `requestId`, with every D1 round trip timed.
 */

/** Written when the handler starts. Filter on it with `message = "search: request arrival"`. */
export const ARRIVAL_LOG = "search: request arrival";
/** Written once for a request that took {@link SLOW_REQUEST_MS} or more, whatever its outcome. */
export const SLOW_LOG = "search: slow request";
/** Written when the caller aborts the request before the handler finished (best effort). */
export const CALLER_ABORT_LOG = "search: caller aborted";

/**
 * A request is slow from this many ms of handler time. 1000 ms is below the api Worker's 1.5 s
 * first shadow attempt (`DEFAULT_SEARCH_SHADOW_TIMEOUT_MS`), so a request that is about to be
 * aborted by the caller has already left a slow line if it finished at all, and healthy requests
 * (p99 under 1 s in the soak) stay quiet. Revisit if the slow line is noisy.
 */
export const SLOW_REQUEST_MS = 1000;

export enum SearchPhase {
	Parse = "parse",
	Batch = "batch",
	Subjects = "subjects",
	Respond = "respond"
}

export enum RoundTrip {
	/** Page, count and facets in one `db.batch`. */
	Batch = "batch",
	/** The page's subject lookup, a second sequential round trip. */
	Subjects = "subjects"
}

/** One timed D1 round trip. `ok` is false when it threw. */
export type RoundTripTiming = { name: RoundTrip; attempt: number; ms: number; ok: boolean; /** Set on the second, hedged read (d1-hedge.ts). */ hedge?: true };

/** A round trip still running when a line is written (e.g. the first read after the hedge has answered). */
export type PendingRoundTrip = { name: RoundTrip; attempt: number; /** Elapsed so far. */ ms: number; pending: true; hedge?: true };

export enum RequestOutcome {
	Ok = "ok",
	D1Failure = "d1-failure",
	BadRequest = "bad-request"
}

/** The request's colo from `request.cf`, which a service-binding request carries in the runtime and not in tests. */
export function coloOf(request: Request): string | undefined {
	const colo = (request as { cf?: { colo?: unknown } }).cf?.colo;
	return typeof colo === "string" && colo !== "" ? colo : undefined;
}

export class RequestTrace {
	phase: SearchPhase = SearchPhase.Parse;
	/** Set once the handler has a result, so a late caller abort does not log. */
	finished = false;
	readonly roundTrips: RoundTripTiming[] = [];
	private readonly inFlight = new Set<{ name: RoundTrip; attempt: number; begin: number; hedged: boolean }>();

	constructor(
		readonly requestId: string | undefined,
		readonly route: string,
		readonly colo: string | undefined,
		/** Epoch ms when the handler started. */
		readonly startedAt: number,
		readonly clock: () => number = Date.now
	) {}

	elapsedMs(): number {
		return this.clock() - this.startedAt;
	}

	/** Runs one D1 round trip, recording how long it took and whether it threw. */
	async timed<T>(name: RoundTrip, attempt: number, read: () => Promise<T>, hedged = false): Promise<T> {
		this.phase = name === RoundTrip.Batch ? SearchPhase.Batch : SearchPhase.Subjects;
		const begin = this.clock();
		const running = { name, attempt, begin, hedged };
		this.inFlight.add(running);
		let ok = false;
		try {
			const value = await read();
			ok = true;
			return value;
		} finally {
			this.inFlight.delete(running);
			this.roundTrips.push({ name, attempt, ms: this.clock() - begin, ok, ...(hedged ? { hedge: true as const } : {}) });
		}
	}

	/** Settled round trips, then those still running with their elapsed time. */
	allRoundTrips(): (RoundTripTiming | PendingRoundTrip)[] {
		const now = this.clock();
		const pending = [...this.inFlight].map(({ name, attempt, begin, hedged }): PendingRoundTrip =>
			({ name, attempt, ms: now - begin, pending: true, ...(hedged ? { hedge: true as const } : {}) }));
		return [...this.roundTrips, ...pending];
	}

	/** Duration of the latest round trip with this name in one read (first or hedged), or undefined. */
	private latest(name: RoundTrip, hedged: boolean): number | undefined {
		for (let i = this.roundTrips.length - 1; i >= 0; i -= 1) {
			const trip = this.roundTrips[i];
			if (trip.name === name && (trip.hedge === true) === hedged) return trip.ms;
		}
		return undefined;
	}

	/** Fields added to `search: d1 read` and `search: D1 failure` (latest attempt's timings; `hedged` picks the winning read). */
	fields(hedged = false): { colo?: string; phase: SearchPhase; batchMs?: number; subjectsMs?: number } {
		const out: { colo?: string; phase: SearchPhase; batchMs?: number; subjectsMs?: number } = { phase: this.phase };
		if (this.colo !== undefined) out.colo = this.colo;
		const batchMs = this.latest(RoundTrip.Batch, hedged);
		const subjectsMs = this.latest(RoundTrip.Subjects, hedged);
		if (batchMs !== undefined) out.batchMs = batchMs;
		if (subjectsMs !== undefined) out.subjectsMs = subjectsMs;
		return out;
	}
}

type ArrivalContext = { environment?: string; method: string };

/** `info`, not `log`: the unsampled completion line stays the only `console.log` per request. */
export function logArrival(trace: RequestTrace, context: ArrivalContext): void {
	console.info(ARRIVAL_LOG, {
		requestId: trace.requestId,
		route: trace.route,
		environment: context.environment ?? "unknown",
		engine: SearchWorkerEngine.D1,
		method: context.method,
		colo: trace.colo,
		handlerStartedAt: new Date(trace.startedAt).toISOString()
	});
}

/** Writes the slow line when the request took {@link SLOW_REQUEST_MS} or more. Returns whether it did. */
export function logSlowIfNeeded(
	trace: RequestTrace,
	outcome: RequestOutcome,
	extra: { status: number; attempts?: number; hedge?: string }
): boolean {
	const durationMs = trace.elapsedMs();
	if (durationMs < SLOW_REQUEST_MS) return false;
	const roundTrips = trace.allRoundTrips();
	const roundTripMs = roundTrips.reduce((sum, r) => sum + r.ms, 0);
	console.warn(SLOW_LOG, {
		requestId: trace.requestId,
		route: trace.route,
		engine: SearchWorkerEngine.D1,
		outcome,
		status: extra.status,
		colo: trace.colo,
		phase: trace.phase,
		durationMs,
		roundTripMs,
		/** Handler time spent outside any D1 round trip: parsing, mapping, retry pauses. Negative when a hedge overlapped the first read. */
		outsideRoundTripsMs: durationMs - roundTripMs,
		attempts: extra.attempts ?? 1,
		...(extra.hedge !== undefined ? { hedge: extra.hedge } : {}),
		roundTrips,
		handlerStartedAt: new Date(trace.startedAt).toISOString(),
		slowThresholdMs: SLOW_REQUEST_MS
	});
	return true;
}

/**
 * Logs {@link CALLER_ABORT_LOG} if the caller aborts before the handler finished. Best effort: the
 * runtime may cancel the handler without running this, which is why the arrival line exists.
 */
export function watchCallerAbort(request: Request, trace: RequestTrace): void {
	const signal = request.signal as AbortSignal | undefined;
	if (!signal || typeof signal.addEventListener !== "function") return;
	signal.addEventListener(
		"abort",
		() => {
			if (trace.finished) return;
			console.warn(CALLER_ABORT_LOG, {
				requestId: trace.requestId,
				route: trace.route,
				engine: SearchWorkerEngine.D1,
				colo: trace.colo,
				phase: trace.phase,
				elapsedMs: trace.elapsedMs(),
				roundTrips: trace.allRoundTrips(),
				handlerStartedAt: new Date(trace.startedAt).toISOString()
			});
		},
		{ once: true }
	);
}
