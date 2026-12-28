/**
 * Api#525 reproduction: what one long, title-like search costs, over a synthetic corpus. No network,
 * no real search text, no remote D1.
 *
 * `npx vitest run --config workers/search/harness/vitest.config.ts long-search`
 *
 * D1 answers one query at a time per database instance, so the SQL time of one search times the number
 * of searches in a burst is how long that burst keeps the instance busy. This cannot produce D1's
 * "overloaded" error, which only the platform raises; it measures the work that leads to it.
 * The corpus is 30,000 documents (production has about 90,000, and cost grows with the matches);
 * `BENCH_DOCS` changes it. A large corpus can outlive the test worker.
 */
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { prepareSearch, type ODataSearchRequest, type SearchStatement } from "../src/docs-search";

const DOCS = Number(process.env.BENCH_DOCS ?? 30_000);
const SEARCHES = 7;

const report = (line: string) => process.stdout.write(`${line}\n`);

/** Deterministic, so two runs compare. */
let seed = 525;
const random = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);

/** Zipf-like: a few words are in most documents, most words are rare, as in real text. */
const word = () => `w${Math.floor(20_000 ** random())}`;
const words = (n: number) => Array.from({ length: n }, word).join(" ");

function corpus(): { db: DatabaseSync; titles: string[] } {
	const db = new DatabaseSync(":memory:");
	const dir = resolve(process.cwd(), "workers/search/migrations");
	for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
		db.exec(readFileSync(resolve(dir, file), "utf8"));
	}
	const doc = db.prepare(
		"INSERT INTO search_docs (id, kind, title, series_name, description, subjects_text, release, duration) VALUES (?, 'Episode', ?, ?, ?, ?, ?, '01:00:00')"
	);
	const subject = db.prepare("INSERT OR IGNORE INTO doc_subjects (rowid_ref, subject) VALUES (?, ?)");
	const titles: string[] = [];
	db.exec("BEGIN");
	for (let i = 1; i <= DOCS; i++) {
		const title = words(8);
		const subjects = [`subject ${Math.floor(300 ** random())}`, `subject ${Math.floor(300 ** random())}`];
		doc.run(
			`doc-${i}`,
			title,
			`series ${Math.floor(2_000 ** random())}`,
			words(150),
			subjects.join("\n"),
			new Date(Date.UTC(2020, 0, 1) + i * 60_000).toISOString().replace(".000Z", "Z")
		);
		for (const s of subjects) subject.run(i, s);
		if (i % Math.ceil(DOCS / 100) === 0) titles.push(title);
	}
	db.exec("COMMIT");
	db.exec("INSERT INTO search_fts(search_fts) VALUES ('optimize')");
	return { db, titles };
}

/** What the website's search page sends. */
const websiteRequest = (search: string): ODataSearchRequest => ({
	search,
	searchMode: "any",
	queryType: "simple",
	count: true,
	top: 20,
	facets: ["seriesName,count:1000,sort:count", "subjects,count:1000,sort:count", "contentKind,count:10"]
});

describe("Api#525: cost of long searches", () => {
	it(`measures ${SEARCHES} long searches over ${DOCS} synthetic documents`, () => {
		const { db, titles } = corpus();
		const run = (s: SearchStatement) => {
			const started = performance.now();
			const rows = db.prepare(s.sql).all(...(s.binds as never[]));
			return { ms: performance.now() - started, rows };
		};
		const totals = new Map<string, number>();
		let matched = 0;
		let separate = 0;
		for (let i = 0; i < SEARCHES; i++) {
			// Title-like: a real document's title plus four more words, twelve in all.
			const prepared = prepareSearch(websiteRequest(`${titles[i * 13]} ${words(4)}`));
			const alone: [string, SearchStatement][] = [
				["count", prepared.count!],
				...prepared.facets.map((f) => [`facet ${f.field}`, f.statement] as [string, SearchStatement])
			];
			const aggregates = prepared.aggregates!.map((s) => ["count and facets", s] as [string, SearchStatement]);
			for (const [name, statement] of [["page", prepared.page] as [string, SearchStatement], ...aggregates]) {
				totals.set(name, (totals.get(name) ?? 0) + run(statement).ms);
			}
			// For comparison only: the count and facets one statement at a time, as before Api#525.
			for (const [name, statement] of alone) {
				const { ms, rows } = run(statement);
				separate += ms;
				if (name === "count") matched += (rows[0] as { n: number }).n;
			}
		}
		const total = [...totals.values()].reduce((a, b) => a + b, 0);
		report(`documents ${DOCS}; matched per search ${Math.round(matched / SEARCHES)}`);
		for (const [name, ms] of totals) report(`${name}: ${(ms / SEARCHES).toFixed(0)} ms per search`);
		report(`count and facets run separately (not in the total): ${(separate / SEARCHES).toFixed(0)} ms per search`);
		report(`one search ${(total / SEARCHES).toFixed(0)} ms; ${SEARCHES} searches ${total.toFixed(0)} ms of database time`);
		expect(matched).toBeGreaterThan(0);
	});

	// What counts as "long" (long-search-gate.ts) is read off this table.
	it("measures one search by its number of words", () => {
		const { db, titles } = corpus();
		for (const n of [1, 2, 3, 4, 5, 6, 8, 10, 12]) {
			let ms = 0;
			for (let i = 0; i < SEARCHES; i++) {
				const text = `${titles[i * 13]} ${words(4)}`.split(" ").slice(0, n).join(" ");
				const prepared = prepareSearch(websiteRequest(text));
				for (const statement of [prepared.page, ...prepared.aggregates!]) {
					const started = performance.now();
					db.prepare(statement.sql).all(...(statement.binds as never[]));
					ms += performance.now() - started;
				}
			}
			report(`${n} words: ${(ms / SEARCHES).toFixed(0)} ms per search`);
		}
	}, 120_000);
});
