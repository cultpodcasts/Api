import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { Hono } from "hono";
import { search } from "../src/search";
import { SEARCH_PRIMARY_TIMEOUT_MS, SearchEngine } from "../src/searchEngine";
import { DEFAULT_SEARCH_SHADOW_TIMEOUT_MS, runSearchShadow, snapshotSearchResponse } from "../src/searchShadow";
import { shadowDataPoint } from "../src/searchShadowSoak";
import type { Env } from "../src/Env";
import {
	D1_HEDGE_BUDGET_BURST,
	D1_HEDGE_BUDGET_PER_READ,
	D1_HEDGE_DELAY_MS,
	HEDGE_HEADER,
	HEDGE_LOG,
	HEDGE_SKIPPED_LOG,
	HedgeBudget,
	type D1HedgePolicy
} from "../workers/search/src/d1-hedge";
import { DEFAULT_D1_READ_RETRY, D1_READ_RETRY_BUDGET_MS } from "../workers/search/src/d1-read-retry";
import { D1_READ_LOG } from "../workers/search/src/d1-session";
import { docsSearch } from "../workers/search/src/docs-search";
import { SERVICE_UNAVAILABLE } from "../workers/search/src/errors";
import { SLOW_LOG } from "../workers/search/src/request-trace";
import { DEFAULT_RANKING } from "../workers/search/src/ranking";
import { d1, migratedSearchDb, upsertSearchDoc } from "./support/searchD1";

/** RPP #1863, Q-C (Jon, 17 Dec 2026): a hedged D1 read only, no Azure fallback. */

const DELAY = D1_HEDGE_DELAY_MS;

/** How one D1 session's batch behaves: answers after `ms` (with `fail` as its error), or never. */
type Leg = { ms: number; fail?: string } | "hang";

/** A search D1 whose n-th session follows `legs[n]`; later sessions repeat the last. */
function scriptedD1(...legs: Leg[]) {
	const db = migratedSearchDb();
	upsertSearchDoc(db, { id: "ep-1", title: "Leaving the group", series_name: "Cult Talk" }, ["Scientology"]);
	const inner = d1(db);
	const sessions: number[] = [];
	const subjectLookups: number[] = [];
	const binding = {
		withSession(constraint?: string) {
			const index = sessions.length;
			sessions.push(index);
			const leg = legs[Math.min(index, legs.length - 1)];
			const session = inner.withSession(constraint as never);
			return {
				prepare: (sql: string) => {
					if (sql.startsWith("SELECT rowid_ref, subject")) subjectLookups.push(index);
					return session.prepare(sql);
				},
				async batch(statements: D1PreparedStatement[]) {
					if (leg === "hang") return new Promise<never>(() => {});
					await new Promise((r) => setTimeout(r, leg.ms));
					if (leg.fail) throw new Error(leg.fail);
					return session.batch(statements);
				},
				getBookmark: () => null
			};
		}
	} as unknown as D1Database;
	return { binding, sessions, subjectLookups };
}

const policy = (budget = new HedgeBudget()): D1HedgePolicy => ({ delayMs: DELAY, budget });

function searchRequest(body: unknown = { search: "leaving" }, signal?: AbortSignal): Request {
	return new Request("https://search.internal/indexes/cultpodcasts/docs/search", {
		method: "POST",
		body: JSON.stringify(body),
		headers: { "x-request-id": "ray-1" },
		signal
	});
}

function run(binding: D1Database, hedge: D1HedgePolicy = policy(), request: Request = searchRequest()) {
	return docsSearch(request, { SEARCH_DB: binding, searchEnvironment: "production" }, DEFAULT_RANKING, DEFAULT_D1_READ_RETRY, Date.now, hedge);
}

let logs: MockInstance;
let infos: MockInstance;
let errors: MockInstance;

const lines = (spy: MockInstance, message: string) => spy.mock.calls.filter((c) => c[0] === message).map((c) => c[1] as Record<string, unknown>);

