import { readFileSync } from "node:fs";
import { matchesGlob } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import ciConfig from "../vitest.config";
import harnessConfig from "../workers/search/harness/vitest.config";
import { CaseGroup, CaseStatus, renderJson, renderMarkdown, runProof } from "../workers/search/harness/live/proof";
import { assertReadOnlySql, ReadOnlyViolationError, readOnlyD1, type D1Transport } from "../workers/search/harness/live/read-only-d1";
import { liveConfigFromEnv, restTransport } from "../workers/search/harness/live/rest-transport";
import { migratedSearchDb, upsertSearchDoc } from "./support/searchD1";

/** Fake transport over in-memory SQLite; records what reached it. */
function fakeTransport(db: DatabaseSync) {
	const seen: string[] = [];
	const transport: D1Transport = async (sql, params) => {
		seen.push(sql);
		return { results: db.prepare(sql).all(...(params as never[])) as Record<string, unknown>[] };
	};
	return { transport, seen };
}

const WRITES = [
	"INSERT INTO search_docs (id) VALUES ('x')",
	"UPDATE search_docs SET title = 'x'",
	"DELETE FROM search_docs",
	"REPLACE INTO search_docs (id) VALUES ('x')",
	"DROP TABLE search_docs",
	"CREATE TABLE t (a)",
	"ALTER TABLE search_docs ADD COLUMN z",
	"PRAGMA writable_schema = 1",
	"PRAGMA foreign_keys = OFF",
	"VACUUM",
	"ATTACH DATABASE 'x' AS y",
	"BEGIN",
	"WITH x AS (SELECT 1) DELETE FROM search_docs",
	"WITH x AS (SELECT 1) REPLACE INTO search_docs (id) VALUES ('x')",
	"WITH x AS (SELECT 1) INSERT OR REPLACE INTO search_docs (id) VALUES ('x')",
	"WITH x AS (SELECT 1), y AS (SELECT 2) UPDATE search_docs SET title = 'x'",
	"WITH x AS (SELECT 1) VALUES (1)",
	"WITH x AS (SELECT 1)",
	"WITH RECURSIVE x(n) AS (SELECT 1) CREATE TABLE t (a)",
	"INSERT OR REPLACE INTO search_docs (id) VALUES ('x')",
	"EXPLAIN DELETE FROM search_docs",
	"EXPLAIN QUERY PLAN WITH x AS (SELECT 1) REPLACE INTO search_docs (id) VALUES ('x')",
	"SELECT 1; DELETE FROM search_docs",
	"SELECT 1;DROP TABLE search_docs",
	"/* hi */ DELETE FROM search_docs",
	"-- hi\nINSERT INTO search_docs (id) VALUES ('x')",
	"",
	"   ;  "
];

