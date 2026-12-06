import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import {
	D1_READ_MAX_ATTEMPTS,
	D1ReadRetryError,
	d1ReadRetryDelayMs,
	isRetryableD1ReadError,
	withD1ReadRetry,
	type D1ReadRetryPolicy
} from "../workers/search/src/d1-read-retry";
import { D1_READ_LOG } from "../workers/search/src/d1-session";
import { docsSearch } from "../workers/search/src/docs-search";
import type { SearchEnv } from "../workers/search/src/env";
import { SearchRequestError, SERVICE_UNAVAILABLE } from "../workers/search/src/errors";
import { DEFAULT_RANKING } from "../workers/search/src/ranking";
import { d1, d1Spy, migratedSearchDb, upsertSearchDoc } from "./support/searchD1";

/** Api #346 (B): the search Worker retries a D1 overload on reads, bounded and with jitter. */

const OVERLOAD = "D1_ERROR: D1 DB is overloaded. Too many resources consumed within a 10 second window.";

function policy(overrides: Partial<D1ReadRetryPolicy> = {}): D1ReadRetryPolicy & { sleeps: number[] } {
	const sleeps: number[] = [];
	return {
		maxAttempts: 3,
		baseDelayMs: 100,
		budgetMs: 1000,
		sleep: async (ms) => {
			sleeps.push(ms);
		},
		random: () => 0.5,
		now: () => 0,
		...overrides,
		sleeps
	};
}

describe("isRetryableD1ReadError", () => {
	it.each([
		OVERLOAD,
		"D1_ERROR: D1 DB is overloaded. Too many requests queued.",
		"D1 is overloaded"
	])("retries a D1 overload: %s", (message) => {
		expect(isRetryableD1ReadError(new Error(message))).toBe(true);
	});

	it.each([
		["a bad request", new SearchRequestError("filter has too many values")],
		["a missing schema", new Error("D1_ERROR: no such table: search_docs")],
		["a generic D1 failure", new Error("D1_ERROR: Network connection lost.")],
		["a non-Error", "boom"]
	])("does not retry %s", (_label, e) => {
		expect(isRetryableD1ReadError(e)).toBe(false);
	});
});

describe("d1ReadRetryDelayMs", () => {
	it("doubles per retry and stays within [0.5, 1.0] of the ceiling", () => {
		expect(d1ReadRetryDelayMs(1, { baseDelayMs: 100, random: () => 0 })).toBe(50);
		expect(d1ReadRetryDelayMs(1, { baseDelayMs: 100, random: () => 0.999999 })).toBe(100);
		expect(d1ReadRetryDelayMs(2, { baseDelayMs: 100, random: () => 0 })).toBe(100);
		expect(d1ReadRetryDelayMs(2, { baseDelayMs: 100, random: () => 0.999999 })).toBe(200);
	});

	it("clamps a jitter source outside [0, 1)", () => {
		expect(d1ReadRetryDelayMs(1, { baseDelayMs: 100, random: () => -3 })).toBe(50);
		expect(d1ReadRetryDelayMs(1, { baseDelayMs: 100, random: () => 7 })).toBe(100);
	});
});

describe("withD1ReadRetry", () => {
	it("returns the first answer without waiting", async () => {
		const p = policy();
		const read = vi.fn(async () => "ok");
		await expect(withD1ReadRetry(read, 0, p)).resolves.toEqual({ value: "ok", attempts: 1 });
		expect(read).toHaveBeenCalledTimes(1);
		expect(p.sleeps).toEqual([]);
	});

	it("retries an overload with a jittered, growing pause and returns the later answer", async () => {
		const p = policy();
		let calls = 0;
		const read = vi.fn(async (attempt: number) => {
			calls += 1;
			if (calls < 3) throw new Error(OVERLOAD);
			return `answer on attempt ${attempt}`;
		});
		await expect(withD1ReadRetry(read, 0, p)).resolves.toEqual({ value: "answer on attempt 3", attempts: 3 });
		expect(read.mock.calls.map((c) => c[0])).toEqual([1, 2, 3]);
		expect(p.sleeps).toEqual([75, 150]);
	});

	it("gives up after maxAttempts and reports how many ran", async () => {
		const p = policy();
		const read = vi.fn(async () => {
			throw new Error(OVERLOAD);
		});
		const err = await withD1ReadRetry(read, 0, p).catch((e) => e);
		expect(err).toBeInstanceOf(D1ReadRetryError);
		expect(err.attempts).toBe(3);
		expect(err.message).toBe(OVERLOAD);
		expect((err.lastError as Error).message).toBe(OVERLOAD);
		expect(read).toHaveBeenCalledTimes(3);
		expect(p.sleeps).toHaveLength(2);
	});

	it("fails at once on an error that is not an overload", async () => {
		const p = policy();
		const bad = new SearchRequestError("bad filter");
		const read = vi.fn(async () => {
			throw bad;
		});
		const err = await withD1ReadRetry(read, 0, p).catch((e) => e);
		expect(err.attempts).toBe(1);
		expect(err.lastError).toBe(bad);
		expect(p.sleeps).toEqual([]);
	});

	it("does not start an attempt that would run past the time budget", async () => {
		// 950 ms already gone; the next pause (75 ms) would end past the 1000 ms budget.
		const p = policy({ now: () => 950 });
		const read = vi.fn(async () => {
			throw new Error(OVERLOAD);
		});
		const err = await withD1ReadRetry(read, 0, p).catch((e) => e);
		expect(err.attempts).toBe(1);
		expect(read).toHaveBeenCalledTimes(1);
		expect(p.sleeps).toEqual([]);
	});

	it("defaults to three attempts", () => {
		expect(D1_READ_MAX_ATTEMPTS).toBe(3);
	});
});

