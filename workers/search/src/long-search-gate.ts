import { toMatch, type SearchMode } from "./query";

/**
 * A limit on long searches, shared by every copy of the search Worker (Api #525, Jon 27 Dec 2026). A long,
 * title-like search matches much of the index; a burst of them overloaded D1. All copies ask one Durable Object for a
 * slot before reading. A held-back search waits its turn and gives up after {@link LONG_SEARCH_MAX_WAIT_MS}.
 * Nothing about the query changes: every word is kept and ranking is as before.
 *
 * If the gate itself cannot be reached the search runs without a slot: the gate protects D1, it is not a way for
 * search to fail.
 */

/**
 * From this many searched words (stopwords are not counted) a search is long. Over 30,000 synthetic documents one
 * word cost about 90 ms, two or three 170 ms, five 280 ms and twelve 410 ms (harness/long-search.harness.ts).
 * Five leaves the usual name or topic search unlimited. The api Worker keeps the same number (searchEngine.ts).
 */
export const LONG_SEARCH_MIN_TERMS = 5;
/** Long searches that may read at once. A short search then queues behind at most this many of them. */
export const LONG_SEARCH_CONCURRENCY = 2;
export const LONG_SEARCH_MAX_WAIT_MS = 15_000;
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

	async fetch(request: Request): Promise<Response> {
		const url = new URL(request.url);
		if (url.pathname === "/release") {
			this.release(url.searchParams.get("lease") ?? "");
			return new Response(null, { status: 204 });
		}
		const lease = await this.acquire();
		return lease === null ? new Response(null, { status: 503 }) : Response.json({ lease });
	}

	private grant(): string {
		const lease = crypto.randomUUID();
		this.held.set(lease, setTimeout(() => this.release(lease), LONG_SEARCH_LEASE_MS));
		return lease;
	}

	private acquire(): Promise<string | null> {
		if (this.held.size < LONG_SEARCH_CONCURRENCY) return Promise.resolve(this.grant());
		return new Promise((resolve) => {
			const turn = () => {
				clearTimeout(giveUp);
				resolve(this.grant());
			};
			const giveUp = setTimeout(() => {
				this.waiting.splice(this.waiting.indexOf(turn), 1);
				resolve(null);
			}, LONG_SEARCH_MAX_WAIT_MS);
			this.waiting.push(turn);
		});
	}

	private release(lease: string): void {
		const expiry = this.held.get(lease);
		if (expiry === undefined) return;
		clearTimeout(expiry);
		this.held.delete(lease);
		this.waiting.shift()?.();
	}
}

export type LongSearchSlot = { busy: boolean; release: () => Promise<void> };

const NO_SLOT: LongSearchSlot = { busy: false, release: async () => {} };

/** Waits for a slot. Never throws; `busy` when the wait ran out. */
export async function takeLongSearchSlot(
	gate: DurableObjectNamespace | undefined,
	requestId: string | undefined
): Promise<LongSearchSlot> {
	const failOpen = (reason: string) => {
		console.warn("search: long search gate unavailable", { requestId, reason });
		return NO_SLOT;
	};
	if (!gate) return failOpen("not bound");
	try {
		const stub = gate.get(gate.idFromName(GATE_NAME));
		const response = await stub.fetch("https://gate/acquire", { method: "POST" });
		if (response.status === 503) return { busy: true, release: async () => {} };
		if (!response.ok) return failOpen(`status ${response.status}`);
		const { lease } = (await response.json()) as { lease: string };
		return {
			busy: false,
			release: async () => {
				try {
					await stub.fetch(`https://gate/release?lease=${encodeURIComponent(lease)}`, { method: "POST" });
				} catch (e) {
					// The lease expires by itself.
					console.warn("search: long search slot not released", { requestId, reason: e instanceof Error ? e.message : String(e) });
				}
			}
		};
	} catch (e) {
		return failOpen(e instanceof Error ? e.message : String(e));
	}
}