describe("search live proof: the read-only adapter refuses anything that is not SELECT or EXPLAIN (Api#394)", () => {
	it.each(WRITES)("refuses %j", (sql) => {
		expect(() => assertReadOnlySql(sql)).toThrow(ReadOnlyViolationError);
	});

	it.each([
		"SELECT 1",
		"WITH a AS (SELECT 1), b AS NOT MATERIALIZED (SELECT (2)) SELECT replace('abc', 'a', 'b') FROM a",
		"select replace (title, 'a', 'b') from search_docs",
		"select title from search_docs where id = ?;",
		"EXPLAIN QUERY PLAN SELECT * FROM search_docs",
		"WITH a AS MATERIALIZED (SELECT rowid FROM search_docs) SELECT * FROM a",
		"SELECT release, CASE WHEN 1 THEN 'a' ELSE 'b' END AS c, replace(title, 'a', 'b') FROM search_docs",
		"SELECT '; DROP TABLE search_docs --' AS s",
		"SELECT \"delete\" FROM t /* ; update */"
	])("allows the read %j (keywords inside literals and comments do not count)", (sql) => {
		expect(() => assertReadOnlySql(sql)).not.toThrow();
	});

	it("refuses an unterminated literal or comment (fails closed)", () => {
		expect(() => assertReadOnlySql("SELECT 'abc")).toThrow(ReadOnlyViolationError);
		expect(() => assertReadOnlySql("SELECT 1 /* x")).toThrow(ReadOnlyViolationError);
	});

	it("refuses at prepare, before any bind or transport call", () => {
		const { transport, seen } = fakeTransport(migratedSearchDb());
		const d = readOnlyD1(transport);
		expect(() => d.prepare("DELETE FROM search_docs")).toThrow(ReadOnlyViolationError);
		expect(() => d.withSession().prepare("INSERT INTO search_docs (id) VALUES ('x')")).toThrow(ReadOnlyViolationError);
		expect(seen).toEqual([]);
	});

	it("never offers run, raw, exec or dump, so a write cannot be issued by another route", async () => {
		const { transport, seen } = fakeTransport(migratedSearchDb());
		const d = readOnlyD1(transport) as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>;
		await expect(d.exec("DELETE FROM search_docs")).rejects.toThrow(ReadOnlyViolationError);
		await expect(d.dump()).rejects.toThrow(ReadOnlyViolationError);
		await expect((d.prepare("SELECT 1") as unknown as { run(): Promise<unknown> }).run()).rejects.toThrow(ReadOnlyViolationError);
		await expect((d.prepare("SELECT 1") as unknown as { raw(): Promise<unknown> }).raw()).rejects.toThrow(ReadOnlyViolationError);
		expect(seen).toEqual([]);
	});

	it("the transport re-checks every statement, whoever calls it", async () => {
		const calls: string[] = [];
		const fetchImpl = (async (_u: string, init: { body: string }) => {
			calls.push(init.body);
			return new Response(JSON.stringify({ success: true, result: [{ results: [], meta: {} }] }));
		}) as unknown as typeof fetch;
		const t = restTransport({ accountId: "a", databaseId: "d", apiToken: "t" }, fetchImpl);
		await expect(t("DELETE FROM search_docs", [])).rejects.toThrow(ReadOnlyViolationError);
		expect(calls).toEqual([]);
		await t("SELECT 1", []);
		expect(calls).toHaveLength(1);
	});

	it("the real docsSearch runs through it, and only SELECT statements reach the transport", async () => {
		const db = migratedSearchDb();
		upsertSearchDoc(db, { id: "f1", kind: "Film", title: "Jesus Camp", alternative_titles: "Camp of Jesus" });
		const { transport, seen } = fakeTransport(db);
		const report = await runProof({ db: readOnlyD1(transport), database: "d", workerVersion: "v", now: new Date(0) });
		expect(seen.length).toBeGreaterThan(10);
		for (const sql of seen) expect(() => assertReadOnlySql(sql)).not.toThrow();
		expect(report.cases.length).toBeGreaterThan(0);
	});
});

