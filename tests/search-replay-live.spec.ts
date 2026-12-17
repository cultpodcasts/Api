import { readFileSync } from "node:fs";
import { matchesGlob } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import ciConfig from "../vitest.config";
import harnessConfig from "../workers/search/harness/vitest.config";
import { readOnlyD1, ReadOnlyViolationError, type D1Transport } from "../workers/search/harness/live/read-only-d1";
import {
	compareIds,
	computeMetrics,
	parseReplayInput,
	renderReplayJson,
	renderReplayMarkdown,
	replayOptionsFromEnv,
	replayVerdict,
	ReplayInputError,
	ReplayStatus,
	runReplay,
	type ReplayMetrics,
	type ReplayResult
} from "../workers/search/harness/live/replay";
import { migratedSearchDb, upsertSearchDoc } from "./support/searchD1";

function fakeTransport(db: DatabaseSync) {
	const seen: string[] = [];
	const transport: D1Transport = async (sql, params) => {
		seen.push(sql);
		return { results: db.prepare(sql).all(...(params as never[])) as Record<string, unknown>[] };
	};
	return { transport, seen };
}

function corpus() {
	const db = migratedSearchDb();
	upsertSearchDoc(db, { id: "s1", title: "Synthetic Alpha Cult" });
	upsertSearchDoc(db, { id: "s2", title: "Alpha Cult Explained" });
	upsertSearchDoc(db, { id: "s3", title: "Beta Ritual Documentary" });
	upsertSearchDoc(db, { id: "s4", kind: "Film", title: "Gamma Compound" });
	return db;
}

const metrics = (over: Partial<ReplayMetrics> = {}): ReplayMetrics => ({
	queries: 10, compared: 10, agree: 10, diverge: 0, noBaseline: 0, errors: 0,
	meanOverlapAtK: 1, agreementRate: 1, topHitAgreementRate: 1, topHitCompared: 10, sameOrder: 10, ...over
});
const inputOf = (over: Partial<{ inputQueries: number; run: number; limit: number | null }> = {}) => ({ inputQueries: 10, run: 10, limit: null, ...over });

describe("typed-search replay: input validation refuses a bad file as a whole (Api#396)", () => {
	it("parses the shipped synthetic sample", () => {
		const q = parseReplayInput(readFileSync("workers/search/harness/fixtures/replay-sample.jsonl", "utf8"));
		expect(q).toHaveLength(5);
		expect(q[3].expectedTopIds).toBeUndefined();
		expect(q[4].expectedTopIds).toEqual([]);
	});

	it.each([
		["", "an empty file"],
		["\n\n", "only blank lines"],
		["not json", "a non-JSON line"],
		["[1]", "a non-object line"],
		['{"query":""}', "an empty query"],
		['{"query":"   "}', "a blank query"],
		['{"q":"x"}', "a missing query"],
		['{"query":"x","extra":1}', "an unknown key"],
		['{"query":"x","filter":5}', "a non-string filter"],
		['{"query":"x","expectedTopIds":"a"}', "non-array expectedTopIds"],
		['{"query":"x","expectedTopIds":["a",""]}', "an empty id"],
		['{"query":"x","expectedTopIds":["a","a"]}', "duplicate ids"],
		[`{"query":"${"x".repeat(501)}"}`, "an over-long query"],
		['{"query":"ok"}\n{"query":1}', "one bad line among good ones"]
	])("refuses %j (%s)", (text) => {
		expect(() => parseReplayInput(text)).toThrow(ReplayInputError);
	});

	it("names the offending line and tolerates CRLF, blank lines and a BOM", () => {
		expect(() => parseReplayInput('{"query":"a"}\r\n\r\n{"query":""}')).toThrow(/line 3/);
		expect(parseReplayInput('﻿{"query":"a"}\r\n\r\n{"query":"b"}\r\n')).toHaveLength(2);
	});

	it("refuses k outside 1..50 and a limit that is not a positive integer", async () => {
		await expect(runReplay({ db: readOnlyD1(fakeTransport(corpus()).transport), queries: [{ query: "a" }], database: "d", workerVersion: "v", now: new Date(0), k: 0 })).rejects.toThrow(ReplayInputError);
		expect(replayOptionsFromEnv({}).ok).toBe(false);
		expect(replayOptionsFromEnv({ SEARCH_REPLAY_INPUT: "f", SEARCH_REPLAY_LIMIT: "0" }).ok).toBe(false);
		expect(replayOptionsFromEnv({ SEARCH_REPLAY_INPUT: "f", SEARCH_REPLAY_K: "51" }).ok).toBe(false);
		expect(replayOptionsFromEnv({ SEARCH_REPLAY_INPUT: "f" })).toMatchObject({ ok: true, k: 10, limit: null });
	});
});

