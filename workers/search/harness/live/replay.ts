/**
 * Read-only typed-search replay (cultpodcasts/Api#396, cutover T3; evidence for RPP #1317).
 *
 * Takes captured real typed queries, runs each through the real `docsSearch` over whatever D1
 * handle it is given (the live mode passes the read-only adapter of Api#394), and compares the
 * result ids with an Azure result snapshot carried in the input file. It never calls Azure, never
 * handles an Azure key, and never writes. Harness tooling only: never imported by the deployed
 * Workers, so no Worker version bump.
 *
 * Input: JSONL, one object per line: `{ "query": string, "filter"?: string, "expectedTopIds"?: string[] }`.
 * `expectedTopIds` is Azure's ordered top ids for that query (the `azure.topIds` of a `search shadow`
 * log line). Absent = no Azure baseline; an empty array = Azure returned nothing.
 */
import { docsSearch } from "../../src/docs-search";
import { DEFAULT_RANKING } from "../../src/ranking";
import { ReadOnlyViolationError } from "./read-only-d1";

export const REPLAY_SCHEMA_VERSION = 1;
export const DEFAULT_K = 10;
export const MAX_K = 50;
export const MAX_QUERIES = 5000;
export const MAX_QUERY_LENGTH = 500;
export const MAX_FILTER_LENGTH = 2000;

export type ReplayQuery = { query: string; filter?: string; expectedTopIds?: string[] };

export class ReplayInputError extends Error {
	constructor(readonly problems: string[]) {
		super(`replay input refused (${problems.length} problem${problems.length === 1 ? "" : "s"}): ${problems.slice(0, 5).join("; ")}${problems.length > 5 ? "; ..." : ""}`);
		this.name = "ReplayInputError";
	}
}

const KEYS = new Set(["query", "filter", "expectedTopIds"]);

/** Strict JSONL parse: every problem is collected and the whole file is refused if there is any (fail closed). */
export function parseReplayInput(text: string): ReplayQuery[] {
	const problems: string[] = [];
	const out: ReplayQuery[] = [];
	const lines = text.replace(/^﻿/, "").split(/\r?\n/);
	lines.forEach((raw, i) => {
		if (raw.trim() === "") return;
		const at = `line ${i + 1}`;
		let v: unknown;
		try {
			v = JSON.parse(raw);
		} catch {
			problems.push(`${at}: not valid JSON`);
			return;
		}
		if (typeof v !== "object" || v === null || Array.isArray(v)) {
			problems.push(`${at}: not a JSON object`);
			return;
		}
		const o = v as Record<string, unknown>;
		const unknown = Object.keys(o).filter((k) => !KEYS.has(k));
		if (unknown.length) problems.push(`${at}: unknown key ${unknown.join(", ")}`);
		if (typeof o.query !== "string" || o.query.trim() === "") problems.push(`${at}: query must be a non-empty string`);
		else if (o.query.length > MAX_QUERY_LENGTH) problems.push(`${at}: query is longer than ${MAX_QUERY_LENGTH} characters`);
		if (o.filter !== undefined && (typeof o.filter !== "string" || o.filter.length > MAX_FILTER_LENGTH)) problems.push(`${at}: filter must be a string of at most ${MAX_FILTER_LENGTH} characters`);
		const ids = o.expectedTopIds;
		if (ids !== undefined) {
			if (!Array.isArray(ids) || ids.length > MAX_K || ids.some((x) => typeof x !== "string" || x.trim() === "")) problems.push(`${at}: expectedTopIds must be an array of at most ${MAX_K} non-empty strings`);
			else if (new Set(ids).size !== ids.length) problems.push(`${at}: expectedTopIds has duplicate ids`);
		}
		if (!unknown.length && typeof o.query === "string" && o.query.trim() !== "" && problems.length === 0) {
			out.push({ query: o.query, ...(o.filter !== undefined ? { filter: o.filter as string } : {}), ...(ids !== undefined ? { expectedTopIds: ids as string[] } : {}) });
		}
	});
	if (problems.length === 0 && out.length === 0) problems.push("no queries in the input");
	if (problems.length === 0 && out.length > MAX_QUERIES) problems.push(`more than ${MAX_QUERIES} queries`);
	if (problems.length) throw new ReplayInputError(problems);
	return out;
}

export enum ReplayStatus {
	/** Overlap rule met (the soak's SLO 4: at least min(max(k-1,1), azure ids) of Azure's top-k are in D1's top-k; both empty also agrees). */
	Agree = "agree",
	/** Compared and the overlap rule was not met (D1 empty against a non-empty Azure page counts here). */
	Diverge = "diverge",
	/** No Azure snapshot for this query: D1 ran, nothing to compare. */
	NoBaseline = "no-baseline",
	/** D1 read failed for this query: no result, so no verdict. */
	Error = "error"
}