beforeEach(() => {
	vi.useFakeTimers();
	logs = vi.spyOn(console, "log").mockImplementation(() => {});
	infos = vi.spyOn(console, "info").mockImplementation(() => {});
	errors = vi.spyOn(console, "error").mockImplementation(() => {});
	vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("the slow-request line (Api #468)", () => {
	it("includes the first read, still running, when the hedge wins", async () => {
		const warns = vi.spyOn(console, "warn").mockImplementation(() => {});
		const { binding } = scriptedD1("hang", { ms: 10 });
		const pending = run(binding);
		await vi.advanceTimersByTimeAsync(DELAY + 10);
		await pending;

		const [slow] = lines(warns, SLOW_LOG);
		expect(slow.hedge).toBe("hedge_won");
		expect(slow.roundTrips).toContainEqual({ name: "batch", attempt: 1, ms: DELAY + 10, pending: true });
		expect(slow.roundTrips).toContainEqual({ name: "batch", attempt: 1, ms: 10, ok: true, hedge: true });
	});
});

describe("when the hedge starts", () => {
	it("does not hedge a read that answers within the delay", async () => {
		const { binding, sessions } = scriptedD1({ ms: DELAY - 1 });
		const pending = run(binding);
		await vi.advanceTimersByTimeAsync(DELAY * 3);
		const resp = await pending;
		expect(resp.status).toBe(200);
		expect(resp.headers.has(HEDGE_HEADER)).toBe(false);
		expect(sessions).toHaveLength(1);
		expect(lines(infos, HEDGE_LOG)).toEqual([]);
		expect(lines(logs, D1_READ_LOG)[0]).not.toHaveProperty("hedge");
	});

	it(`starts a second read on its own session once the first passes ${DELAY} ms, and counts it`, async () => {
		const { binding, sessions } = scriptedD1("hang", { ms: 10 });
		const pending = run(binding);
		await vi.advanceTimersByTimeAsync(DELAY - 1);
		expect(sessions).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(1);
		expect(sessions).toHaveLength(2);
		expect(lines(infos, HEDGE_LOG)).toEqual([expect.objectContaining({ requestId: "ray-1", afterMs: DELAY, engine: "d1" })]);
		await vi.advanceTimersByTimeAsync(10);
		await pending;
	});

	it("does not hedge a read that fails before the delay", async () => {
		const { binding, sessions } = scriptedD1({ ms: 5, fail: "D1_ERROR: Network connection lost." });
		const pending = run(binding);
		await vi.advanceTimersByTimeAsync(DELAY * 3);
		expect((await pending).status).toBe(503);
		expect(sessions).toHaveLength(1);
		expect(lines(infos, HEDGE_LOG)).toEqual([]);
	});
});

describe("the first answer wins", () => {
	it("serves the hedge when it answers first, logged and marked hedge_won", async () => {
		const { binding } = scriptedD1("hang", { ms: 20 });
		const pending = run(binding);
		await vi.advanceTimersByTimeAsync(DELAY + 20);
		const resp = await pending;
		expect(resp.status).toBe(200);
		expect(resp.headers.get(HEDGE_HEADER)).toBe("hedge_won");
		expect(((await resp.json()) as { value: { id: string }[] }).value[0].id).toBe("ep-1");
		const reads = lines(logs, D1_READ_LOG);
		expect(reads).toHaveLength(1);
		expect(reads[0]).toMatchObject({ hedge: "hedge_won", batchMs: 20, status: 200 });
	});

	it("serves the first read when it answers before the hedge, marked primary_won, with one completion line", async () => {
		const { binding } = scriptedD1({ ms: DELAY + 30 }, { ms: 500 });
		const pending = run(binding);
		await vi.advanceTimersByTimeAsync(DELAY * 3);
		const resp = await pending;
		expect(resp.headers.get(HEDGE_HEADER)).toBe("primary_won");
		expect(lines(logs, D1_READ_LOG)).toHaveLength(1);
		expect(lines(logs, D1_READ_LOG)[0]).toMatchObject({ hedge: "primary_won", batchMs: DELAY + 30 });
	});

	it("does not run the losing read's second round trip once the request is answered", async () => {
		const { binding, subjectLookups } = scriptedD1({ ms: DELAY + 500 }, { ms: 10 });
		const pending = run(binding);
		await vi.advanceTimersByTimeAsync(DELAY * 3);
		expect((await pending).status).toBe(200);
		expect(subjectLookups).toEqual([1]);
	});

	it("waits for the other read when one of them fails", async () => {
		const { binding } = scriptedD1({ ms: DELAY + 10, fail: "D1_ERROR: Network connection lost." }, { ms: 200 });
		const pending = run(binding);
		await vi.advanceTimersByTimeAsync(DELAY + 200);
		const resp = await pending;
		expect(resp.status).toBe(200);
		expect(resp.headers.get(HEDGE_HEADER)).toBe("hedge_won");
	});
});

describe("unavailability is still counted", () => {
	it("is a 503 with the first read's failure when both reads fail, marked both_failed", async () => {
		const { binding } = scriptedD1(
			{ ms: DELAY + 100, fail: "D1_ERROR: first read lost" },
			{ ms: 5, fail: "D1_ERROR: hedge lost" }
		);
		const pending = run(binding);
		await vi.advanceTimersByTimeAsync(DELAY + 100);
		const resp = await pending;
		expect(resp.status).toBe(503);
		expect(await resp.json()).toEqual(SERVICE_UNAVAILABLE);
		expect(resp.headers.get(HEDGE_HEADER)).toBe("both_failed");
		expect(lines(errors, "search: D1 failure")).toEqual([
			expect.objectContaining({ errorMessage: "D1_ERROR: first read lost", hedge: "both_failed", status: 503 })
		]);
	});

	it("does not answer at all while both reads are slow, so the caller's timeout counts it", async () => {
		const { binding } = scriptedD1("hang");
		let answered = false;
		void run(binding).then(() => (answered = true));
		await vi.advanceTimersByTimeAsync(SEARCH_PRIMARY_TIMEOUT_MS * 2);
		expect(answered).toBe(false);
		expect(lines(logs, D1_READ_LOG)).toEqual([]);
		expect(lines(infos, HEDGE_LOG)).toHaveLength(1);
	});
});

describe("extra load is bounded", () => {
	it("starts at most one hedge per request, and never retries it", async () => {
		const { binding, sessions } = scriptedD1("hang", { ms: 5, fail: "D1_ERROR: D1 DB is overloaded." });
		void run(binding);
		await vi.advanceTimersByTimeAsync(SEARCH_PRIMARY_TIMEOUT_MS * 2);
		expect(sessions).toHaveLength(2);
	});

	it("does not hedge once the request has seen a D1 overload", async () => {
		const { binding, sessions } = scriptedD1({ ms: 5, fail: "D1_ERROR: D1 DB is overloaded." }, "hang");
		void run(binding);
		await vi.advanceTimersByTimeAsync(DELAY * 3);
		// The first attempt and its one overload retry; no third read.
		expect(sessions).toHaveLength(2);
		expect(lines(infos, HEDGE_LOG)).toEqual([]);
		expect(lines(infos, HEDGE_SKIPPED_LOG)).toEqual([expect.objectContaining({ reason: "overload" })]);
	});

	it("does not hedge for a caller that has already gone", async () => {
		const ctrl = new AbortController();
		const { binding, sessions } = scriptedD1("hang");
		void run(binding, policy(), searchRequest({ search: "leaving" }, ctrl.signal));
		await vi.advanceTimersByTimeAsync(100);
		ctrl.abort();
		await vi.advanceTimersByTimeAsync(DELAY * 3);
		expect(sessions).toHaveLength(1);
		expect(lines(infos, HEDGE_SKIPPED_LOG)).toEqual([expect.objectContaining({ reason: "caller_aborted" })]);
	});

	it("stops hedging when the isolate's budget is spent", async () => {
		const budget = new HedgeBudget(D1_HEDGE_BUDGET_PER_READ, 1);
		const { binding, sessions } = scriptedD1("hang");
		void run(binding, policy(budget));
		void run(binding, policy(budget));
		await vi.advanceTimersByTimeAsync(DELAY);
		expect(sessions).toHaveLength(3);
		expect(lines(infos, HEDGE_SKIPPED_LOG)).toEqual([expect.objectContaining({ reason: "budget" })]);
	});

	it(`lets a storm of slow reads add at most ${D1_HEDGE_BUDGET_BURST} hedges plus one in ten`, () => {
		const budget = new HedgeBudget();
		let hedges = 0;
		for (let i = 0; i < 1000; i += 1) {
			budget.noteRead();
			if (budget.tryTake()) hedges += 1;
		}
		expect(hedges).toBeLessThanOrEqual(D1_HEDGE_BUDGET_BURST + 1000 * D1_HEDGE_BUDGET_PER_READ);
		expect(hedges).toBeGreaterThanOrEqual(1000 * D1_HEDGE_BUDGET_PER_READ);
	});
});

describe("threshold relations", () => {
	it("hedges after overload retries stop starting, and before the api Worker's aborts", () => {
		expect(DELAY).toBeGreaterThanOrEqual(D1_READ_RETRY_BUDGET_MS);
		expect(DELAY).toBeLessThan(DEFAULT_SEARCH_SHADOW_TIMEOUT_MS);
		expect(DELAY).toBeLessThan(SEARCH_PRIMARY_TIMEOUT_MS);
	});
});

/** The api Worker with the real search Worker behind its SEARCH binding. */
function apiEnv(binding: D1Database): Env {
	return {
		apihost: "https://example.search.windows.net/indexes/episode/docs/search?api-version=2026-01-01",
		apikey: "test-key",
		Data: { get: async () => null } as unknown as R2Bucket,
		searchPrimaryEngine: SearchEngine.D1,
		SEARCH: {
			fetch: (url: string, init: RequestInit) => run(binding, policy(), new Request(url, init))
		} as unknown as Fetcher
	} as unknown as Env;
}

function postSearch(env: Env) {
	const app = new Hono<{ Bindings: Env }>();
	app.post("/search", (c) => search(c as never));
	return app.request("/search", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ search: "leaving" }) }, env);
}