describe("typed-search replay: metrics math (Api#396)", () => {
	it("overlap@k is matched / Azure ids, and the rule is the soak's min(max(k-1,1), Azure ids)", () => {
		const ids = (n: number) => Array.from({ length: n }, (_, i) => `a${i}`);
		const nine = [...ids(9), "zz"]; // 9 of Azure's 10
		expect(compareIds(nine, ids(10), 10)).toMatchObject({ status: ReplayStatus.Agree, matched: 9, overlapAtK: 0.9, topHitAgrees: true, sameOrder: false });
		expect(compareIds([...ids(8), "y", "z"], ids(10), 10)).toMatchObject({ status: ReplayStatus.Diverge, matched: 8, overlapAtK: 0.8 });
		expect(compareIds(["a0"], ["a0"], 10)).toMatchObject({ status: ReplayStatus.Agree, overlapAtK: 1, sameOrder: true });
		expect(compareIds(["b"], ["a"], 10)).toMatchObject({ status: ReplayStatus.Diverge, matched: 0, topHitAgrees: false });
	});

	it("only the first k ids of each side count", () => {
		expect(compareIds(["a", "b", "x"], ["a", "b", "c"], 2)).toMatchObject({ status: ReplayStatus.Agree, matched: 2, overlapAtK: 1 });
	});

	it("an empty D1 page against a non-empty Azure page diverges; both empty agree and carry no overlap or top hit", () => {
		expect(compareIds([], ["a"], 10)).toMatchObject({ status: ReplayStatus.Diverge, matched: 0, topHitAgrees: null });
		expect(compareIds([], [], 10)).toMatchObject({ status: ReplayStatus.Agree, overlapAtK: null, topHitAgrees: null });
		expect(compareIds(["a"], [], 10).status).toBe(ReplayStatus.Diverge);
	});

	it("no baseline is not compared", () => {
		expect(compareIds(["a"], null, 10)).toMatchObject({ status: ReplayStatus.NoBaseline, matched: null, overlapAtK: null });
	});

	it("aggregates: mean overlap over non-empty Azure pages, rates over what was compared, errors and no-baseline excluded", () => {
		const r = (status: ReplayStatus, overlapAtK: number | null, topHitAgrees: boolean | null, sameOrder: boolean | null = false): ReplayResult => ({
			query: "q", filter: null, status, d1Ids: [], expectedIds: null, matched: null, overlapAtK, topHitAgrees, sameOrder, error: null
		});
		const m = computeMetrics([
			r(ReplayStatus.Agree, 1, true, true),
			r(ReplayStatus.Diverge, 0.5, false),
			r(ReplayStatus.Agree, null, null), // both empty
			r(ReplayStatus.NoBaseline, null, null, null),
			r(ReplayStatus.Error, null, null, null)
		]);
		expect(m).toMatchObject({ queries: 5, compared: 3, agree: 2, diverge: 1, noBaseline: 1, errors: 1, topHitCompared: 2, sameOrder: 1 });
		expect(m.meanOverlapAtK).toBeCloseTo(0.75);
		expect(m.agreementRate).toBeCloseTo(2 / 3);
		expect(m.topHitAgreementRate).toBeCloseTo(0.5);
	});

	it("rates are null (never 0 or 1) when nothing was compared", () => {
		const m = computeMetrics([]);
		expect(m).toMatchObject({ queries: 0, agreementRate: null, meanOverlapAtK: null, topHitAgreementRate: null });
	});
});