describe("docs/search retries a D1 overload (reads only)", () => {
	let log: MockInstance;
	let error: MockInstance;
	beforeEach(() => {
		log = vi.spyOn(console, "log").mockImplementation(() => {});
		error = vi.spyOn(console, "error").mockImplementation(() => {});
	});
	afterEach(() => {
		log.mockRestore();
		error.mockRestore();
	});

	function seededDb() {
		const db = migratedSearchDb();
		upsertSearchDoc(db, { id: "ep-1", title: "Scientology and the Sea Org", series_name: "Cult Talk" }, ["Scientology"]);
		return db;
	}

	/** The real test adapter, with the first `failures` session batches throwing `message`. */
	function flaky(failures: number, spy = d1Spy(), message = OVERLOAD): D1Database {
		const inner = d1(seededDb(), { spy });
		let left = failures;
		return {
			...inner,
			withSession(constraint?: string) {
				const session = inner.withSession(constraint as D1SessionConstraint);
				return {
					...session,
					prepare: session.prepare.bind(session),
					async batch(statements: D1PreparedStatement[]) {
						if (left > 0) {
							left -= 1;
							throw new Error(message);
						}
						return session.batch(statements);
					}
				} as unknown as D1DatabaseSession;
			}
		} as unknown as D1Database;
	}

	const post = (env: SearchEnv, body: unknown, retry: D1ReadRetryPolicy) =>
		docsSearch(
			new Request("https://search.internal/indexes/cultpodcasts/docs/search", { method: "POST", body: JSON.stringify(body) }),
			env,
			DEFAULT_RANKING,
			retry
		);

	it("answers 200 after one overload, on a fresh read session, and logs the retry", async () => {
		const spy = d1Spy();
		const p = policy({ now: Date.now });
		const resp = await post({ SEARCH_DB: flaky(1, spy) }, { filter: "seriesName eq 'Cult Talk'", count: true }, p);
		expect(resp.status).toBe(200);
		const body = (await resp.json()) as { value: { id: string }[]; "@odata.count": number };
		expect(body.value.map((d) => d.id)).toEqual(["ep-1"]);
		expect(spy.sessions).toEqual(["first-unconstrained", "first-unconstrained"]);
		expect(p.sleeps).toEqual([75]);
		const reads = log.mock.calls.filter((c) => c[0] === D1_READ_LOG);
		expect(reads).toHaveLength(1);
		expect(reads[0][1]).toMatchObject({ status: 200, attempts: 2, retryCount: 1 });
		expect(error).not.toHaveBeenCalled();
	});

	it("returns the generic 503 after the last attempt and logs attempts and retryCount", async () => {
		const p = policy({ now: Date.now });
		const resp = await post({ SEARCH_DB: flaky(10) }, { filter: "seriesName eq 'Cult Talk'" }, p);
		expect(resp.status).toBe(503);
		expect(await resp.json()).toEqual(SERVICE_UNAVAILABLE);
		expect(error).toHaveBeenCalledTimes(1);
		expect(error).toHaveBeenCalledWith(
			"search: D1 failure",
			expect.objectContaining({ errorClass: "d1_overloaded", attempts: 3, retryCount: 2, status: 503 })
		);
	});

	it("does not retry a D1 error that is not an overload", async () => {
		const spy = d1Spy();
		const p = policy({ now: Date.now });
		const resp = await post({ SEARCH_DB: flaky(1, spy, "D1_ERROR: no such table: search_docs") }, { search: "scientology" }, p);
		expect(resp.status).toBe(503);
		expect(spy.sessions).toHaveLength(1);
		expect(p.sleeps).toEqual([]);
		expect(error).toHaveBeenCalledWith(
			"search: D1 failure",
			expect.objectContaining({ errorClass: "d1_error", attempts: 1, retryCount: 0 })
		);
	});

	it("does not retry a bad request (400)", async () => {
		const spy = d1Spy();
		const p = policy({ now: Date.now });
		const resp = await post({ SEARCH_DB: flaky(0, spy) }, { filter: "seriesName eq" }, p);
		expect(resp.status).toBe(400);
		expect(spy.sessions).toHaveLength(1);
		expect(p.sleeps).toEqual([]);
	});
});