export type ReplayResult = {
	query: string;
	filter: string | null;
	status: ReplayStatus;
	d1Ids: string[];
	expectedIds: string[] | null;
	/** |azure top-k ∩ d1 top-k|, null without a baseline or on error. */
	matched: number | null;
	/** matched / azure ids; null when Azure returned nothing (nothing to overlap), without a baseline, or on error. */
	overlapAtK: number | null;
	/** D1's first id equals Azure's first id; null when either side is empty, without a baseline, or on error. */
	topHitAgrees: boolean | null;
	sameOrder: boolean | null;
	error: string | null;
};

export type ReplayMetrics = {
	queries: number;
	compared: number;
	agree: number;
	diverge: number;
	noBaseline: number;
	errors: number;
	/** Mean overlap@k over compared queries whose Azure page was non-empty; null when none. */
	meanOverlapAtK: number | null;
	/** agree / compared; null when nothing was compared. */
	agreementRate: number | null;
	/** Share of queries with both first ids present whose first ids are equal; null when none. */
	topHitAgreementRate: number | null;
	topHitCompared: number;
	sameOrder: number;
};

export type ReplayReport = {
	schemaVersion: number;
	generatedAt: string;
	environment: { database: string; workerVersion: string; k: number; inputQueries: number; run: number; limit: number | null };
	metrics: ReplayMetrics;
	verdict: string;
	/** True only for the "no divergence" verdict. */
	accepted: boolean;
	results: ReplayResult[];
};

/** Pure per-query comparison. `expected` null = no baseline. */
export function compareIds(d1Ids: string[], expected: string[] | null, k: number): Pick<ReplayResult, "status" | "matched" | "overlapAtK" | "topHitAgrees" | "sameOrder"> {
	if (expected === null) return { status: ReplayStatus.NoBaseline, matched: null, overlapAtK: null, topHitAgrees: null, sameOrder: null };
	const d1 = d1Ids.slice(0, k);
	const az = expected.slice(0, k);
	const set = new Set(d1);
	const matched = az.filter((id) => set.has(id)).length;
	const needed = Math.min(Math.max(k - 1, 1), az.length);
	const bothEmpty = az.length === 0 && d1.length === 0;
	const agree = az.length === 0 ? d1.length === 0 : matched >= needed;
	return {
		status: agree || bothEmpty ? ReplayStatus.Agree : ReplayStatus.Diverge,
		matched,
		overlapAtK: az.length === 0 ? null : matched / az.length,
		topHitAgrees: az.length === 0 || d1.length === 0 ? null : az[0] === d1[0],
		sameOrder: az.length === d1.length && az.every((id, i) => id === d1[i])
	};
}

export function computeMetrics(results: ReplayResult[]): ReplayMetrics {
	const count = (s: ReplayStatus) => results.filter((r) => r.status === s).length;
	const compared = results.filter((r) => r.status === ReplayStatus.Agree || r.status === ReplayStatus.Diverge);
	const overlaps = compared.map((r) => r.overlapAtK).filter((x): x is number => x !== null);
	const tops = compared.map((r) => r.topHitAgrees).filter((x): x is boolean => x !== null);
	return {
		queries: results.length,
		compared: compared.length,
		agree: count(ReplayStatus.Agree),
		diverge: count(ReplayStatus.Diverge),
		noBaseline: count(ReplayStatus.NoBaseline),
		errors: count(ReplayStatus.Error),
		meanOverlapAtK: overlaps.length ? overlaps.reduce((a, b) => a + b, 0) / overlaps.length : null,
		agreementRate: compared.length ? count(ReplayStatus.Agree) / compared.length : null,
		topHitAgreementRate: tops.length ? tops.filter(Boolean).length / tops.length : null,
		topHitCompared: tops.length,
		sameOrder: compared.filter((r) => r.sameOrder).length
	};
}

/**
 * INCONCLUSIVE (a failed query, or nothing compared) beats DIVERGENCES PRESENT beats PARTIAL (a
 * truncated run, or queries without an Azure snapshot) beats "no divergence". An empty or failed
 * run is never a pass.
 */