describe("typed-search replay: the verdict never reads a truncated, empty, failed or baseline-less run as a pass (Api#396)", () => {
	it("is a pass only for a full run, every query compared, none diverging", () => {
		expect(replayVerdict(metrics(), inputOf())).toMatch(/^no divergence/);
	});
	it("is INCONCLUSIVE for no queries", () => {
		expect(replayVerdict(metrics({ queries: 0, compared: 0, agree: 0 }), inputOf({ run: 0 }))).toMatch(/^INCONCLUSIVE/);
	});
	it("is INCONCLUSIVE when any query failed to read, even if every other one agrees", () => {
		expect(replayVerdict(metrics({ errors: 1, queries: 10, compared: 9, agree: 9 }), inputOf())).toMatch(/^INCONCLUSIVE/);
	});
	it("is INCONCLUSIVE when nothing was compared (no Azure snapshot supplied)", () => {
		expect(replayVerdict(metrics({ compared: 0, agree: 0, noBaseline: 10 }), inputOf())).toMatch(/^INCONCLUSIVE/);
	});
	it("is DIVERGENCES PRESENT when a compared query misses the overlap rule", () => {
		expect(replayVerdict(metrics({ diverge: 1, agree: 9 }), inputOf())).toMatch(/^DIVERGENCES PRESENT/);
	});
	it("is PARTIAL when SEARCH_REPLAY_LIMIT truncated the run", () => {
		expect(replayVerdict(metrics({ queries: 3, compared: 3, agree: 3 }), inputOf({ run: 3, limit: 3 }))).toMatch(/^PARTIAL.*SEARCH_REPLAY_LIMIT=3, 3 of 10/);
	});
	it("is PARTIAL when some queries had no Azure snapshot", () => {
		expect(replayVerdict(metrics({ compared: 8, agree: 8, noBaseline: 2 }), inputOf())).toMatch(/^PARTIAL.*2 queries without an Azure snapshot/);
	});
	it("failure outranks divergence outranks partial", () => {
		expect(replayVerdict(metrics({ errors: 1, diverge: 1, noBaseline: 1 }), inputOf({ run: 5, limit: 5 }))).toMatch(/^INCONCLUSIVE/);
		expect(replayVerdict(metrics({ diverge: 1, noBaseline: 1 }), inputOf({ run: 5, limit: 5 }))).toMatch(/^DIVERGENCES PRESENT/);
	});
});

