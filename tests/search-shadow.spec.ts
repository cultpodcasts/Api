import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));

import type { Env } from "../src/Env";
import type { ActionContext } from "../src/ActionContext";
import { search } from "../src/search";
import {
	compareSearchSnapshots,
	compactSearchError,
	DEFAULT_SEARCH_SHADOW_RETRY_TIMEOUT_MS,
	DEFAULT_SEARCH_SHADOW_SAMPLE_RATE,
	DEFAULT_SEARCH_SHADOW_TIMEOUT_MS,
	DEFAULT_SEARCH_SHADOW_TOP_N,
	parseSearchShadowConfig,
	runSearchShadow,
	SEARCH_SHADOW_ERROR_LIMIT,
	SEARCH_SHADOW_RETRY_BACKOFF_MAX_MS,
	SEARCH_SHADOW_RETRY_BACKOFF_MIN_MS,
	shadowRetryBackoffMs,
	shadowRetryReason,
	searchQueryKind,
	shadowSlo,
	searchShadowUrl,
	SEARCH_SHADOW_ORDERBY_LIMIT,
	shadowPaging,
	shouldSampleShadow,
	snapshotSearchResponse,
	type SearchShadowLog
} from "../src/searchShadow";
import { testEnv } from "./honoTestApp";

const searchHost = "https://search.example/indexes/test/docs/search?api-version=2024-07-01";

function app() {
	const hono = new Hono<{ Bindings: Env }>();
	hono.post("/search", (c) => search(c as unknown as ActionContext));
	return hono;
}

function azureDoc(ids: string[], count?: number) {
	return {
		value: ids.map((id) => ({ id })),
		"@odata.count": count ?? ids.length
	};
}

