/**
 * Hedged D1 read for `docs/search` (RPP #1863, Q-C: Jon, 17 Dec 2026). When the first read has not
 * answered after {@link D1_HEDGE_DELAY_MS}, a second, identical read starts on a fresh read session
 * and the first successful answer wins. D1 is the only source: there is no Azure fallback.
 * Reads only.
 *
 * Why it can help: the slow reads of the soak lose their time outside SQL, in the Worker-to-D1 round
 * trip (`sqlDurationMs` of 1-2 ms on 3 s requests), in 1-3 minute bursts (RPP #1863 findings,
 * 17 Dec). A second request is not certain to escape a burst; of 31 shadow samples that retried in
 * 7 days, 27 recovered, which is evidence that a later, separate request usually gets through.
 *
 * Why 1000 ms: first attempts that answered in 29 Nov - 6 Dec 2026 (6,490) had p95 550 ms, p99
 * 804 ms and max 1,133 ms end to end as the api Worker saw them, and 76 of 10,714 search Worker
 * reads (0.7%) over 7 days took more than 1 s (RPP #1863). So under 1% of healthy-day reads hedge,
 * and a hedge at 1000 ms still has 500 ms (about the p95) before the api Worker's 1.5 s first shadow
 * attempt aborts. It is not below `D1_READ_RETRY_BUDGET_MS`, so overload retries have stopped
 * starting by the time a hedge does. Tests pin both relations.
 *
 * Bounds on extra load:
 * - at most one hedge per request, and the hedge is never retried;
 * - no hedge once the request has seen a D1 overload, or when the caller has gone;
 * - a per-isolate budget ({@link HedgeBudget}): each request earns
 *   {@link D1_HEDGE_BUDGET_PER_READ} of a hedge, up to {@link D1_HEDGE_BUDGET_BURST} saved, so a
 *   burst that makes every read slow adds about 10% load, not 100%.
 */
export const D1_HEDGE_DELAY_MS = 1000;
export const D1_HEDGE_BUDGET_PER_READ = 0.1;
export const D1_HEDGE_BUDGET_BURST = 10;

/** Written when a hedge starts, so a hedge is counted even if the request never completes. */
export const HEDGE_LOG = "search: d1 hedge";
/** Written when a read was slow enough to hedge but a bound stopped it. */
export const HEDGE_SKIPPED_LOG = "search: d1 hedge skipped";
/** Response header carrying {@link HedgeOutcome} to the api Worker (absent when no hedge ran). */
export const HEDGE_HEADER = "x-search-hedge";

export enum HedgeOutcome {
	PrimaryWon = "primary_won",
	HedgeWon = "hedge_won",
	/** Both reads failed: the request is a 503 and counts as unavailable. */
	BothFailed = "both_failed"
}

export enum HedgeSkip {
	Budget = "budget",
	Overload = "overload",
	CallerAborted = "caller_aborted",
	/** A second read of a long search would run outside the shared limit (Api #525). */
	LongSearch = "long_search"
}

/** Token bucket in tenths of a hedge, so the arithmetic is exact. */
export class HedgeBudget {
	private units: number;

	constructor(
		readonly perRead: number = D1_HEDGE_BUDGET_PER_READ,
		readonly burst: number = D1_HEDGE_BUDGET_BURST
	) {
		this.units = this.capacity();
	}

	private capacity(): number {
		return Math.round(this.burst / this.perRead);
	}

	/** Call once per request, hedged or not. */
	noteRead(): void {
		this.units = Math.min(this.capacity(), this.units + 1);
	}

	/** Spends one hedge if there is one to spend. */
	tryTake(): boolean {
		const cost = Math.round(1 / this.perRead);
		if (this.units < cost) return false;
		this.units -= cost;
		return true;
	}
}

export type D1HedgePolicy = {
	delayMs: number;
	budget: HedgeBudget;
};

/** One budget per isolate. */
export const DEFAULT_D1_HEDGE: D1HedgePolicy = {
	delayMs: D1_HEDGE_DELAY_MS,
	budget: new HedgeBudget()
};

export type HedgedRead<T> = {
	/** The first read, including any overload retries. */
	primary: () => Promise<T>;
	/** The second read: one attempt on a fresh session. */
	hedge: () => Promise<T>;
	/** Asked when the delay passes; a reason here means no hedge. */
	blocked?: () => HedgeSkip | undefined;
	onHedge?: () => void;
	onSkip?: (reason: HedgeSkip) => void;
	/** Both reads failed (the rejection is the primary's error). */
	onBothFailed?: () => void;
};

/**
 * Runs `primary`, and `hedge` beside it if `primary` has neither answered nor failed after
 * `policy.delayMs`. The first success wins. A failure is not an answer: while the other read is
 * still running it is waited for. When both fail, rejects with the primary's error, so the caller
 * reports the same failure it would have without a hedge. A primary that fails before the delay
 * is not hedged. The losing read cannot be cancelled (D1 has no abort); its result is ignored.
 */
export function withHedgedD1Read<T>(read: HedgedRead<T>, policy: D1HedgePolicy): Promise<{ value: T; hedge?: HedgeOutcome }> {
	policy.budget.noteRead();
	return new Promise((resolve, reject) => {
		let done = false;
		let hedged = false;
		let primaryFailed: { error: unknown } | undefined;
		let hedgeFailed = false;

		const win = (value: T, outcome: HedgeOutcome) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			resolve(hedged ? { value, hedge: outcome } : { value });
		};
		const lose = () => {
			if (done || !primaryFailed || (hedged && !hedgeFailed)) return;
			done = true;
			clearTimeout(timer);
			if (hedged) read.onBothFailed?.();
			reject(primaryFailed.error);
		};
		const startHedge = () => {
			if (done) return;
			const reason = read.blocked?.() ?? (policy.budget.tryTake() ? undefined : HedgeSkip.Budget);
			if (reason !== undefined) {
				read.onSkip?.(reason);
				return;
			}
			hedged = true;
			read.onHedge?.();
			read.hedge().then(
				(value) => win(value, HedgeOutcome.HedgeWon),
				() => {
					hedgeFailed = true;
					lose();
				}
			);
		};

		const timer = setTimeout(startHedge, policy.delayMs);
		read.primary().then(
			(value) => win(value, HedgeOutcome.PrimaryWon),
			(error) => {
				primaryFailed = { error };
				lose();
			}
		);
	});
}