describe("typed-search replay: runs the real docsSearch through the read-only adapter (Api#396)", () => {
	it("replays the sample, compares with the Azure snapshot, and only SELECTs reach the transport", async () => {
		const { transport, seen } = fakeTransport(corpus());
		const queries = parseReplayInput(readFileSync("workers/search/harness/fixtures/replay-sample.jsonl", "utf8"));
		const report = await runReplay({ db: readOnlyD1(transport), queries, database: "d", workerVersion: "v", now: new Date(0) });
		expect(seen.length).toBeGreaterThan(0);
		for (const sql of seen) expect(sql.trimStart()).toMatch(/^(SELECT|WITH|EXPLAIN)\b/i);
		const byQuery = Object.fromEntries(report.results.map((r) => [r.query, r]));
		expect(byQuery["beta ritual documentary"].status).toBe(ReplayStatus.Agree);
		expect(byQuery["unseen delta query"].status).toBe(ReplayStatus.NoBaseline);
		expect(byQuery["zzz nothing matches"].status).toBe(ReplayStatus.Agree);
		expect(report.metrics.noBaseline).toBe(1);
		expect(report.verdict).toMatch(/^PARTIAL/);
		expect(report.accepted).toBe(false);
	});

	it("a write statement is refused by the adapter and aborts the run (never a per-query result)", async () => {
		const { transport, seen } = fakeTransport(corpus());
		const evil = {
			...readOnlyD1(transport),
			prepare: (sql: string) => readOnlyD1(transport).prepare(sql),
			withSession: () => ({ prepare: () => readOnlyD1(transport).prepare("DELETE FROM search_docs"), batch: async () => [] })
		} as unknown as D1Database;
		await expect(runReplay({ db: evil, queries: [{ query: "alpha" }], database: "d", workerVersion: "v", now: new Date(0) })).rejects.toThrow(ReadOnlyViolationError);
		expect(seen).toEqual([]);
	});

	it("a failing D1 read is recorded as an error for that query and the verdict is INCONCLUSIVE", async () => {
		const failing: D1Transport = async () => {
			throw new Error("D1 REST query failed (500)");
		};
		const report = await runReplay({ db: readOnlyD1(failing), queries: [{ query: "alpha", expectedTopIds: ["s1"] }], database: "d", workerVersion: "v", now: new Date(0) });
		expect(report.results[0]).toMatchObject({ status: ReplayStatus.Error });
		expect(report.verdict).toMatch(/^INCONCLUSIVE/);
		expect(report.accepted).toBe(false);
	});

	it("a limit truncates the run and is stated in the verdict", async () => {
		const queries = [{ query: "beta ritual documentary", expectedTopIds: ["s3"] }, { query: "alpha cult", expectedTopIds: ["s1", "s2"] }];
		const report = await runReplay({ db: readOnlyD1(fakeTransport(corpus()).transport), queries, database: "d", workerVersion: "v", now: new Date(0), limit: 1 });
		expect(report.results).toHaveLength(1);
		expect(report.verdict).toMatch(/^PARTIAL.*1 of 2/);
		expect(report.accepted).toBe(false);
	});

	it("a full run with every query agreeing is accepted, and the report renders stably", async () => {
		const queries = [{ query: "beta ritual documentary", expectedTopIds: ["s3"] }];
		const report = await runReplay({ db: readOnlyD1(fakeTransport(corpus()).transport), queries, database: "db-1", workerVersion: "v1", now: new Date(0) });
		expect(report.accepted).toBe(true);
		const md = renderReplayMarkdown(report);
		expect(md).toContain("Verdict: no divergence");
		expect(md).toContain("Database: db-1");
		expect(md).toContain("never calls Azure");
		expect(JSON.parse(renderReplayJson(report)).schemaVersion).toBe(1);
	});

	it("the replay module never touches Azure or secrets", () => {
		const src = readFileSync("workers/search/harness/live/replay.ts", "utf8") + readFileSync("workers/search/harness/live-replay.live.ts", "utf8");
		expect(src).not.toMatch(/azure[-_ ]?search\.windows|api-key|AZURE_SEARCH|fetch\(/i);
	});
});

describe("typed-search replay: opt-in and unreachable from the default CI run (Api#396)", () => {
	const ENTRY = "workers/search/harness/live-replay.live.ts";

	it("neither the CI config (npm test) nor the ranking harness config includes the entry point", () => {
		for (const pattern of ciConfig.test!.include!) expect(matchesGlob(ENTRY, pattern)).toBe(false);
		for (const pattern of harnessConfig.test!.include!) expect(matchesGlob(ENTRY, pattern)).toBe(false);
	});

	it("npm test and the CI workflow never name the replay script or its variables", () => {
		const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> };
		expect(pkg.scripts.test).toBe("vitest run");
		expect(pkg.scripts["search:replay:live"]).toContain("vitest.live.config.ts");
		expect(readFileSync(".github/workflows/test.yml", "utf8")).not.toMatch(/replay:live|SEARCH_REPLAY|SEARCH_RANKING_LIVE/);
	});

	it("the entry point is skipped unless the #394 live gate and SEARCH_REPLAY_INPUT are both set", () => {
		const src = readFileSync(ENTRY, "utf8");
		expect(src).toContain("liveConfigFromEnv(process.env)");
		expect(src).toContain("describe.skipIf(skip !== null)");
		expect(replayOptionsFromEnv({ SEARCH_RANKING_LIVE: "1" }).ok).toBe(false);
	});
});