function stubAzure(body: unknown, status = 200, headers: Record<string, string> = {}) {
	const fetchMock = vi.fn(async () =>
		new Response(JSON.stringify(body), {
			status,
			headers: { "content-type": "application/json", ...headers }
		})
	);
	vi.stubGlobal("fetch", fetchMock);
	return fetchMock;
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

function executionCtx() {
	const tasks: Promise<unknown>[] = [];
	const ctx = {
		waitUntil(promise: Promise<unknown>) {
			tasks.push(promise);
		},
		passThroughOnException() { },
		props: {}
	} as unknown as ExecutionContext;
	return { ctx, flush: () => Promise.all(tasks) };
}

function shadowEnv(overrides: Partial<Env> = {}): Env {
	return testEnv({
		apihost: searchHost,
		apikey: "test-search-key",
		Data: { get: async () => null } as unknown as R2Bucket,
		searchShadowEnabled: "true",
		searchShadowSampleRate: "1",
		searchShadowTopN: "10",
		...overrides
	} as Partial<Env>);
}

describe("parseSearchShadowConfig", () => {
	it("defaults to a safe off kill switch and a low sample rate", () => {
		expect(parseSearchShadowConfig({})).toEqual({
			enabled: false,
			sampleRate: DEFAULT_SEARCH_SHADOW_SAMPLE_RATE,
			topN: DEFAULT_SEARCH_SHADOW_TOP_N,
			timeoutMs: DEFAULT_SEARCH_SHADOW_TIMEOUT_MS,
			retryTimeoutMs: DEFAULT_SEARCH_SHADOW_RETRY_TIMEOUT_MS
		});
	});

	it("defaults to a 1.5 s first attempt and a 5 s retry (Api #346; raised from 3 s for the 11 Dec soak)", () => {
		expect(DEFAULT_SEARCH_SHADOW_TIMEOUT_MS).toBe(1500);
		expect(DEFAULT_SEARCH_SHADOW_RETRY_TIMEOUT_MS).toBe(5000);
	});

	it("parses the retry budget and never lets it be shorter than the first attempt", () => {
		expect(parseSearchShadowConfig({ searchShadowRetryTimeoutMs: "4000" }).retryTimeoutMs).toBe(4000);
		expect(parseSearchShadowConfig({ searchShadowRetryTimeoutMs: "nope" }).retryTimeoutMs).toBe(DEFAULT_SEARCH_SHADOW_RETRY_TIMEOUT_MS);
		expect(parseSearchShadowConfig({ searchShadowTimeoutMs: "5000", searchShadowRetryTimeoutMs: "2000" })).toMatchObject({
			timeoutMs: 5000,
			retryTimeoutMs: 5000
		});
	});

	it("parses booleans, clamps invalid rates and top-N to the defaults", () => {
		expect(parseSearchShadowConfig({ searchShadowEnabled: "YES", searchShadowSampleRate: "0.25", searchShadowTopN: "5" }))
			.toEqual({
				enabled: true,
				sampleRate: 0.25,
				topN: 5,
				timeoutMs: DEFAULT_SEARCH_SHADOW_TIMEOUT_MS,
				retryTimeoutMs: DEFAULT_SEARCH_SHADOW_RETRY_TIMEOUT_MS
			});
		expect(parseSearchShadowConfig({ searchShadowTimeoutMs: "5000" }).timeoutMs).toBe(5000);
		expect(parseSearchShadowConfig({ searchShadowTimeoutMs: "50" }).timeoutMs).toBe(DEFAULT_SEARCH_SHADOW_TIMEOUT_MS);
		expect(parseSearchShadowConfig({ searchShadowTimeoutMs: "nope" }).timeoutMs).toBe(DEFAULT_SEARCH_SHADOW_TIMEOUT_MS);
		expect(parseSearchShadowConfig({ searchShadowEnabled: "off" }).enabled).toBe(false);
		expect(parseSearchShadowConfig({ searchShadowSampleRate: "2" }).sampleRate).toBe(DEFAULT_SEARCH_SHADOW_SAMPLE_RATE);
		expect(parseSearchShadowConfig({ searchShadowSampleRate: "nope" }).sampleRate).toBe(DEFAULT_SEARCH_SHADOW_SAMPLE_RATE);
		expect(parseSearchShadowConfig({ searchShadowTopN: "0" }).topN).toBe(DEFAULT_SEARCH_SHADOW_TOP_N);
	});
});

describe("shouldSampleShadow", () => {
	it("is off when the kill switch is off or the rate is 0", () => {
		expect(shouldSampleShadow({ enabled: false, sampleRate: 1, topN: 10 }, () => 0)).toBe(false);
		expect(shouldSampleShadow({ enabled: true, sampleRate: 0, topN: 10 }, () => 0)).toBe(false);
	});

	it("samples when random is below the rate", () => {
		expect(shouldSampleShadow({ enabled: true, sampleRate: 0.01, topN: 10 }, () => 0.009)).toBe(true);
		expect(shouldSampleShadow({ enabled: true, sampleRate: 0.01, topN: 10 }, () => 0.01)).toBe(false);
	});
});

describe("searchShadowUrl", () => {
	it("reuses the Azure docs/search path on the service-binding origin", () => {
		expect(searchShadowUrl(searchHost)).toBe("https://search/indexes/test/docs/search?api-version=2024-07-01");
	});

	it("falls back when apihost is not a URL", () => {
		expect(searchShadowUrl("not a url")).toBe("https://search/indexes/episode/docs/search");
	});
});

describe("snapshot and overlap", () => {
	it("reads @odata.count and the leading ids", () => {
		const snap = snapshotSearchResponse(200, 12.4, azureDoc(["a", "b", "c"], 30), 2);
		expect(snap).toEqual({ status: 200, latencyMs: 12, count: 30, topIds: ["a", "b"] });
	});

	it("counts set overlap and whether the top lists match in order", () => {
		expect(compareSearchSnapshots(["a", "b", "c"], ["a", "b", "c"], 10)).toEqual({ topN: 10, matched: 3, sameOrder: true });
		expect(compareSearchSnapshots(["a", "b", "c"], ["c", "b", "a"], 10)).toEqual({ topN: 10, matched: 3, sameOrder: false });
		expect(compareSearchSnapshots(["a", "b"], ["a", "x"], 10)).toEqual({ topN: 10, matched: 1, sameOrder: false });
		expect(compareSearchSnapshots([], [], 10)).toEqual({ topN: 10, matched: 0, sameOrder: true });
	});

	it("records a compact error from D1 400/503 JSON envelopes without the raw body", () => {
		const unavailable = { error: { code: "ServiceUnavailable", message: "Search is temporarily unavailable." } };
		const snap503 = snapshotSearchResponse(503, 8, unavailable, 10);
		expect(snap503.error).toBe("ServiceUnavailable: Search is temporarily unavailable.");
		expect(snap503.count).toBeNull();
		expect(snap503.topIds).toEqual([]);

		const bad = { error: { code: "", message: "filter is invalid" } };
		expect(snapshotSearchResponse(400, 4, bad, 10).error).toBe("filter is invalid");
		expect(snapshotSearchResponse(500, 4, "not-json", 10).error).toBe("status_500");
		expect(compactSearchError({ error: "Bad request" }, 400)).toBe("Bad request");
		expect(snapshotSearchResponse(200, 3, azureDoc(["a"]), 10).error).toBeUndefined();

		const long = "x".repeat(SEARCH_SHADOW_ERROR_LIMIT + 20);
		expect(snapshotSearchResponse(400, 1, { error: { message: long } }, 10).error).toHaveLength(SEARCH_SHADOW_ERROR_LIMIT);
	});
});

describe("soak SLO verdicts (SP-3.2)", () => {
	const ok = (ids: string[], count: number | null) => ({ status: 200, latencyMs: 10, count, topIds: ids });
	const ten = (prefix: string) => Array.from({ length: 10 }, (_, i) => `${prefix}${i}`);

	it("classifies a query with no free text as browse", () => {
		expect([undefined, "", "  ", "*"].map(searchQueryKind)).toEqual(["browse", "browse", "browse", "browse"]);
		expect(searchQueryKind("scientology")).toBe("text");
	});

	it("accepts counts within max(2, 0.1%) of Azure and rejects more", () => {
		const verdict = (azureCount: number, d1Count: number) =>
			shadowSlo(ok(["a"], azureCount), ok(["a"], d1Count), compareSearchSnapshots(["a"], ["a"], 10));
		expect(verdict(10, 12)).toMatchObject({ countDelta: 2, countWithin: true });
		expect(verdict(10, 7)).toMatchObject({ countDelta: -3, countWithin: false });
		expect(verdict(5000, 5005)).toMatchObject({ countDelta: 5, countWithin: true });
		expect(verdict(5000, 5006)).toMatchObject({ countWithin: false });
	});

	it("needs 9 of the top 10, or all of a shorter Azure list, and gives no overlap verdict for an empty Azure page", () => {
		const azure = ten("a");
		const nine = [...azure.slice(0, 9), "x"];
		const eight = [...azure.slice(0, 8), "x", "y"];
		expect(shadowSlo(ok(azure, 10), ok(nine, 10), compareSearchSnapshots(azure, nine, 10))).toMatchObject({ overlapNeeded: 9, overlapOk: true });
		expect(shadowSlo(ok(azure, 10), ok(eight, 10), compareSearchSnapshots(azure, eight, 10))).toMatchObject({ overlapOk: false });
		expect(shadowSlo(ok(["a", "b"], 2), ok(["b", "a"], 2), compareSearchSnapshots(["a", "b"], ["b", "a"], 10))).toMatchObject({
			overlapNeeded: 2,
			overlapOk: true
		});
		const empty = shadowSlo(ok([], 0), ok([], 0), compareSearchSnapshots([], [], 10));
		expect(empty).toEqual({ d1Ok: true, d1Unavailable: false, bothOk: true, countDelta: 0, countWithin: true });
	});

	it("marks 429, 5xx and no answer as unavailable, a 400 as failed but not unavailable, and skips comparisons", () => {
		const azure = ok(["a"], 1);
		const none = compareSearchSnapshots(["a"], [], 10);
		const d1 = (status: number | undefined) => ({ status, latencyMs: 5, count: null, topIds: [], error: "e" });
		expect(shadowSlo(azure, d1(503), none)).toEqual({ d1Ok: false, d1Unavailable: true, bothOk: false });
		expect(shadowSlo(azure, d1(429), none).d1Unavailable).toBe(true);
		expect(shadowSlo(azure, d1(undefined), none).d1Unavailable).toBe(true);
		expect(shadowSlo(azure, d1(400), none)).toEqual({ d1Ok: false, d1Unavailable: false, bothOk: false });
	});

	it("leaves count and overlap verdicts out when Azure itself failed", () => {
		const azure = { status: 503, latencyMs: 5, count: null, topIds: [], error: "status_503" };
		expect(shadowSlo(azure, ok(["a"], 1), compareSearchSnapshots([], ["a"], 10))).toEqual({ d1Ok: true, d1Unavailable: false, bothOk: false });
	});
});

describe("runSearchShadow", () => {
	it("logs a compact comparison and records a D1 error without throwing", async () => {
		const logs: SearchShadowLog[] = [];
		const fetcher = {
			fetch: vi.fn(async () => {
				throw new TypeError("binding failed");
			})
		} as unknown as Fetcher;
		const payload = await runSearchShadow({
			fetcher,
			url: "https://search/indexes/test/docs/search",
			requestBody: JSON.stringify({ search: "Father's House" }),
			azure: snapshotSearchResponse(200, 20, azureDoc(["a"]), 10),
			topN: 10,
			requestId: "ray-1",
			query: "Father's House",
			log: (row) => logs.push(row)
		});
		expect(payload.message).toBe("search shadow");
		expect(payload.requestId).toBe("ray-1");
		expect(payload.queryText).toBe("Father's House");
		expect(payload).not.toHaveProperty("query");
		expect(payload.d1.error).toBe("binding failed");
		expect(payload.overlap.matched).toBe(0);
		expect(payload.queryKind).toBe("text");
		expect(payload.slo).toEqual({ d1Ok: false, d1Unavailable: true, bothOk: false });
		expect(payload.attempts).toBe(1);
		expect(fetcher.fetch).toHaveBeenCalledTimes(1);
		expect(logs).toHaveLength(1);
		expect(JSON.stringify(payload)).not.toMatch(/ipAddress|userAgent|cf-connecting-ip/i);
	});
});

describe("shadowPaging (Api #421)", () => {
	it("keeps the sort and paging the engines were asked for", () => {
		expect(shadowPaging(JSON.stringify({ search: "*", orderby: "release desc", skip: 20, top: 10 }))).toEqual({
			orderby: "release desc",
			skip: 20,
			top: 10
		});
		expect(shadowPaging(JSON.stringify({ skip: "0" }))).toEqual({ orderby: "", skip: 0 });
	});

	it("records an empty or missing orderby as an empty string and leaves unsent paging out", () => {
		expect(shadowPaging(JSON.stringify({ orderby: "" }))).toEqual({ orderby: "" });
		expect(shadowPaging(JSON.stringify({ search: "x" }))).toEqual({ orderby: "" });
	});

	it("caps a long orderby, ignores bad paging values and an unparsable body", () => {
		const paging = shadowPaging(JSON.stringify({ orderby: "a".repeat(500), skip: -1, top: "ten" }));
		expect(paging).toEqual({ orderby: "a".repeat(SEARCH_SHADOW_ORDERBY_LIMIT) });
		expect(shadowPaging("not json")).toEqual({});
		expect(shadowPaging("[]")).toEqual({});
	});

	it("puts orderby, skip and top on the shadow line", async () => {
		const logs: SearchShadowLog[] = [];
		const fetcher = {
			fetch: vi.fn(async () => new Response(JSON.stringify(azureDoc(["a"])), { status: 200 }))
		} as unknown as Fetcher;
		await runSearchShadow({
			fetcher,
			url: "https://search/indexes/test/docs/search",
			requestBody: JSON.stringify({ search: "*", orderby: "", skip: 10, top: 10 }),
			azure: snapshotSearchResponse(200, 20, azureDoc(["a"]), 10),
			topN: 10,
			log: (row) => logs.push(row)
		});
		expect(logs[0]).toMatchObject({ orderby: "", skip: 10, top: 10 });
	});
});

describe("runSearchShadow timeout", () => {
	it("aborts a D1 call that never answers, retries once, and still logs unavailable when both attempts time out", async () => {
		let lastSignal: AbortSignal | undefined;
		const fetcher = {
			fetch: vi.fn((_url: string, init?: RequestInit) => {
				lastSignal = init?.signal ?? undefined;
				return new Promise<Response>(() => {});
			})
		} as unknown as Fetcher;
		const logs: SearchShadowLog[] = [];

		const payload = await runSearchShadow({
			fetcher,
			url: "https://search/indexes/test/docs/search",
			requestBody: "{}",
			azure: snapshotSearchResponse(200, 20, azureDoc(["a"]), 10),
			topN: 10,
			timeoutMs: 20,
			retryTimeoutMs: 40,
			log: (row) => logs.push(row)
		});

		expect(lastSignal?.aborted).toBe(true);
		expect(fetcher.fetch).toHaveBeenCalledTimes(2);
		expect(payload.attempts).toBe(2);
		expect(payload.retryReason).toBe("timeout");
		expect(payload.d1).toMatchObject({ count: null, topIds: [], error: "timeout" });
		expect(payload.d1.status).toBeUndefined();
		expect(payload.slo).toEqual({ d1Ok: false, d1Unavailable: true, bothOk: false });
		expect(logs).toHaveLength(1);
	});

	it("retries once after a timeout and records the successful second attempt as available", async () => {
		vi.useFakeTimers();
		try {
			let calls = 0;
			const fetcher = {
				fetch: vi.fn((_url: string, _init?: RequestInit) => {
					calls += 1;
					if (calls === 1) {
						return new Promise<Response>(() => {});
					}
					return Promise.resolve(
						new Response(JSON.stringify(azureDoc(["a"], 1)), {
							status: 200,
							headers: { "content-type": "application/json" }
						})
					);
				})
			} as unknown as Fetcher;

			const pending = runSearchShadow({
				fetcher,
				url: "https://search/indexes/test/docs/search",
				requestBody: "{}",
				azure: snapshotSearchResponse(200, 20, azureDoc(["a"], 1), 10),
				topN: 10,
				timeoutMs: 20,
				log: () => {}
			});
			// First attempt hits the 20ms abort; second attempt resolves without further time advance.
			await vi.advanceTimersByTimeAsync(20);
			const payload = await pending;

			expect(fetcher.fetch).toHaveBeenCalledTimes(2);
			expect(payload.attempts).toBe(2);
			expect(payload.d1.error).toBeUndefined();
			expect(payload.d1.status).toBe(200);
			// Per-attempt clock: successful retry must not include the timed-out first attempt.
			expect(payload.d1.latencyMs).toBeLessThan(20);
			expect(payload.slo.d1Unavailable).toBe(false);
			expect(payload.slo.d1Ok).toBe(true);
			expect(payload.slo.bothOk).toBe(true);
		} finally {
			vi.useRealTimers();
		}
	});
});

describe("shadowRetryReason (Api #346)", () => {
	const snap = (status: number | undefined, error?: string) => ({ status, latencyMs: 5, count: null, topIds: [], error });

	it("retries a timeout", () => {
		expect(shadowRetryReason(snap(undefined, "timeout"))).toBe("timeout");
	});

	it.each([
		[503, "ServiceUnavailable: Search is temporarily unavailable."],
		[429, "status_429"],
		[500, "D1_ERROR: D1 DB is overloaded. Too many resources consumed within a 10 second window."],
		[undefined, "D1 overloaded: too many requests queued"]
	])("calls %s / %s transient", (status, error) => {
		expect(shadowRetryReason(snap(status, error))).toBe("transient");
	});

	it.each([
		[200, undefined],
		[400, "InvalidFilter: bad filter"],
		[404, "status_404"],
		[500, "Internal"],
		[502, "UpstreamSearchError: Upstream search unavailable"],
		[undefined, "binding failed"]
	])("does not retry %s / %s", (status, error) => {
		expect(shadowRetryReason(snap(status, error))).toBeNull();
	});
});

describe("shadowRetryBackoffMs (Api #346)", () => {
	it("is jittered between the minimum and maximum pause", () => {
		expect(shadowRetryBackoffMs(() => 0)).toBe(SEARCH_SHADOW_RETRY_BACKOFF_MIN_MS);
		expect(shadowRetryBackoffMs(() => 0.5)).toBe(400);
		expect(shadowRetryBackoffMs(() => 0.9999999)).toBe(SEARCH_SHADOW_RETRY_BACKOFF_MAX_MS);
		expect(shadowRetryBackoffMs(() => -1)).toBe(SEARCH_SHADOW_RETRY_BACKOFF_MIN_MS);
		expect(shadowRetryBackoffMs(() => 5)).toBe(SEARCH_SHADOW_RETRY_BACKOFF_MAX_MS);
	});
});

describe("runSearchShadow transient retry (Api #346)", () => {
	const okBody = () =>
		new Response(JSON.stringify(azureDoc(["a"], 1)), { status: 200, headers: { "content-type": "application/json" } });
	const unavailable = (status = 503) =>
		new Response(JSON.stringify({ error: { code: "ServiceUnavailable", message: "Search is temporarily unavailable." } }), {
			status,
			headers: { "content-type": "application/json" }
		});

	function sequence(...answers: (() => Response)[]) {
		let i = 0;
		return {
			fetch: vi.fn(async () => {
				const next = answers[Math.min(i, answers.length - 1)];
				i += 1;
				return next();
			})
		} as unknown as Fetcher & { fetch: ReturnType<typeof vi.fn> };
	}

	const run = (fetcher: Fetcher, sleeps: number[]) =>
		runSearchShadow({
			fetcher,
			url: "https://search/indexes/test/docs/search",
			requestBody: "{}",
			azure: snapshotSearchResponse(200, 20, azureDoc(["a"], 1), 10),
			topN: 10,
			query: "",
			sleep: async (ms) => {
				sleeps.push(ms);
			},
			random: () => 0.5,
			log: () => {}
		});

	it("retries a 503 once after a jittered pause and counts the sample as available", async () => {
		const sleeps: number[] = [];
		const fetcher = sequence(() => unavailable(503), okBody);
		const payload = await run(fetcher, sleeps);
		expect(fetcher.fetch).toHaveBeenCalledTimes(2);
		expect(sleeps).toEqual([400]);
		expect(payload.attempts).toBe(2);
		expect(payload.retryReason).toBe("transient");
		expect(payload.d1.status).toBe(200);
		expect(payload.slo).toMatchObject({ d1Ok: true, d1Unavailable: false, bothOk: true });
	});

	it("retries a 429 the same way", async () => {
		const sleeps: number[] = [];
		const payload = await run(sequence(() => unavailable(429), okBody), sleeps);
		expect(payload.attempts).toBe(2);
		expect(payload.retryReason).toBe("transient");
		expect(payload.slo.d1Unavailable).toBe(false);
	});

	it("retries only once: a second 503 is logged as unavailable", async () => {
		const sleeps: number[] = [];
		const fetcher = sequence(() => unavailable(503));
		const payload = await run(fetcher, sleeps);
		expect(fetcher.fetch).toHaveBeenCalledTimes(2);
		expect(sleeps).toHaveLength(1);
		expect(payload.attempts).toBe(2);
		expect(payload.d1.status).toBe(503);
		expect(payload.slo).toEqual({ d1Ok: false, d1Unavailable: true, bothOk: false });
	});

	it("does not retry a 400 or a 200, and logs no retryReason", async () => {
		for (const answer of [() => unavailable(400), okBody]) {
			const sleeps: number[] = [];
			const fetcher = sequence(answer, okBody);
			const payload = await run(fetcher, sleeps);
			expect(fetcher.fetch).toHaveBeenCalledTimes(1);
			expect(sleeps).toEqual([]);
			expect(payload.attempts).toBe(1);
			expect(payload.retryReason).toBeUndefined();
		}
	});

	it("does not pause before a timeout retry", async () => {
		const sleeps: number[] = [];
		let calls = 0;
		const fetcher = {
			fetch: vi.fn(() => {
				calls += 1;
				return calls === 1 ? new Promise<Response>(() => {}) : Promise.resolve(okBody());
			})
		} as unknown as Fetcher;
		const payload = await runSearchShadow({
			fetcher,
			url: "https://search/indexes/test/docs/search",
			requestBody: "{}",
			azure: snapshotSearchResponse(200, 20, azureDoc(["a"], 1), 10),
			topN: 10,
			timeoutMs: 20,
			retryTimeoutMs: 40,
			sleep: async (ms) => {
				sleeps.push(ms);
			},
			log: () => {}
		});
		expect(payload.attempts).toBe(2);
		expect(payload.retryReason).toBe("timeout");
		expect(sleeps).toEqual([]);
	});
});

describe("runSearchShadow timeouts: 1.5 s first attempt, 5 s retry (Api #346)", () => {
	const okAfter = (ms: number) =>
		new Promise<Response>((resolve) =>
			setTimeout(
				() => resolve(new Response(JSON.stringify(azureDoc(["a"], 1)), { status: 200, headers: { "content-type": "application/json" } })),
				ms
			)
		);

	it("cuts the first attempt at 1.5 s and lets a 2 s retry finish inside its 5 s budget", async () => {
		vi.useFakeTimers();
		try {
			const fetcher = { fetch: vi.fn(() => okAfter(2000)) } as unknown as Fetcher & { fetch: ReturnType<typeof vi.fn> };
			const pending = runSearchShadow({
				fetcher,
				url: "https://search/indexes/test/docs/search",
				requestBody: "{}",
				azure: snapshotSearchResponse(200, 20, azureDoc(["a"], 1), 10),
				topN: 10,
				log: () => {}
			});
			await vi.advanceTimersByTimeAsync(1499);
			expect(fetcher.fetch).toHaveBeenCalledTimes(1);
			await vi.advanceTimersByTimeAsync(1);
			expect(fetcher.fetch).toHaveBeenCalledTimes(2);
			await vi.advanceTimersByTimeAsync(2000);
			const payload = await pending;
			expect(payload.attempts).toBe(2);
			expect(payload.retryReason).toBe("timeout");
			expect(payload.d1.status).toBe(200);
			expect(payload.d1.latencyMs).toBe(2000);
			expect(payload.slo.d1Unavailable).toBe(false);
		} finally {
			vi.useRealTimers();
		}
	});

	it("gives up after 1.5 s + 5 s when both attempts hang, with no third attempt", async () => {
		vi.useFakeTimers();
		try {
			const fetcher = { fetch: vi.fn(() => new Promise<Response>(() => {})) } as unknown as Fetcher & {
				fetch: ReturnType<typeof vi.fn>;
			};
			let done = false;
			const pending = runSearchShadow({
				fetcher,
				url: "https://search/indexes/test/docs/search",
				requestBody: "{}",
				azure: snapshotSearchResponse(200, 20, azureDoc(["a"], 1), 10),
				topN: 10,
				log: () => {}
			}).then((p) => {
				done = true;
				return p;
			});
			await vi.advanceTimersByTimeAsync(1500 + 4999);
			expect(done).toBe(false);
			await vi.advanceTimersByTimeAsync(1);
			const payload = await pending;
			expect(fetcher.fetch).toHaveBeenCalledTimes(2);
			expect(payload.attempts).toBe(2);
			expect(payload.d1.error).toBe("timeout");
			expect(payload.d1.latencyMs).toBe(5000);
			expect(payload.slo.d1Unavailable).toBe(true);
		} finally {
			vi.useRealTimers();
		}
	});
});

describe("POST /search shadow sampler", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("returns the Azure body even when D1 disagrees, and logs overlap off the request path", async () => {
		const azure = azureDoc(["azure-1", "azure-2"], 2);
		const d1 = azureDoc(["azure-1", "d1-2"], 5);
		stubAzure(azure, 200, { "cf-cache-status": "MISS" });
		const d1Gate = deferred<Response>();
		let d1Started = false;
		const env = shadowEnv({
			SEARCH: {
				fetch: vi.fn(async (input: RequestInfo | URL) => {
					d1Started = true;
					expect(String(input)).toBe("https://search/indexes/test/docs/search?api-version=2024-07-01");
					return d1Gate.promise;
				})
			} as unknown as Fetcher
		});
		const { ctx, flush } = executionCtx();
		const logs: SearchShadowLog[] = [];
		const info = vi.spyOn(console, "info").mockImplementation((row: unknown) => {
			if (row && typeof row === "object" && "message" in row && (row as { message: string }).message === "search shadow") {
				logs.push(row as SearchShadowLog);
			}
		});
		vi.spyOn(console, "error").mockImplementation(() => { });

		const respPromise = app().request(
			"/search",
			{
				method: "POST",
				headers: { "content-type": "application/json", "cf-ray": "shadow-ray" },
				body: JSON.stringify({ search: "Father's House", count: true })
			},
			env,
			ctx
		);
		const resp = await respPromise;
		expect(resp.status).toBe(200);
		const body = (await resp.json()) as { value: { id: string }[] };
		expect(body.value.map((h) => h.id)).toEqual(["azure-1", "azure-2"]);
		expect(logs).toHaveLength(0);
		expect(d1Started).toBe(true);

		d1Gate.resolve(new Response(JSON.stringify(d1), { status: 200, headers: { "content-type": "application/json" } }));
		await flush();
		expect(logs).toHaveLength(1);
		expect(logs[0].requestId).toBe("shadow-ray");
		expect(logs[0].queryText).toBe("Father's House");
		// Api #348: `query` is an object on every searchLog line; a string `query` here is the one clashing key.
		expect(logs[0]).not.toHaveProperty("query");
		expect(logs[0].azure.count).toBe(2);
		expect(logs[0].d1.count).toBe(5);
		expect(logs[0].overlap).toEqual({ topN: 10, matched: 1, sameOrder: false });
		expect(logs[0].queryKind).toBe("text");
		expect(logs[0].azure.cacheStatus).toBe("MISS");
		expect(logs[0].d1.cacheStatus).toBeUndefined();
		expect(logs[0].slo).toEqual({
			d1Ok: true,
			d1Unavailable: false,
			bothOk: true,
			countDelta: 3,
			countWithin: false,
			overlapNeeded: 2,
			overlapOk: false
		});
		expect(logs[0].azure.topIds).toEqual(["azure-1", "azure-2"]);
		expect(logs[0].d1.topIds).toEqual(["azure-1", "d1-2"]);
		expect(typeof logs[0].azure.latencyMs).toBe("number");
		expect(typeof logs[0].d1.latencyMs).toBe("number");
		expect(JSON.stringify(logs[0])).not.toMatch(/ipAddress|userAgent/);
		info.mockRestore();
	});

	it("answers /search without waiting for a stuck D1 call, then logs it as a timeout", async () => {
		stubAzure(azureDoc(["azure-1"], 1));
		const env = shadowEnv({
			searchShadowTimeoutMs: "100",
			searchShadowRetryTimeoutMs: "100",
			SEARCH: { fetch: vi.fn(() => new Promise<Response>(() => {})) } as unknown as Fetcher
		});
		const { ctx, flush } = executionCtx();
		const logs: SearchShadowLog[] = [];
		vi.spyOn(console, "info").mockImplementation((row: unknown) => {
			if (row && typeof row === "object" && (row as { message?: string }).message === "search shadow") logs.push(row as SearchShadowLog);
		});
		vi.spyOn(console, "error").mockImplementation(() => { });

		const started = Date.now();
		const resp = await app().request(
			"/search",
			{ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ search: "x", count: true }) },
			env,
			ctx
		);
		const answeredIn = Date.now() - started;

		expect(resp.status).toBe(200);
		expect(answeredIn).toBeLessThan(100);
		expect(logs).toHaveLength(0);
		await flush();
		expect(logs).toHaveLength(1);
		expect(logs[0].d1.error).toBe("timeout");
		expect(logs[0].slo.d1Unavailable).toBe(true);
		expect(logs[0].attempts).toBe(2);
	});

	it("does not query D1 when the kill switch is off", async () => {
		stubAzure(azureDoc(["a"]));
		const searchFetch = vi.fn();
		const { ctx, flush } = executionCtx();
		const resp = await app().request(
			"/search",
			{
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ search: "x" })
			},
			shadowEnv({ searchShadowEnabled: "false", SEARCH: { fetch: searchFetch } as unknown as Fetcher }),
			ctx
		);
		expect(resp.status).toBe(200);
		await flush();
		expect(searchFetch).not.toHaveBeenCalled();
	});

	it("does not query D1 when the sample rate is 0", async () => {
		stubAzure(azureDoc(["a"]));
		const searchFetch = vi.fn();
		const { ctx, flush } = executionCtx();
		const resp = await app().request(
			"/search",
			{
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ search: "x" })
			},
			shadowEnv({ searchShadowSampleRate: "0", SEARCH: { fetch: searchFetch } as unknown as Fetcher }),
			ctx
		);
		expect(resp.status).toBe(200);
		await flush();
		expect(searchFetch).not.toHaveBeenCalled();
	});

	it("skips silently when the SEARCH binding is missing", async () => {
		stubAzure(azureDoc(["a"]));
		const { ctx, flush } = executionCtx();
		const resp = await app().request(
			"/search",
			{
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ search: "x" })
			},
			shadowEnv({ SEARCH: undefined }),
			ctx
		);
		expect(resp.status).toBe(200);
		await flush();
		expect((await resp.json() as { value: { id: string }[] }).value[0].id).toBe("a");
	});

	it("still serves the Azure error when the shadow query fails", async () => {
		const azureError = { error: { message: "Could not find a property named 'notAField' on type 'search.document'." } };
		stubAzure(azureError, 400);
		const { ctx, flush } = executionCtx();
		const logs: SearchShadowLog[] = [];
		vi.spyOn(console, "info").mockImplementation((row: unknown) => {
			if (row && typeof row === "object" && "message" in row && (row as { message: string }).message === "search shadow") {
				logs.push(row as SearchShadowLog);
			}
		});
		vi.spyOn(console, "error").mockImplementation(() => { });
		const resp = await app().request(
			"/search",
			{
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ search: "*", filter: "notAField eq 'x'" })
			},
			shadowEnv({
				SEARCH: {
					fetch: vi.fn(async () => {
						throw new TypeError("D1 down");
					})
				} as unknown as Fetcher
			}),
			ctx
		);
		expect(resp.status).toBe(400);
		expect(await resp.json()).toEqual(azureError);
		await flush();
		expect(logs).toHaveLength(1);
		expect(logs[0].d1.error).toBe("D1 down");
		expect(logs[0].azure.status).toBe(400);
	});

	it("returns the Azure 200 and logs d1.error when D1 replies with a JSON error envelope", async () => {
		const azure = azureDoc(["azure-1"], 1);
		stubAzure(azure);
		const { ctx, flush } = executionCtx();
		const logs: SearchShadowLog[] = [];
		vi.spyOn(console, "info").mockImplementation((row: unknown) => {
			if (row && typeof row === "object" && "message" in row && (row as { message: string }).message === "search shadow") {
				logs.push(row as SearchShadowLog);
			}
		});
		vi.spyOn(console, "error").mockImplementation(() => { });
		const resp = await app().request(
			"/search",
			{
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ search: "x" })
			},
			shadowEnv({
				SEARCH: {
					fetch: vi.fn(async () =>
						new Response(
							JSON.stringify({ error: { code: "ServiceUnavailable", message: "Search is temporarily unavailable." } }),
							{ status: 503, headers: { "content-type": "application/json" } }
						)
					)
				} as unknown as Fetcher
			}),
			ctx
		);
		expect(resp.status).toBe(200);
		expect((await resp.json() as { value: { id: string }[] }).value[0].id).toBe("azure-1");
		await flush();
		expect(logs).toHaveLength(1);
		expect(logs[0].azure.count).toBe(1);
		expect(logs[0].d1.status).toBe(503);
		expect(logs[0].d1.error).toBe("ServiceUnavailable: Search is temporarily unavailable.");
		expect(logs[0].d1.topIds).toEqual([]);
	});
});

