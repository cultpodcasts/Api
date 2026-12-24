import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { D1_READ_LOG } from "../workers/search/src/d1-session";
import { docsSearch } from "../workers/search/src/docs-search";
import type { SearchEnv } from "../workers/search/src/env";
import { SERVICE_UNAVAILABLE } from "../workers/search/src/errors";
import searchWorker from "../workers/search/src/index";
import {
	ARRIVAL_LOG,
	CALLER_ABORT_LOG,
	SLOW_LOG,
	SLOW_REQUEST_MS
} from "../workers/search/src/request-trace";
import { d1, migratedSearchDb, upsertSearchDoc } from "./support/searchD1";

/**
 * Api #392 (RPP #1863): the search Worker logs where a request arrived and how long each D1 round
 * trip took, so a failed shadow sample leaves a line. Logging only: no response, retry or query changes.
 */

const URL_SEARCH = "https://search.internal/indexes/cultpodcasts/docs/search";

function seededDb() {
	const db = migratedSearchDb();
	upsertSearchDoc(db, { id: "ep-1", title: "Scientology and the Sea Org", series_name: "Cult Talk" }, ["Scientology"]);
	upsertSearchDoc(db, { id: "ep-2", title: "Leaving Scientology", series_name: "Cult Talk", release: "2026-11-02T00:00:00Z" }, ["Scientology"]);
	return db;
}

/** A request as the runtime delivers it over a service binding: `cf.colo` present. */
function request(body: unknown, init: { requestId?: string; colo?: string; signal?: AbortSignal } = {}): Request {
	const req = new Request(URL_SEARCH, {
		method: "POST",
		body: JSON.stringify(body),
		headers: init.requestId ? { "x-request-id": init.requestId } : {},
		signal: init.signal
	});
	if (init.colo) Object.defineProperty(req, "cf", { value: { colo: init.colo } });
	return req;
}

/** Wraps a D1 so a round trip costs a scripted number of ms on a fake clock, and counts round trips. */
function timedD1(clock: { now: number }, cost: { batch: number; subjects: number }, options: { failBatch?: string } = {}) {
	const inner = d1(seededDb());
	const trips: string[] = [];
	let inBatch = false;
	const wrapped = {
		withSession(constraint?: string) {
			const session = inner.withSession(constraint as never);
			return {
				prepare(sql: string) {
					const stmt = session.prepare(sql);
					return new Proxy(stmt, {
						get(target, prop, receiver) {
							if (prop === "all") {
								return async () => {
									if (!inBatch) {
										trips.push("subjects");
										clock.now += cost.subjects;
									}
									return (target as D1PreparedStatement).all();
								};
							}
							const v = Reflect.get(target, prop, receiver);
							return typeof v === "function" ? (...a: unknown[]) => { const r = v.apply(target, a); return r === target ? receiver : r; } : v;
						}
					});
				},
				async batch(statements: D1PreparedStatement[]) {
					trips.push("batch");
					clock.now += cost.batch;
					if (options.failBatch) throw new Error(options.failBatch);
					inBatch = true;
					try {
						return await session.batch(statements);
					} finally {
						inBatch = false;
					}
				},
				getBookmark: () => null
			};
		}
	} as unknown as D1Database;
	return { db: wrapped, trips };
}