export function replayVerdict(m: ReplayMetrics, input: { inputQueries: number; run: number; limit: number | null }): string {
	if (m.queries === 0) return "INCONCLUSIVE (no queries were run)";
	if (m.errors > 0) return `INCONCLUSIVE (${m.errors} of ${m.queries} queries failed to read from D1; ${m.diverge} diverging)`;
	if (m.compared === 0) return `INCONCLUSIVE (no query had an Azure snapshot, so nothing was compared; ${m.noBaseline} ran on D1 only)`;
	if (m.diverge > 0) return `DIVERGENCES PRESENT (${m.diverge} of ${m.compared} compared queries miss the overlap rule)`;
	const reasons: string[] = [];
	if (input.run < input.inputQueries) reasons.push(`SEARCH_REPLAY_LIMIT=${input.limit}, ${input.run} of ${input.inputQueries} queries run`);
	if (m.noBaseline > 0) reasons.push(`${m.noBaseline} queries without an Azure snapshot`);
	if (reasons.length) return `PARTIAL (${reasons.join("; ")}; ${m.agree} of ${m.compared} compared agree)`;
	return `no divergence (${m.agree} of ${m.compared} compared queries agree)`;
}

/**
 * `docsSearch` turns any thrown error into a 503, which would hide a refused write as a failed
 * read. This wrapper remembers the first {@link ReadOnlyViolationError} the database handle raises,
 * so the run can stop on it instead of recording it as a query error.
 */
function watchViolations(db: D1Database): { db: D1Database; violation: () => ReadOnlyViolationError | null } {
	let seen: ReadOnlyViolationError | null = null;
	const note = (e: unknown): never => {
		if (e instanceof ReadOnlyViolationError && !seen) seen = e;
		throw e;
	};
	const guard = <T>(fn: () => T): T => {
		try {
			const r = fn();
			return r instanceof Promise ? (r.catch(note) as T) : r;
		} catch (e) {
			return note(e);
		}
	};
	const wrapStmt = (stmt: D1PreparedStatement): D1PreparedStatement =>
		new Proxy(stmt, {
			get(target, prop) {
				const v = Reflect.get(target, prop) as unknown;
				if (typeof v !== "function") return v;
				return (...args: unknown[]) => {
					const r = guard(() => (v as (...a: unknown[]) => unknown).apply(target, args));
					return prop === "bind" ? wrapStmt(r as D1PreparedStatement) : r;
				};
			}
		});
	const wrapDb = <T extends object>(target: T): T =>
		new Proxy(target, {
			get(t, prop) {
				const v = Reflect.get(t, prop) as unknown;
				if (typeof v !== "function") return v;
				return (...args: unknown[]) => {
					const r = guard(() => (v as (...a: unknown[]) => unknown).apply(t, args));
					if (prop === "prepare") return wrapStmt(r as D1PreparedStatement);
					if (prop === "withSession") return wrapDb(r as object);
					return r;
				};
			}
		});
	return { db: wrapDb(db), violation: () => seen };
}

async function search(db: D1Database, q: ReplayQuery, k: number): Promise<string[]> {
	const resp = await docsSearch(
		new Request("https://search.internal/indexes/replay/docs/search", {
			method: "POST",
			body: JSON.stringify({ search: q.query, searchMode: "any", queryType: "simple", top: k, ...(q.filter ? { filter: q.filter } : {}) })
		}),
		{ SEARCH_DB: db },
		DEFAULT_RANKING
	);
	if (!resp.ok) throw new Error(`docsSearch ${resp.status}`);
	return ((await resp.json()) as { value: { id: string }[] }).value.map((d) => d.id);
}

export async function runReplay(options: { db: D1Database; queries: ReplayQuery[]; database: string; workerVersion: string; now: Date; k?: number; limit?: number | null }): Promise<ReplayReport> {
	const k = options.k ?? DEFAULT_K;
	if (!Number.isInteger(k) || k < 1 || k > MAX_K) throw new ReplayInputError([`k must be an integer from 1 to ${MAX_K}`]);
	const limit = options.limit ?? null;
	const queries = options.queries.slice(0, limit ?? undefined);
	const results: ReplayResult[] = [];
	const watched = watchViolations(options.db);
	for (const q of queries) {
		const base = { query: q.query, filter: q.filter ?? null, expectedIds: q.expectedTopIds ?? null };
		try {
			const d1Ids = await search(watched.db, q, k);
			const violation = watched.violation();
			if (violation) throw violation;
			results.push({ ...base, d1Ids, ...compareIds(d1Ids, q.expectedTopIds ?? null, k), error: null });
		} catch (e) {
			const violation = watched.violation() ?? (e instanceof ReadOnlyViolationError ? e : null);
			if (violation) throw violation; // a write attempt is never a per-query result: stop the run
			results.push({ ...base, d1Ids: [], status: ReplayStatus.Error, matched: null, overlapAtK: null, topHitAgrees: null, sameOrder: null, error: e instanceof Error ? e.message.slice(0, 200) : "unknown error" });
		}
	}
	const metrics = computeMetrics(results);
	const env = { database: options.database, workerVersion: options.workerVersion, k, inputQueries: options.queries.length, run: queries.length, limit };
	const verdict = replayVerdict(metrics, env);
	return { schemaVersion: REPLAY_SCHEMA_VERSION, generatedAt: options.now.toISOString(), environment: env, metrics, verdict, accepted: verdict.startsWith("no divergence"), results };
}