describe("runSearchShadow request correlation & D1 headers (#319)", () => {
	it("forwards x-request-id and captures servedByRegion and sessionConstraint headers", async () => {
		let seenHeaders: Record<string, string> | undefined;
		const fetcher = {
			fetch: vi.fn(async (_url: string, init?: RequestInit) => {
				seenHeaders = init?.headers as Record<string, string>;
				return new Response(JSON.stringify({ value: [{ id: "1" }], "@odata.count": 1 }), {
					status: 200,
					headers: {
						"content-type": "application/json",
						"x-search-served-by-region": "WEUR",
						"x-search-session-constraint": "first-unconstrained"
					}
				});
			})
		} as unknown as Fetcher;

		const payload = await runSearchShadow({
			fetcher,
			url: "https://search/indexes/test/docs/search",
			requestBody: "{}",
			azure: snapshotSearchResponse(200, 10, { value: [{ id: "1" }], "@odata.count": 1 }, 10),
			topN: 10,
			requestId: "ray-shadow-1",
			log: () => {}
		});

		expect(seenHeaders?.["x-request-id"]).toBe("ray-shadow-1");
		expect(payload.d1.servedByRegion).toBe("WEUR");
		expect(payload.d1.sessionConstraint).toBe("first-unconstrained");
	});
});