describe("no Azure fallback", () => {
	it.each([
		["a slow first read the hedge rescues", [{ ms: 2500 }, { ms: 10 }] as Leg[], 200],
		["both reads failing", [{ ms: DELAY + 10, fail: "D1_ERROR: lost" }, { ms: 10, fail: "D1_ERROR: lost" }] as Leg[], 502],
		["both reads hanging", ["hang"] as Leg[], 504]
	])("never calls Azure on %s", async (_case, legs, status) => {
		const azure = vi.fn();
		vi.stubGlobal("fetch", azure);
		const pending = postSearch(apiEnv(scriptedD1(...legs).binding));
		await vi.advanceTimersByTimeAsync(SEARCH_PRIMARY_TIMEOUT_MS * 3);
		expect((await pending).status).toBe(status);
		expect(azure).not.toHaveBeenCalled();
	});

	it("records the hedge on the served search log line", async () => {
		vi.stubGlobal("fetch", vi.fn());
		const pending = postSearch(apiEnv(scriptedD1("hang", { ms: 10 }).binding));
		await vi.advanceTimersByTimeAsync(DELAY + 10);
		expect((await pending).status).toBe(200);
		expect(infos.mock.calls.map((c) => c[0])).toContainEqual(expect.objectContaining({ d1Hedge: "hedge_won" }));
	});
});

