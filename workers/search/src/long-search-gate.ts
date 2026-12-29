import { toMatch, type SearchMode } from "./query";

/**
 * A limit on long searches, shared by every copy of the search Worker (Api #525, Jon 27 Dec 2026). A long,
 * title-like search matches much of the index; a burst of them overloaded D1. All copies ask one Durable Object for a
 * slot before reading. A held-back search waits its turn and gives up after {@link LONG_SEARCH_MAX_WAIT_MS}.
 * Nothing about the query changes: every word is kept and ranking is as before.
 *
 * A caller that goes away (the api Worker stopped waiting) leaves the queue: otherwise the searches of a burst that
 * nobody is waiting for any more take the starts and slots of the next ones. The Worker hears that on
 * `request.signal` (`enable_request_signal` in wrangler.search.jsonc) and passes it on to the gate.
 *
 * If the gate itself cannot be reached the search runs without a slot: the gate protects D1, it is not a way for
 * search to fail.
 */

/**
 * From this many searched words (stopwords are not counted) a search is long, and takes its turn. Three (Jon, 28 Dec
 * 2026: "Limit 3-word too"): on real D1 with 90,000 synthetic documents seven 3-word searches at once all timed out
 * (Api #525). One and two words are not limited. The api Worker keeps the same number (searchEngine.ts).
 */
export const LONG_SEARCH_MIN_TERMS = 3;
/** Long searches that may read at once. A short search then queues behind at most this many of them. */
export const LONG_SEARCH_CONCURRENCY = 2;
export const LONG_SEARCH_MAX_WAIT_MS = 15_000;
/**
 * Long searches that may start in any {@link LONG_SEARCH_WINDOW_MS} (Jon, 28 Dec 2026: "Cap starts"). D1 refuses
 * work past a budget of its time per 10 s however it is spaced: on the preview database seven long searches one after
 * another got five answers. Four leaves room for the short searches that are not counted.
 */
export const LONG_SEARCH_STARTS_PER_WINDOW = 4;
export const LONG_SEARCH_WINDOW_MS = 10_000;
/** A slot that is never given back (its request was cancelled) is taken back after this. */
export const LONG_SEARCH_LEASE_MS = 10_000;
/** On the 503 of a search that waited out its turn, so the api Worker does not send it again. */
export const SEARCH_BUSY_HEADER = "x-search-busy";

const GATE_NAME = "long-search";

export function isLongSearch(search: string | undefined, searchMode: string | undefined): boolean {
	const mode: SearchMode = searchMode === "all" ? "all" : "any";
	try {
		const matched = toMatch(search ?? "", mode);
		return matched.kind === "match" && matched.terms >= LONG_SEARCH_MIN_TERMS;
	} catch {
		return false; // Too many terms or operators: the search itself refuses it with a 400.
	}
}

/** The one instance that counts the slots. First in, first served. */
export class LongSearchGate {
	private readonly held = new Map<string, ReturnType<typeof setTimeout>>();
	private readonly waiting: (() => void)[] = [];
	/** When the searches of the last window started, oldest first. */
	private starts: number[] = [];
	private windowTimer: ReturnType<typeof setTimeout> | undefined;

	async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);
		if (url.pathname === "/release") {
			this.release(url.searchParams.get("lease") ?? "");
			return new Response(null, { status: 204 });
		}
		const lease = await this.acquire(request.signal);
		return lease === null ? new Response(null, { status: 503 }) : Response.json({ lease });
	}

	private grant(): string {
		const lease = crypto.randomUUID();
		this.starts.push(Date.now());
		this.held.set(lease, setTimeout(() => this.release(lease), LONG_SEARCH_LEASE_MS));
		return lease;
	}

	/** Lets the waiting searches in, oldest first, as far as both limits allow. */
	private admit(): void {
		while (this.waiting.length && this.held.size < LONG_SEARCH_CONCURRENCY) {
			const now = Date.now();
			this.starts = this.starts.filter((at) => now - at < LONG_SEARCH_WINDOW_MS);
			if (this.starts.length >= LONG_SEARCH_STARTS_PER_WINDOW) {
				// Come back when the oldest start leaves the window.
				this.windowTimer ??= setTimeout(() => {
					this.windowTimer = undefined;
					this.admit();
				}, this.starts[0] + LONG_SEARCH_WINDOW_MS - now);
				return;
			}
			this.waiting.shift()!();
		}
	}

	/** Null when the wait ran out, or the caller left while waiting. */
	private acquire(caller: AbortSignal | undefined): Promise<string | null> {
		if (caller?.aborted) return Promise.resolve(null);
		return new Promise((resolve) => {
			const turn = () => {
				clearTimeout(giveUp);
				caller?.removeEventListener("abort", leave);
				resolve(this.grant());
			};
			const leave = () => {
				clearTimeout(giveUp);
				this.waiting.splice(this.waiting.indexOf(turn), 1);
				resolve(null);
			};
			const giveUp = setTimeout(() => {
				caller?.removeEventListener("abort", leave);
				leave();
			}, LONG_SEARCH_MAX_WAIT_MS);
			caller?.addEventListener("abort", leave, { once: true });
			this.waiting.push(turn);
			this.admit();
		});
	}

	private release(lease: string): void {
		const expiry = this.held.get(lease);
		if (expiry === undefined) return;
		clearTimeout(expiry);
		this.held.delete(lease);
		this.admit();
	}
}

export type LongSearchSlot = {
	/** The wait ran out. */
	busy: boolean;
	/** The caller left: there is nobody to read for. */
	gone: boolean;
	release: () => Promise<void>;
};

const noSlot = (state: { busy?: boolean; gone?: boolean } = {}): LongSearchSlot => ({
	busy: false,
	gone: false,
	...state,
	release: async () => {}
});

/** Waits for a slot. Never throws. `caller` is the request's own signal. */
export async function takeLongSearchSlot(
	gate: DurableObjectNamespace | undefined,
	requestId: string | undefined,
	caller?: AbortSignal
): Promise<LongSearchSlot> {
	if (caller?.aborted) return noSlot({ gone: true });
	const failOpen = (reason: string) => {
		console.warn("search: long search gate unavailable", { requestId, reason });
		return noSlot();
	};
	if (!gate) return failOpen("not bound");
	try {
		const stub = gate.get(gate.idFromName(GATE_NAME));
		const response = await stub.fetch("https://gate/acquire", { method: "POST", signal: caller });
		if (response.status === 503) return noSlot(caller?.aborted ? { gone: true } : { busy: true });
		if (!response.ok) return failOpen(`status ${response.status}`);
		const { lease } = (await response.json()) as { lease: string };
		const release = async () => {
			try {
				await stub.fetch(`https://gate/release?lease=${encodeURIComponent(lease)}`, { method: "POST" });
			} catch (e) {
				// The lease expires by itself.
				console.warn("search: long search slot not released", { requestId, reason: e instanceof Error ? e.message : String(e) });
			}
		};
		if (caller?.aborted) {
			await release();
			return noSlot({ gone: true });
		}
		return { busy: false, gone: false, release };
	} catch (e) {
		if (caller?.aborted) return noSlot({ gone: true });
		return failOpen(e instanceof Error ? e.message : String(e));
	}
}