describe("search live proof: the live mode is opt-in and unreachable from the default CI run (Api#394)", () => {
	const LIVE_FILE = "workers/search/harness/live-proof.live.ts";

	it("the CI test config (npm test) does not include the live entry point", () => {
		for (const pattern of ciConfig.test!.include!) expect(matchesGlob(LIVE_FILE, pattern)).toBe(false);
	});

	it("the existing ranking harness config (search:ranking) does not include it either", () => {
		for (const pattern of harnessConfig.test!.include!) expect(matchesGlob(LIVE_FILE, pattern)).toBe(false);
	});

	it("npm test and the CI workflow never name the live script", () => {
		const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> };
		expect(pkg.scripts.test).toBe("vitest run");
		expect(pkg.scripts["search:ranking:live"]).toContain("vitest.live.config.ts");
		expect(readFileSync(".github/workflows/test.yml", "utf8")).not.toMatch(/ranking:live|SEARCH_RANKING_LIVE/);
	});

	const full = { SEARCH_RANKING_LIVE: "1", CLOUDFLARE_ACCOUNT_ID: "acct", SEARCH_LIVE_D1_ID: "db-1", CLOUDFLARE_API_TOKEN: "tok", SEARCH_LIVE_CONFIRM: "db-1" };

	it("does nothing without SEARCH_RANKING_LIVE=1", () => {
		expect(liveConfigFromEnv({ ...full, SEARCH_RANKING_LIVE: undefined }).ok).toBe(false);
		expect(liveConfigFromEnv({}).ok).toBe(false);
	});

	it("needs the confirm to name the database id, and the Cloudflare values", () => {
		expect(liveConfigFromEnv({ ...full, SEARCH_LIVE_CONFIRM: "other" }).ok).toBe(false);
		expect(liveConfigFromEnv({ ...full, SEARCH_LIVE_CONFIRM: undefined }).ok).toBe(false);
		expect(liveConfigFromEnv({ ...full, CLOUDFLARE_API_TOKEN: undefined })).toMatchObject({ ok: false, message: expect.stringContaining("CLOUDFLARE_API_TOKEN") });
		expect(liveConfigFromEnv(full).ok).toBe(true);
	});

	it("never puts the token in the message of a refusal", () => {
		const r = liveConfigFromEnv({ ...full, SEARCH_LIVE_CONFIRM: "nope" });
		expect(JSON.stringify(r)).not.toContain("tok");
	});
});

