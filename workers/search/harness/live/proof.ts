/**
 * Live phrase-first / exact-title proof (cultpodcasts/Api#394, cutover T1; evidence for RPP #1317 / SP-1.8).
 *
 * Runs the real `docsSearch` over whatever D1 the (read-only) database handle points at, for:
 * - every Film title and every Film alternative title (AKA), unquoted: that film must rank first;
 * - the curated exact-title / exact-AKA cases in `cases.ts`;
 * - the quoted-phrase cases: quoted text must still behave as a phrase.
 * and renders a stable markdown / JSON report a human can accept on #1317.
 *
 * Harness tooling only: never imported by the deployed Workers, so no Worker version bump.
 */
import { docsSearch } from "../../src/docs-search";
import { DEFAULT_RANKING, normalizeTitle } from "../../src/ranking";
import { exactAka, exactTitle, quoted } from "../cases";

export const REPORT_SCHEMA_VERSION = 1;

export enum CaseGroup {
	FilmTitle = "film-title",
	FilmAka = "film-aka",
	CuratedTitle = "curated-title",
	CuratedAka = "curated-aka",
	Quoted = "quoted"
}

export enum CaseStatus {
	Pass = "pass",
	Fail = "fail",
	/** Quoted cases only: a hit lacks the phrase in the fields the response shows (guests and curator terms are never returned), so a person checks it. */
	Review = "review"
}

export type ProofCase = { group: CaseGroup; query: string; expectedTitle: string | null };
export type TopHit = { rank: number; id: string; title: string | null; kind: string | null };
export type CaseResult = {
	group: CaseGroup;
	query: string;
	expectedTitle: string | null;
	status: CaseStatus;
	/** 1-based rank of the expected title within the top 10; null when absent or no expected title. */
	expectedRank: number | null;
	hits: number;
	top: TopHit[];
};

export type ProofReport = {
	schemaVersion: number;
	generatedAt: string;
	environment: { database: string; workerVersion: string; searchSchemaVersion: string | null; documentsByKind: Record<string, number> };
	summary: Record<CaseGroup, { total: number; pass: number; fail: number; review: number }>;
	/** True when no case failed (reviews are for a person to look at). */
	accepted: boolean;
	cases: CaseResult[];
};

type Doc = Record<string, unknown> & { id: string; title?: string | null; contentKind?: string | null; alternativeTitles?: string[] | null };

const TOP = 10;
const SHOWN = 3;

async function search(db: D1Database, query: string): Promise<Doc[]> {
	const resp = await docsSearch(
		new Request("https://search.internal/indexes/live/docs/search", {
			method: "POST",
			body: JSON.stringify({ search: query, searchMode: "any", queryType: "simple", top: TOP })
		}),
		{ SEARCH_DB: db },
		DEFAULT_RANKING
	);
	if (!resp.ok) throw new Error(`docsSearch ${resp.status} for ${JSON.stringify(query)}`);
	return ((await resp.json()) as { value: Doc[] }).value;
}

const norm = (s: string) => normalizeTitle(s.replace(/\s+/g, " ").trim());

/** The hit's title, or one of its AKAs, is the query (another document may share the exact title). */
export const isTitleOrAka = (doc: Doc | undefined, query: string): boolean =>
	!!doc && [doc.title ?? "", ...(doc.alternativeTitles ?? [])].some((t) => norm(t) === norm(query));

/** Quoted segments of the query: `"sea org" miscavige` -> [`sea org`]. */
export const quotedSegments = (query: string): string[] => [...query.matchAll(/"([^"]+)"/g)].map((m) => m[1]);

const textOf = (doc: Doc): string => norm(Object.values(doc).flatMap((v) => (typeof v === "string" ? [v] : Array.isArray(v) ? v.filter((x) => typeof x === "string") : [])).join("\n"));

export function filmCases(rows: { title: string | null; alternative_titles: string | null }[], limit: number | null = null): ProofCase[] {
	const cases: ProofCase[] = [];
	const seen = new Set<string>();
	const add = (c: ProofCase) => {
		const key = `${c.group}\u0000${c.query.toLowerCase()}`;
		if (c.query.trim() && !seen.has(key)) {
			seen.add(key);
			cases.push(c);
		}
	};
	for (const row of rows.slice(0, limit ?? undefined)) {
		if (!row.title) continue;
		add({ group: CaseGroup.FilmTitle, query: row.title, expectedTitle: row.title });
		for (const aka of (row.alternative_titles ?? "").split("\n")) add({ group: CaseGroup.FilmAka, query: aka.trim(), expectedTitle: row.title });
	}
	return cases;
}

export const curatedCases = (): ProofCase[] => [
	...exactTitle.map((c) => ({ group: CaseGroup.CuratedTitle, query: c.query, expectedTitle: c.title })),
	...exactAka.map((c) => ({ group: CaseGroup.CuratedAka, query: c.query, expectedTitle: c.title })),
	...quoted.map((q) => ({ group: CaseGroup.Quoted, query: q, expectedTitle: null }))
];