describe("search Worker request tracing (Api #392)", () => {
	let log: MockInstance;
	let info: MockInstance;
	let warn: MockInstance;
	let error: MockInstance;
	beforeEach(() => {
		log = vi.spyOn(console, "log").mockImplementation(() => {});
		info = vi.spyOn(console, "info").mockImplementation(() => {});
		warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		error = vi.spyOn(console, "error").mockImplementation(() => {});
	});
	afterEach(() => vi.restoreAllMocks());

	const lines = (spy: MockInstance, message: string) => spy.mock.calls.filter((c) => c[0] === message).map((c) => c[1] as Record<string, unknown>);

	it("logs an arrival line, with requestId, route, colo and handler start, before any D1 work", async () => {
		const clock = { now: Date.parse("2026-12-17T10:00:00.000Z") };
		const { db, trips } = timedD1(clock, { batch: 5, subjects: 3 });
		let tripsAtArrival = -1;
		info.mockImplementation((message: unknown) => {
			if (message === ARRIVAL_LOG) tripsAtArrival = trips.length;
		});
		const resp = await docsSearch(request({ search: "scientology" }, { requestId: "ray-1", colo: "LHR" }), { SEARCH_DB: db, searchEnvironment: "production" }, undefined, undefined, () => clock.now);
		expect(resp.status).toBe(200);
		expect(tripsAtArrival).toBe(0);
		expect(lines(info, ARRIVAL_LOG)).toEqual([
			{
				requestId: "ray-1",
				route: "docs/search",
				environment: "production",
				engine: "d1",
				method: "POST",
				colo: "LHR",
				handlerStartedAt: "2026-12-17T10:00:00.000Z"
			}
		]);
	});

	it("does not log arrival lines for /health", async () => {
		const clock = { now: 0 };
		const { db } = timedD1(clock, { batch: 1, subjects: 1 });
		await searchWorker.fetch(new Request("https://search.internal/health"), { SEARCH_DB: db });
		expect(info).not.toHaveBeenCalledWith(ARRIVAL_LOG, expect.anything());
	});

	it("a request the caller aborts mid-batch still leaves an arrival line and a caller-aborted line, and no completion line", async () => {
		const ctrl = new AbortController();
		const hanging = {
			withSession: () => ({
				prepare: () => ({ bind: () => ({}) }),
				batch: () => new Promise(() => {}),
				getBookmark: () => null
			})
		} as unknown as D1Database;
		let now = 5_000;
		void docsSearch(request({ search: "x" }, { requestId: "ray-hang", colo: "FRA", signal: ctrl.signal }), { SEARCH_DB: hanging }, undefined, undefined, () => now);
		await new Promise((r) => setTimeout(r, 0));
		expect(lines(info, ARRIVAL_LOG)).toHaveLength(1);
		now += 1500;
		ctrl.abort();
		const aborted = lines(warn, CALLER_ABORT_LOG);
		expect(aborted).toHaveLength(1);
		expect(aborted[0]).toMatchObject({ requestId: "ray-hang", route: "docs/search", colo: "FRA", phase: "batch", elapsedMs: 1500 });
		expect(aborted[0].roundTrips).toEqual([{ name: "batch", attempt: 1, ms: 1500, pending: true }]);
		// A missing completion line is the signal: nothing else was logged for this requestId.
		expect(log).not.toHaveBeenCalled();
		expect(error).not.toHaveBeenCalled();
	});

	it("a caller abort after the handler finished logs nothing", async () => {
		const ctrl = new AbortController();
		const clock = { now: 0 };
		const { db } = timedD1(clock, { batch: 1, subjects: 1 });
		await docsSearch(request({ search: "scientology" }, { signal: ctrl.signal }), { SEARCH_DB: db }, undefined, undefined, () => clock.now);
		ctrl.abort();
		expect(lines(warn, CALLER_ABORT_LOG)).toEqual([]);
	});

	it("adds colo, phase and per-round-trip timings to search: d1 read (batch, then subjects) and keeps its existing fields", async () => {
		const clock = { now: 0 };
		const { db, trips } = timedD1(clock, { batch: 40, subjects: 25 });
		await docsSearch(request({ search: "scientology", count: true }, { requestId: "ray-2", colo: "AMS" }), { SEARCH_DB: db, searchEnvironment: "preview" }, undefined, undefined, () => clock.now);
		expect(trips).toEqual(["batch", "subjects"]);
		const [line] = lines(log, D1_READ_LOG);
		expect(line).toMatchObject({
			route: "docs/search",
			environment: "preview",
			engine: "d1",
			sessionConstraint: "first-unconstrained",
			queries: 3,
			status: 200,
			attempts: 1,
			retryCount: 0,
			requestId: "ray-2",
			colo: "AMS",
			phase: "respond",
			batchMs: 40,
			subjectsMs: 25
		});
	});

	it("omits subjectsMs when the request needs no subject lookup", async () => {
		const clock = { now: 0 };
		const { db, trips } = timedD1(clock, { batch: 12, subjects: 25 });
		await docsSearch(request({ search: "no-such-term-anywhere", top: 5 }), { SEARCH_DB: db }, undefined, undefined, () => clock.now);
		expect(trips).toEqual(["batch"]);
		const [line] = lines(log, D1_READ_LOG);
		expect(line.batchMs).toBe(12);
		expect(line).not.toHaveProperty("subjectsMs");
	});

	it(`logs one slow line keyed by requestId at ${SLOW_REQUEST_MS} ms or more, with every round trip timed`, async () => {
		const clock = { now: 0 };
		const { db } = timedD1(clock, { batch: 1200, subjects: 300 });
		const resp = await docsSearch(request({ search: "scientology" }, { requestId: "ray-slow", colo: "SIN" }), { SEARCH_DB: db }, undefined, undefined, () => clock.now);
		expect(resp.status).toBe(200);
		const slow = lines(warn, SLOW_LOG);
		expect(slow).toHaveLength(1);
		expect(slow[0]).toMatchObject({
			requestId: "ray-slow",
			route: "docs/search",
			outcome: "ok",
			status: 200,
			colo: "SIN",
			durationMs: 1500,
			roundTripMs: 1500,
			outsideRoundTripsMs: 0,
			attempts: 1,
			slowThresholdMs: SLOW_REQUEST_MS,
			roundTrips: [
				{ name: "batch", attempt: 1, ms: 1200, ok: true },
				{ name: "subjects", attempt: 1, ms: 300, ok: true }
			]
		});
	});

	it("logs no slow line for a request under the threshold", async () => {
		const clock = { now: 0 };
		const { db } = timedD1(clock, { batch: SLOW_REQUEST_MS - 2, subjects: 1 });
		await docsSearch(request({ search: "scientology" }), { SEARCH_DB: db }, undefined, undefined, () => clock.now);
		expect(lines(warn, SLOW_LOG)).toEqual([]);
	});

	it("a failed D1 read keeps search: D1 failure and adds colo, the in-flight phase and batchMs, plus a slow line when slow", async () => {
		const clock = { now: 0 };
		const { db } = timedD1(clock, { batch: 1800, subjects: 1 }, { failBatch: "D1_ERROR: Network connection lost." });
		const resp = await docsSearch(request({ search: "scientology" }, { requestId: "ray-fail", colo: "IAD" }), { SEARCH_DB: db }, undefined, undefined, () => clock.now);
		expect(resp.status).toBe(503);
		expect(await resp.json()).toEqual(SERVICE_UNAVAILABLE);
		const [failure] = lines(error, "search: D1 failure");
		expect(failure).toMatchObject({
			requestId: "ray-fail",
			route: "docs/search",
			status: 503,
			errorClass: "d1_error",
			attempts: 1,
			colo: "IAD",
			phase: "batch",
			batchMs: 1800
		});
		const [slow] = lines(warn, SLOW_LOG);
		expect(slow).toMatchObject({ requestId: "ray-fail", outcome: "d1-failure", status: 503, roundTrips: [{ name: "batch", ms: 1800, ok: false }] });
	});

	it("changes no behaviour: same response, headers and D1 round trips as before (a batch and one subject lookup)", async () => {
		const clock = { now: 0 };
		const { db, trips } = timedD1(clock, { batch: 1, subjects: 1 });
		const resp = await docsSearch(request({ search: "scientology", count: true }), { SEARCH_DB: db }, undefined, undefined, () => clock.now);
		expect(resp.status).toBe(200);
		expect([...resp.headers.keys()].sort()).toEqual(["cache-control", "content-type", "x-search-session-constraint"]);
		expect(resp.headers.get("x-search-session-constraint")).toBe("first-unconstrained");
		const body = (await resp.json()) as { "@odata.count": number; value: { id: string }[] };
		expect(body["@odata.count"]).toBe(2);
		expect(trips).toEqual(["batch", "subjects"]);
	});

	it("a bad request is still a 400 with the same envelope and logs search: bad request", async () => {
		const clock = { now: 0 };
		const { db, trips } = timedD1(clock, { batch: 1, subjects: 1 });
		const resp = await docsSearch(request({ filter: "seriesName eq" }), { SEARCH_DB: db }, undefined, undefined, () => clock.now);
		expect(resp.status).toBe(400);
		expect(trips).toEqual([]);
		expect(lines(warn, "search: bad request")).toHaveLength(1);
	});
});