describe("search live proof: the report format is stable (Api#394)", () => {
	function seeded() {
		const db = migratedSearchDb();
		upsertSearchDoc(db, { id: "f1", kind: "Film", title: "Jesus Camp", alternative_titles: "Camp of Jesus\nJesus Camp (2006)" });
		upsertSearchDoc(db, { id: "e1", kind: "Episode", title: "Jesus Camp reviewed", description: "a long chat about jesus camp" });
		upsertSearchDoc(db, { id: "e2", kind: "Episode", title: "Hannah W. speaks", description: "talk" });
		return db;
	}
	const run = async () =>
		runProof({ db: readOnlyD1(fakeTransport(seeded()).transport), database: "db-1", workerVersion: "ver-1", now: new Date("2026-12-17T12:00:00Z") });

	it("renders the same markdown and JSON for the same data", async () => {
		const a = await run();
		const b = await run();
		expect(renderMarkdown(a)).toBe(renderMarkdown(b));
		expect(renderJson(a)).toBe(renderJson(b));
	});

	it("has fixed headings, a summary row per group and one row per case", async () => {
		const r = await run();
		const md = renderMarkdown(r).split("\n");
		expect(md.slice(0, 8)).toEqual([
			"# Phrase-first / exact-title live proof (Api#394)",
			"",
			"Generated: 2026-12-17T12:00:00.000Z",
			"Database: db-1 (read-only, real `docsSearch`, DEFAULT_RANKING)",
			"Worker version under test: ver-1",
			"Search schema_version: 7",
			"Documents: Episode 2, Film 1",
			""
		]);
		for (const g of Object.values(CaseGroup)) expect(md.some((l) => l.startsWith(`| ${g} | `))).toBe(true);
		const rows = md.filter((l) => /^\| (film|curated|quoted)/.test(l) && l.split("|").length === 9 && !/^\| (film|curated|quoted)[a-z-]* \| \d+ \| \d+ \|/.test(l));
		expect(rows).toHaveLength(r.cases.length);
		expect(Object.keys(JSON.parse(renderJson(r)))).toEqual(["schemaVersion", "generatedAt", "environment", "summary", "accepted", "cases"]);
	});

	it("an exact film title and each of its AKAs rank that film first", async () => {
		const r = await run();
		const film = r.cases.filter((c) => c.group === CaseGroup.FilmTitle || c.group === CaseGroup.FilmAka);
		expect(film.map((c) => c.query)).toEqual(["Jesus Camp", "Camp of Jesus", "Jesus Camp (2006)"]);
		for (const c of film) {
			expect(c.status).toBe(CaseStatus.Pass);
			expect(c.expectedRank).toBe(1);
		}
	});

	it("a film limit that truncates the cases is recorded and the verdict is PARTIAL, never a full pass", async () => {
		const db = migratedSearchDb();
		for (const n of [1, 2, 3]) upsertSearchDoc(db, { id: `f${n}`, kind: "Film", title: `Film number ${n}` });
		const r = await runProof({ db: readOnlyD1(fakeTransport(db).transport), database: "d", workerVersion: "v", now: new Date(0), filmLimit: 2 });
		expect(r.environment.filmLimit).toBe(2);
		expect(r.environment.filmsFound).toBe(3);
		expect(r.environment.filmsRun).toBe(2);
		// the tiny corpus fails the curated cases; judge the truncation on the passing rows only
		const passing = renderMarkdown({ ...r, cases: r.cases.filter((c) => c.status !== CaseStatus.Fail) });
		expect(passing).toContain("Verdict: PARTIAL (SEARCH_LIVE_FILM_LIMIT=2, 2 of 3 films run; 0 to review)");
		expect(r.accepted).toBe(false);
		expect(passing).not.toContain("Verdict: no failing case");
	});

	it("zero Film rows is INCONCLUSIVE, not a pass", async () => {
		const db = migratedSearchDb();
		upsertSearchDoc(db, { id: "e1", kind: "Episode", title: "x" });
		const r = await runProof({ db: readOnlyD1(fakeTransport(db).transport), database: "d", workerVersion: "v", now: new Date(0) });
		expect(renderMarkdown(r)).toContain("Verdict: INCONCLUSIVE (no Film rows found");
		expect(r.accepted).toBe(false);
	});

	it("a failed database read rejects the run instead of reporting a verdict", async () => {
		const transport: D1Transport = async () => {
			throw new Error("D1 REST query failed (500)");
		};
		await expect(runProof({ db: readOnlyD1(transport), database: "d", workerVersion: "v", now: new Date(0) })).rejects.toThrow("D1 REST query failed");
	});

	it("a quoted phrase is not satisfied by text spanning two fields, nor by an id or url", async () => {
		const db = migratedSearchDb();
		upsertSearchDoc(db, { id: "twin-flames", kind: "Episode", title: "twin", series_name: "flames", image: "https://x/twin flames.jpg" });
		const r = await runProof({ db: readOnlyD1(fakeTransport(db).transport), database: "d", workerVersion: "v", now: new Date(0), filmLimit: 0 });
		const c = r.cases.find((x) => x.query === '"twin flames"')!;
		expect(c.status).not.toBe(CaseStatus.Pass);
	});

	it("review rows are counted in the verdict line", async () => {
		const db = migratedSearchDb();
		upsertSearchDoc(db, { id: "f1", kind: "Film", title: "Jesus Camp" });
		upsertSearchDoc(db, { id: "e2", kind: "Episode", title: "Hannah", guests: "W. there" });
		const r = await runProof({ db: readOnlyD1(fakeTransport(db).transport), database: "d", workerVersion: "v", now: new Date(0) });
		const reviews = r.cases.filter((c) => c.status === CaseStatus.Review).length;
		if (reviews > 0) expect(renderMarkdown(r)).toMatch(new RegExp(`${reviews} to review`));
		else expect(renderMarkdown(r)).toContain("0 to review");
	});

	it("reports a failing exact-title case and does not accept the run", async () => {
		const db = migratedSearchDb();
		upsertSearchDoc(db, { id: "f1", kind: "Film", title: "Manic" });
		const r = await runProof({ db: readOnlyD1(fakeTransport(db).transport), database: "d", workerVersion: "v", now: new Date(0) });
		// the curated "Children of God" case has no matching document in this tiny corpus
		expect(r.cases.find((c) => c.query === "Children of God")?.status).toBe(CaseStatus.Fail);
		expect(r.accepted).toBe(false);
		expect(renderMarkdown(r)).toContain("FAILING CASES PRESENT");
	});
});