export async function runCase(db: D1Database, c: ProofCase): Promise<CaseResult> {
	const docs = await search(db, c.query);
	const top = docs.slice(0, SHOWN).map((d, i) => ({ rank: i + 1, id: d.id, title: d.title ?? null, kind: d.contentKind ?? null }));
	const base = { group: c.group, query: c.query, expectedTitle: c.expectedTitle, hits: docs.length, top };
	if (c.group === CaseGroup.Quoted) {
		const segments = quotedSegments(c.query).map(norm);
		const allShow = docs.length > 0 && docs.every((d) => segments.every((s) => textOf(d).includes(s)));
		return { ...base, status: allShow ? CaseStatus.Pass : docs.length === 0 ? CaseStatus.Fail : CaseStatus.Review, expectedRank: null };
	}
	const idx = c.expectedTitle ? docs.findIndex((d) => d.title === c.expectedTitle) : -1;
	return { ...base, status: isTitleOrAka(docs[0], c.query) ? CaseStatus.Pass : CaseStatus.Fail, expectedRank: idx === -1 ? null : idx + 1 };
}

export async function runProof(options: { db: D1Database; database: string; workerVersion: string; now: Date; filmLimit?: number | null }): Promise<ProofReport> {
	const { db } = options;
	const kinds = await db.prepare("SELECT kind, COUNT(*) AS n FROM search_docs GROUP BY kind ORDER BY kind").all<{ kind: string; n: number }>();
	const schema = await db.prepare("SELECT value FROM search_meta WHERE key = 'schema_version'").first<{ value: string }>();
	const films = await db
		.prepare("SELECT title, alternative_titles FROM search_docs WHERE kind = 'Film' ORDER BY title, id")
		.all<{ title: string | null; alternative_titles: string | null }>();
	const cases = [...filmCases(films.results, options.filmLimit ?? null), ...curatedCases()];
	const results: CaseResult[] = [];
	for (const c of cases) results.push(await runCase(db, c));
	const summary = Object.fromEntries(Object.values(CaseGroup).map((g) => [g, { total: 0, pass: 0, fail: 0, review: 0 }])) as ProofReport["summary"];
	for (const r of results) {
		summary[r.group].total++;
		summary[r.group][r.status]++;
	}
	return {
		schemaVersion: REPORT_SCHEMA_VERSION,
		generatedAt: options.now.toISOString(),
		environment: {
			database: options.database,
			workerVersion: options.workerVersion,
			searchSchemaVersion: schema?.value ?? null,
			documentsByKind: Object.fromEntries(kinds.results.map((k) => [k.kind, k.n]))
		},
		summary,
		accepted: results.every((r) => r.status !== CaseStatus.Fail),
		cases: results
	};
}

const cell = (s: string | null) => (s ?? "").replace(/\|/g, "\\|").replace(/\s+/g, " ");

/** Stable, human-readable report: fixed headings and column order, one row per case. */
export function renderMarkdown(r: ProofReport): string {
	const lines = [
		"# Phrase-first / exact-title live proof (Api#394)",
		"",
		`Generated: ${r.generatedAt}`,
		`Database: ${r.environment.database} (read-only, real \`docsSearch\`, DEFAULT_RANKING)`,
		`Worker version under test: ${r.environment.workerVersion}`,
		`Search schema_version: ${r.environment.searchSchemaVersion ?? "unknown"}`,
		`Documents: ${Object.entries(r.environment.documentsByKind).map(([k, n]) => `${k} ${n}`).join(", ") || "none"}`,
		"",
		`Verdict: ${r.accepted ? "no failing case" : "FAILING CASES PRESENT"}`,
		"",
		"| Group | Total | Pass | Fail | Review |",
		"|---|---|---|---|---|",
		...Object.values(CaseGroup).map((g) => `| ${g} | ${r.summary[g].total} | ${r.summary[g].pass} | ${r.summary[g].fail} | ${r.summary[g].review} |`),
		"",
		"Pass = the first hit's title or an alternative title is the query (exact-title and AKA groups), or every hit shows the quoted phrase (quoted group). Review = a quoted-group hit does not show the phrase in the fields the response returns (guests and curator terms are not returned): a person decides.",
		"",
		"## Cases",
		"",
		"| Group | Query | Expected | Status | Expected rank | Hits | Top 3 |",
		"|---|---|---|---|---|---|---|",
		...r.cases.map(
			(c) => `| ${c.group} | \`${cell(c.query)}\` | ${cell(c.expectedTitle)} | ${c.status} | ${c.expectedRank ?? ""} | ${c.hits} | ${cell(c.top.map((t) => `${t.rank}. ${t.title ?? t.id} (${t.kind ?? "?"})`).join("; "))} |`
		),
		""
	];
	return lines.join("\n");
}

export const renderJson = (r: ProofReport): string => JSON.stringify(r, null, 2) + "\n";