const cell = (s: string | null) => (s ?? "").replace(/\|/g, "\\|").replace(/\s+/g, " ");
const pct = (x: number | null) => (x === null ? "n/a" : `${(x * 100).toFixed(1)}%`);

export function renderReplayMarkdown(r: ReplayReport): string {
	const m = r.metrics;
	return [
		"# Typed-search replay (Api#396)",
		"",
		`Generated: ${r.generatedAt}`,
		`Database: ${r.environment.database} (read-only, real \`docsSearch\`, DEFAULT_RANKING)`,
		`Worker version under test: ${r.environment.workerVersion}`,
		`k: ${r.environment.k}; queries run: ${r.environment.run} of ${r.environment.inputQueries}${r.environment.limit === null ? "" : ` (SEARCH_REPLAY_LIMIT=${r.environment.limit})`}`,
		"",
		`Verdict: ${r.verdict}`,
		"",
		"| Metric | Value |",
		"|---|---|",
		`| Compared (Azure snapshot present) | ${m.compared} |`,
		`| Agree (overlap rule) | ${m.agree} |`,
		`| Diverge | ${m.diverge} |`,
		`| No baseline | ${m.noBaseline} |`,
		`| Errors | ${m.errors} |`,
		`| Agreement rate | ${pct(m.agreementRate)} |`,
		`| Mean overlap@${r.environment.k} (non-empty Azure pages) | ${pct(m.meanOverlapAtK)} |`,
		`| Top-hit agreement | ${pct(m.topHitAgreementRate)} (of ${m.topHitCompared}) |`,
		`| Identical order | ${m.sameOrder} |`,
		"",
		`Agree = at least min(max(k-1, 1), Azure ids) of Azure's top ${r.environment.k} are in D1's top ${r.environment.k} (the soak's overlap SLO); both empty also agrees. Top-hit agreement counts only queries where both sides returned a hit. Azure results come from the supplied snapshot only: this replay never calls Azure. A pass says nothing about queries that were not captured.`,
		"",
		"This report contains captured user query text: keep it out of git and public threads.",
		"",
		"## Queries",
		"",
		"| Query | Filter | Status | Matched | Overlap | Top hit | D1 top 3 | Azure top 3 | Error |",
		"|---|---|---|---|---|---|---|---|---|",
		...r.results.map(
			(x) =>
				`| \`${cell(x.query)}\` | ${cell(x.filter)} | ${x.status} | ${x.matched ?? ""} | ${x.overlapAtK === null ? "" : pct(x.overlapAtK)} | ${x.topHitAgrees === null ? "" : x.topHitAgrees ? "yes" : "no"} | ${cell(x.d1Ids.slice(0, 3).join(", "))} | ${cell((x.expectedIds ?? []).slice(0, 3).join(", "))} | ${cell(x.error)} |`
		),
		""
	].join("\n");
}

export const renderReplayJson = (r: ReplayReport): string => JSON.stringify(r, null, 2) + "\n";

/** Opt-in gate on top of {@link liveConfigFromEnv}: the input file path and optional limit / k. Pure, so unit tested. */
export function replayOptionsFromEnv(env: Record<string, string | undefined>): { ok: true; inputPath: string; limit: number | null; k: number } | { ok: false; message: string } {
	const inputPath = env.SEARCH_REPLAY_INPUT?.trim();
	if (!inputPath) return { ok: false, message: "SEARCH_REPLAY_INPUT (path to the JSONL of captured queries) is not set." };
	const num = (v: string | undefined) => (v === undefined || v.trim() === "" ? null : Number(v));
	const limit = num(env.SEARCH_REPLAY_LIMIT);
	if (limit !== null && (!Number.isInteger(limit) || limit < 1)) return { ok: false, message: "SEARCH_REPLAY_LIMIT must be a positive integer." };
	const k = num(env.SEARCH_REPLAY_K) ?? DEFAULT_K;
	if (!Number.isInteger(k) || k < 1 || k > MAX_K) return { ok: false, message: `SEARCH_REPLAY_K must be an integer from 1 to ${MAX_K}.` };
	return { ok: true, inputPath, limit, k };
}
