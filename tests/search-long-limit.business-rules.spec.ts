import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { docsSearch } from "../workers/search/src/docs-search";
import type { SearchEnv } from "../workers/search/src/env";
import { runSearchShadow, snapshotSearchResponse, type SearchShadowLog } from "../src/searchShadow";
import {
	isLongSearch,
	LONG_SEARCH_CONCURRENCY,
	LONG_SEARCH_LEASE_MS,
	LONG_SEARCH_MAX_WAIT_MS,
	LONG_SEARCH_MIN_TERMS,
	LONG_SEARCH_STARTS_PER_WINDOW,
	LONG_SEARCH_WINDOW_MS,
	LongSearchGate,
	SEARCH_BUSY_HEADER,
	takeLongSearchSlot
} from "../workers/search/src/long-search-gate";
import {
	D1SearchFetchError,
	d1PrimaryIsRetriable,
	mayBeLongSearch,
	SEARCH_BUSY_HEADER as API_BUSY_HEADER,
	SEARCH_LONG_MIN_WORDS,
	SEARCH_PRIMARY_LONG_TIMEOUT_MS
} from "../src/searchEngine";
import { d1, d1Spy, migratedSearchDb } from "./support/searchD1";

/** Api#525: long searches take turns, the limit is one for all copies of the search Worker. */

