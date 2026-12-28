import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