/** Session n: the first read fails after the hedge has started, then the hedge fails. */
const slowFail: Leg = { ms: DELAY + 100, fail: "D1_ERROR: lost" };
const quickFail: Leg = { ms: 5, fail: "D1_ERROR: lost" };

describe("both reads failing reaches the api Worker", () => {
	const searchLines = (spy: MockInstance) => spy.mock.calls.map((c) => c[0] as Record<string, unknown>).filter((row) => row?.route === "/search");

	it("is on the D1-primary error log line as both_failed", async () => {
		vi.stubGlobal("fetch", vi.fn());
		const pending = postSearch(apiEnv(scriptedD1(slowFail, quickFail, slowFail, quickFail).binding));
		await vi.advanceTimersByTimeAsync(SEARCH_PRIMARY_TIMEOUT_MS * 3);
		expect((await pending).status).toBe(502);
		expect(searchLines(errors)).toEqual([expect.objectContaining({ d1Hedge: "both_failed", attempts: 2 })]);
	});

	it("is not left on the log line when a later attempt succeeds", async () => {
		vi.stubGlobal("fetch", vi.fn());
		const pending = postSearch(apiEnv(scriptedD1(slowFail, quickFail, { ms: 10 }).binding));
		await vi.advanceTimersByTimeAsync(SEARCH_PRIMARY_TIMEOUT_MS * 3);
		expect((await pending).status).toBe(200);
		expect(searchLines(infos)).toHaveLength(1);
		expect(searchLines(infos)[0]).not.toHaveProperty("d1Hedge");
	});

	it("is on the shadow sample and its data point, counted as unavailable", async () => {
		const pending = runSearchShadow({
			fetcher: apiEnv(scriptedD1(slowFail, quickFail, slowFail, quickFail).binding).SEARCH,
			url: "https://search/indexes/episode/docs/search",
			requestBody: JSON.stringify({ search: "leaving" }),
			azure: snapshotSearchResponse(200, 100, { value: [{ id: "ep-1" }] }, 10),
			topN: 10,
			timeoutMs: SEARCH_PRIMARY_TIMEOUT_MS,
			sleep: async () => {},
			log: () => {}
		});
		await vi.advanceTimersByTimeAsync(SEARCH_PRIMARY_TIMEOUT_MS * 3);
		const sample = await pending;
		expect(sample.d1).toMatchObject({ status: 503, hedge: "both_failed" });
		expect(sample.slo.d1Unavailable).toBe(true);
		expect(shadowDataPoint(sample).blobs?.[8]).toBe("both_failed");
	});
});

describe("hedges are counted in the soak metrics", () => {
	it("carries the outcome onto the shadow sample and its data point", async () => {
		const { binding } = scriptedD1("hang", { ms: 10 });
		const pending = runSearchShadow({
			fetcher: apiEnv(binding).SEARCH,
			url: "https://search/indexes/episode/docs/search",
			requestBody: JSON.stringify({ search: "leaving" }),
			azure: snapshotSearchResponse(200, 100, { value: [{ id: "ep-1" }] }, 10),
			topN: 10,
			log: () => {}
		});
		await vi.advanceTimersByTimeAsync(DELAY + 10);
		const sample = await pending;
		expect(sample.d1.hedge).toBe("hedge_won");
		expect(sample.slo.d1Unavailable).toBe(false);
		expect(shadowDataPoint(sample).blobs?.[8]).toBe("hedge_won");
	});
});
