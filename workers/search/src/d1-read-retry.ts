import { classifyD1Error, SearchRequestError, SearchWorkerErrorClass } from "./errors";

/**
 * Bounded, jittered retry for **read-only** D1 work on overload (Api #346).
 *
 * D1 answers "D1 DB is overloaded. Too many resources consumed within a 10 second window" (or
 * "too many requests queued") quickly, within about 50 ms, when one instance is briefly saturated.
 * Whether fast overloads were all, or only a minority, of the unavailable shadow samples is not
 * settled: Api #346 (Workers Observability, 29 Nov – 6 Dec 2026) read all 10 as fast 503s, while
 * Api #361 / #362 / #363 report 30 of 31 samples from 23 Nov to 11 Dec as timeouts and one fast 503
 * (not re-run; needs the read-only error-class query). This retry covers fast overloads only. It does
 * not cover a D1 read that is slow or hangs: that is a timeout, handled by the api Worker's single
 * shadow retry in `runSearchShadow` (src/searchShadow.ts), whose abort budget is
 * `searchShadowRetryTimeoutMs`; this code is not involved. A read has no side effects, so trying
 * again a moment later, on a fresh read session (which may reach a
 * different replica), is safe. Writes (`/admin/docs`, `/admin/rebuild`) never use this.
 *
 * Bounds, so a real overload storm is not amplified:
 * - at most {@link D1ReadRetryPolicy.maxAttempts} attempts in total;
 * - exponential backoff with jitter (`baseDelayMs × 2^(retry−1)`, scaled by 0.5–1.0);
 * - no new attempt starts once {@link D1ReadRetryPolicy.budgetMs} of the request has gone. That
 *   bounds when attempts start, not when the last one finishes: with D1's fast overload answers
 *   (~50 ms) a retried request normally finishes inside the api Worker's 1.5 s first shadow attempt
 *   (`DEFAULT_SEARCH_SHADOW_TIMEOUT_MS` in src/searchShadow.ts; pinned by
 *   tests/search-overload-pattern-parity.spec.ts), but a slow final read can still run past it;
 * - only errors that {@link classifyD1Error} calls `d1_overloaded`. A bad request (400), a missing
 *   schema or any other D1 error fails at once.
 */
export type D1ReadRetryPolicy = {
	maxAttempts: number;
	baseDelayMs: number;
	budgetMs: number;
	sleep: (ms: number) => Promise<void>;
	/** Jitter source in [0, 1). */
	random: () => number;
	now: () => number;
};

export const D1_READ_MAX_ATTEMPTS = 3;
export const D1_READ_RETRY_BASE_DELAY_MS = 100;
/**
 * Keep `D1_READ_RETRY_BUDGET_MS` + the largest single pause below the api Worker's
 * `DEFAULT_SEARCH_SHADOW_TIMEOUT_MS` (src/searchShadow.ts); a test pins it.
 */
export const D1_READ_RETRY_BUDGET_MS = 1000;

export const DEFAULT_D1_READ_RETRY: D1ReadRetryPolicy = {
	maxAttempts: D1_READ_MAX_ATTEMPTS,
	baseDelayMs: D1_READ_RETRY_BASE_DELAY_MS,
	budgetMs: D1_READ_RETRY_BUDGET_MS,
	sleep: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
	random: Math.random,
	now: Date.now
};

/** True only for a D1 overload: the one failure a read can safely retry. */
export function isRetryableD1ReadError(e: unknown): boolean {
	if (e instanceof SearchRequestError) return false;
	const message = e instanceof Error ? e.message : String(e);
	return classifyD1Error(message) === SearchWorkerErrorClass.D1Overloaded;
}

/** Pause before retry number `retry` (1-based): `base × 2^(retry−1)`, scaled into [0.5, 1.0]. */
export function d1ReadRetryDelayMs(retry: number, policy: Pick<D1ReadRetryPolicy, "baseDelayMs" | "random">): number {
	const ceiling = policy.baseDelayMs * 2 ** Math.max(0, retry - 1);
	const r = Math.min(Math.max(policy.random(), 0), 1);
	return Math.round(ceiling * (0.5 + 0.5 * r));
}

/** Thrown by {@link withD1ReadRetry} when it gives up; `attempts` says how many ran. */
export class D1ReadRetryError extends Error {
	readonly lastError: unknown;
	readonly attempts: number;

	constructor(lastError: unknown, attempts: number) {
		super(lastError instanceof Error ? lastError.message : String(lastError));
		this.name = lastError instanceof Error ? lastError.name : "D1ReadRetryError";
		this.lastError = lastError;
		this.attempts = attempts;
	}
}

/**
 * Run `read(attempt)` (attempt is 1-based) until it succeeds, it throws something that is not a
 * D1 overload, or a bound is reached. `started` is when the request began (the budget clock).
 * Resolves with the value and the number of attempts; rejects with {@link D1ReadRetryError}.
 */
export async function withD1ReadRetry<T>(
	read: (attempt: number) => Promise<T>,
	started: number,
	policy: D1ReadRetryPolicy = DEFAULT_D1_READ_RETRY
): Promise<{ value: T; attempts: number }> {
	for (let attempt = 1; ; attempt += 1) {
		try {
			return { value: await read(attempt), attempts: attempt };
		} catch (e) {
			if (attempt >= policy.maxAttempts || !isRetryableD1ReadError(e)) throw new D1ReadRetryError(e, attempt);
			const delay = d1ReadRetryDelayMs(attempt, policy);
			if (policy.now() - started + delay >= policy.budgetMs) throw new D1ReadRetryError(e, attempt);
			await policy.sleep(delay);
		}
	}
}