/** A namespace with one gate, as Durable Objects give one instance per name. */
function namespace(gate = new LongSearchGate()) {
	const names: string[] = [];
	const ns = {
		idFromName: (name: string) => (names.push(name), name),
		get: () => ({ fetch: (url: string, init?: RequestInit) => gate.fetch(new Request(url, init)) })
	} as unknown as DurableObjectNamespace;
	return { ns, names };
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("which searches are long", () => {
	it.each([
		["one two", false],
		["one two three", true],
		["the life of the leader in a camp", true],
		["the life of the leader", false],
		["", false]
	])("%j: %s", (text, long) => {
		expect(isLongSearch(text, "any")).toBe(long);
	});

	it.each(["a b-c d e f", "one two three four five", '"one two" three four five six', "alpha|beta+gamma delta epsilon"])(
		"the api Worker never treats %j as short when the search Worker holds it back",
		(text) => {
			expect(SEARCH_LONG_MIN_WORDS).toBe(LONG_SEARCH_MIN_TERMS);
			if (isLongSearch(text, "any")) expect(mayBeLongSearch(text)).toBe(true);
		}
	);

	it("gives a long search longer than the wait, and does not resend one that waited out its turn", () => {
		expect(SEARCH_PRIMARY_LONG_TIMEOUT_MS).toBeGreaterThan(LONG_SEARCH_MAX_WAIT_MS);
		expect(API_BUSY_HEADER).toBe(SEARCH_BUSY_HEADER);
		const failure = { ok: false as const, error: D1SearchFetchError.Status, status: 503, latencyMs: 1 };
		expect(d1PrimaryIsRetriable(failure)).toBe(true);
		expect(d1PrimaryIsRetriable({ ...failure, busy: true })).toBe(false);
	});
});

describe("the shared gate", () => {
	it("lets only so many read at once, and the next in when one is done, first come first served", async () => {
		const { ns, names } = namespace();
		const first = await takeLongSearchSlot(ns, "1");
		for (let i = 1; i < LONG_SEARCH_CONCURRENCY; i++) await takeLongSearchSlot(ns, "x");
		const order: string[] = [];
		const third = takeLongSearchSlot(ns, "3").then((slot) => (order.push("third"), slot));
		const fourth = takeLongSearchSlot(ns, "4").then((slot) => (order.push("fourth"), slot));
		await vi.advanceTimersByTimeAsync(100);
		expect(order).toEqual([]);

		await first.release();
		await vi.advanceTimersByTimeAsync(0);

		expect(order).toEqual(["third"]);
		expect((await third).busy).toBe(false);
		await (await third).release();
		expect((await fourth).busy).toBe(false);
		expect(new Set(names)).toEqual(new Set(["long-search"]));
	});

	it("gives up after the longest wait", async () => {
		const { ns } = namespace();
		const held = [];
		for (let i = 0; i < LONG_SEARCH_CONCURRENCY; i++) held.push(await takeLongSearchSlot(ns, "x"));
		// The first two queued get in when the unreturned slots lapse; the next two run out of time.
		const queued = Array.from({ length: LONG_SEARCH_CONCURRENCY * 2 }, () => takeLongSearchSlot(ns, "q"));

		await vi.advanceTimersByTimeAsync(LONG_SEARCH_MAX_WAIT_MS);

		const results = await Promise.all(queued);
		expect(results.filter((slot) => slot.busy)).toHaveLength(LONG_SEARCH_CONCURRENCY);
	});

	/** Takes and at once gives back a slot, recording when each got in. */
	const run = (ns: DurableObjectNamespace, count: number) => {
		const began = Date.now();
		const inAt: (number | "busy")[] = [];
		for (let i = 0; i < count; i++) {
			void takeLongSearchSlot(ns, String(i)).then(async (slot) => {
				inAt[i] = slot.busy ? "busy" : Date.now() - began;
				await slot.release();
			});
		}
		return inAt;
	};

	it("starts only so many in any window, however quickly each finishes, and the rest when the window moves", async () => {
		const { ns } = namespace();
		const inAt = run(ns, LONG_SEARCH_STARTS_PER_WINDOW + 3);

		await vi.advanceTimersByTimeAsync(LONG_SEARCH_WINDOW_MS - 1);
		expect(inAt.filter((at) => at !== undefined)).toEqual(Array(LONG_SEARCH_STARTS_PER_WINDOW).fill(0));
		await vi.advanceTimersByTimeAsync(1);

		expect(inAt.slice(LONG_SEARCH_STARTS_PER_WINDOW)).toEqual(Array(3).fill(LONG_SEARCH_WINDOW_MS));
	});

	it("counts the starts of any 10 seconds, not of fixed blocks", async () => {
		const { ns } = namespace();
		await vi.advanceTimersByTimeAsync(7_000);
		run(ns, LONG_SEARCH_STARTS_PER_WINDOW);
		await vi.advanceTimersByTimeAsync(5_000);

		const later = run(ns, 1);
		await vi.advanceTimersByTimeAsync(LONG_SEARCH_WINDOW_MS);

		expect(later).toEqual([LONG_SEARCH_WINDOW_MS - 5_000]);
	});

	it("answers busy to the searches no window reaches within the longest wait", async () => {
		const { ns } = namespace();
		const inAt = run(ns, LONG_SEARCH_STARTS_PER_WINDOW * 2 + 2);

		await vi.advanceTimersByTimeAsync(LONG_SEARCH_MAX_WAIT_MS);

		expect(inAt.slice(LONG_SEARCH_STARTS_PER_WINDOW * 2)).toEqual(["busy", "busy"]);
	});

	it("takes back a slot that was never given back", async () => {
		const { ns } = namespace();
		for (let i = 0; i < LONG_SEARCH_CONCURRENCY; i++) await takeLongSearchSlot(ns, "lost");
		const next = takeLongSearchSlot(ns, "next");

		await vi.advanceTimersByTimeAsync(LONG_SEARCH_LEASE_MS);

		expect((await next).busy).toBe(false);
	});

	it.each([
		["is not bound", undefined],
		["cannot be reached", { idFromName: () => "x", get: () => ({ fetch: async () => { throw new Error("down"); } }) }]
	])("lets the search run when the gate %s", async (_name, ns) => {
		const slot = await takeLongSearchSlot(ns as unknown as DurableObjectNamespace | undefined, "1");

		expect(slot.busy).toBe(false);
		await slot.release();
	});
});

describe("a caller that has gone (Api #525)", () => {
	/** Fills the window, so the next search has to wait for it to move. */
	const fillWindow = async (ns: DurableObjectNamespace) => {
		for (let i = 0; i < LONG_SEARCH_STARTS_PER_WINDOW; i++) await (await takeLongSearchSlot(ns, "x")).release();
	};

	it("leaves the queue at once: it takes no start and holds no slot from those behind it", async () => {
		const { ns } = namespace();
		await fillWindow(ns);
		const callers = Array.from({ length: LONG_SEARCH_STARTS_PER_WINDOW * LONG_SEARCH_CONCURRENCY }, () => new AbortController());
		const gone = callers.map((caller, i) => takeLongSearchSlot(ns, String(i), caller.signal));
		let next: number | undefined;
		const began = Date.now();
		void takeLongSearchSlot(ns, "next").then(() => (next = Date.now() - began));
		await vi.advanceTimersByTimeAsync(1_500);

		callers.forEach((caller) => caller.abort());
		await vi.advanceTimersByTimeAsync(LONG_SEARCH_WINDOW_MS);

		expect((await Promise.all(gone)).every((slot) => slot.gone)).toBe(true);
		expect(next).toBe(LONG_SEARCH_WINDOW_MS);
	});

	it("is not let through without a slot, as an unreachable gate would let it", async () => {
		const { ns } = namespace();
		const caller = new AbortController();
		caller.abort();

		const slot = await takeLongSearchSlot(ns, "1", caller.signal);

		expect(slot).toMatchObject({ gone: true, busy: false });
		expect(console.warn).not.toHaveBeenCalled();
	});

	it("is not read for on D1", async () => {
		vi.spyOn(console, "info").mockImplementation(() => {});
		const spy = d1Spy();
		const { ns } = namespace();
		const caller = new AbortController();
		caller.abort();

		await docsSearch(
			new Request("https://search/indexes/x/docs/search", {
				method: "POST",
				body: JSON.stringify({ search: "one two three" }),
				signal: caller.signal
			}),
			{ SEARCH_DB: d1(migratedSearchDb(), { spy }), LONG_SEARCH_GATE: ns, searchEnvironment: "local" } as unknown as SearchEnv
		);

		expect(spy.sessions).toEqual([]);
	});

	it("is noticed by the search Worker: its config sends the abort on request.signal", () => {
		const config = readFileSync(resolve(process.cwd(), "wrangler.search.jsonc"), "utf8");
		expect(config).toContain('"compatibility_flags": ["enable_request_signal"]');
	});
});

describe("the shadow of a long search (Api #525)", () => {
	const shadow = (fetch: (url: string, init?: RequestInit) => Promise<Response>, logs: SearchShadowLog[], long: boolean) =>
		runSearchShadow({
			fetcher: { fetch } as unknown as Fetcher,
			url: "https://search/indexes/test/docs/search",
			requestBody: "{}",
			azure: snapshotSearchResponse(200, 20, { value: [] }, 10),
			topN: 10,
			timeoutMs: 1_500,
			retryTimeoutMs: 5_000,
			long,
			sleep: async () => {},
			log: (row) => logs.push(row)
		});
	const answersAfter = (ms: number, response: () => Response) => () =>
		new Promise<Response>((resolve) => setTimeout(() => resolve(response()), ms));

	it("waits as long as a D1-primary search would, and sees the answer of one that waited its turn", async () => {
		const fetch = vi.fn(answersAfter(LONG_SEARCH_WINDOW_MS + 1_000, () => Response.json({ value: [] })));
		const logs: SearchShadowLog[] = [];

		const done = shadow(fetch, logs, true);
		await vi.advanceTimersByTimeAsync(SEARCH_PRIMARY_LONG_TIMEOUT_MS);

		expect((await done).d1.status).toBe(200);
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it("is not sent again after a timeout: it would queue a second time", async () => {
		const fetch = vi.fn(() => new Promise<Response>(() => {}));
		const logs: SearchShadowLog[] = [];

		const done = shadow(fetch, logs, true);
		await vi.advanceTimersByTimeAsync(SEARCH_PRIMARY_LONG_TIMEOUT_MS);

		expect(await done).toMatchObject({ attempts: 1, d1: { error: "timeout" } });
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it("is not sent again when it waited out its turn, and is logged as busy", async () => {
		const fetch = vi.fn(async () => new Response(null, { status: 503, headers: { [SEARCH_BUSY_HEADER]: "1" } }));
		const logs: SearchShadowLog[] = [];

		const payload = await shadow(fetch, logs, true);

		expect(payload).toMatchObject({ attempts: 1, d1: { status: 503, error: "busy" }, slo: { d1Unavailable: true } });
		expect(fetch).toHaveBeenCalledTimes(1);
	});

	it("leaves a short search's budgets and retry as they were", async () => {
		const fetch = vi.fn(() => new Promise<Response>(() => {}));
		const logs: SearchShadowLog[] = [];

		const done = shadow(fetch, logs, false);
		await vi.advanceTimersByTimeAsync(1_500 + 5_000);

		expect(await done).toMatchObject({ attempts: 2, retryReason: "timeout" });
	});
});
