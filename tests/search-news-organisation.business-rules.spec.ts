import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import searchWorker from "../workers/search/src/index";
import { parseAdminDocsRequest, toDocRow, type SearchDocUpsert } from "../workers/search/src/admin-docs";
import { searchIndexDocSchema } from "../src/openapiSchemas";
import { parseODataFilter } from "../workers/search/src/odata";
import { prepareSearch } from "../workers/search/src/docs-search";
import type { SearchEnv } from "../workers/search/src/env";
import { applySearchMigration, d1, migratedSearchDb, migratedSearchDbThrough, searchMigrationsDir } from "./support/searchD1";

/** cultpodcasts/Api#596 (RPP #1672, ADR 0008): news organisation on a search document, migration 0009. */

const T0 = Date.UTC(2026, 11, 1);
const file = "0009_news_organisation_fields.sql";
const ORG = "0b9c3a5e-1f0d-4c7a-9d57-2a2f3a1b4c5d";
const NEWS_PODCAST_EPISODE = "3f2504e0-4f89-11d3-9a0c-0305e82c3301";

function doc(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return { id, title: `Title ${id}`, release: "2026-11-01T10:00:00Z", duration: "00:45:00", modifiedAt: T0, ...overrides };
}

const owned = { newsOrganisationId: ORG, newsOrganisationName: "Outlet" };
const parse = (d: Record<string, unknown>) => parseAdminDocsRequest(JSON.stringify({ upserts: [d] })).upserts[0] as SearchDocUpsert;

describe("news organisation on a search document (Api #596)", () => {
	it("accepts the two fields on the OpenAPI document schema and stores them, NULL when absent", () => {
		expect(searchIndexDocSchema.parse(doc("a", owned))).toMatchObject(owned);
		expect(toDocRow(parse(doc("a", owned)))).toMatchObject({ news_organisation_id: ORG, news_organisation_name: "Outlet" });
		expect(toDocRow(parse(doc("a")))).toMatchObject({ news_organisation_id: null, news_organisation_name: null });
		expect(() => parse(doc("a", { newsOrganisationId: 1 }))).toThrow(/newsOrganisationId must be a string/);
	});

	describe("filters and facets over POST /admin/docs data", () => {
		let env: SearchEnv;
		beforeEach(async () => {
			vi.spyOn(console, "log").mockImplementation(() => {});
			vi.spyOn(console, "info").mockImplementation(() => {});
			env = { SEARCH_DB: d1(migratedSearchDb()), searchEnvironment: "preview" };
			await fetch("/admin/docs", {
				upserts: [
					doc("podcast", { contentKind: "Episode" }),
					doc(NEWS_PODCAST_EPISODE, { contentKind: "Episode", ...owned }),
					doc("report", { contentKind: "NewsReport" }),
					doc("film", { contentKind: "Film" })
				]
			});
		});
		afterEach(() => vi.restoreAllMocks());

		const fetch = async (path: string, body?: unknown) => {
			const res = await searchWorker.fetch(
				new Request(`https://search.internal${path}`, body === undefined ? undefined : { method: "POST", body: JSON.stringify(body) }),
				env
			);
			expect(res.status).toBe(200);
			return (await res.json()) as any;
		};
		const search = (body: Record<string, unknown>) => fetch("/indexes/cultpodcasts/docs/search", { search: "*", count: true, ...body });
		const ids = async (filter: string, text = "*") =>
			(await search({ filter, search: text })).value.map((hit: { id: string }) => hit.id).sort();

		const NEWS = "(search.in(contentKind, 'NewsReport', '£') or (newsOrganisationId ne null))";

		it.each(["*", "title"])("keeps news-podcast episodes in the Podcast kind (search %s)", async (text) => {
			expect(await ids("search.in(contentKind, 'Episode', '£')", text)).toEqual([NEWS_PODCAST_EPISODE, "podcast"]);
		});

		it.each(["*", "title"])("lets the News kind return news reports and anything with an organisation (search %s)", async (text) => {
			expect(await ids(NEWS, text)).toEqual([NEWS_PODCAST_EPISODE, "report"]);
		});

		it("filters an organisation's episodes by id or name", async () => {
			expect(await ids(`newsOrganisationId eq '${ORG}'`)).toEqual([NEWS_PODCAST_EPISODE]);
			expect(await ids("newsOrganisationName eq 'Outlet'")).toEqual([NEWS_PODCAST_EPISODE]);
		});

		it.each(["*", "title"])("facets newsOrganisationId without a null bucket (search %s)", async (text) => {
			const res = await search({ search: text, facets: ["newsOrganisationId,count:1", "contentKind"] });
			expect(res["@search.facets"].newsOrganisationId).toEqual([{ value: ORG, count: 1 }]);
			expect(res["@search.facets"].contentKind).toContainEqual({ value: "Episode", count: 2 });
		});

		it("returns the fields only on a document that has an organisation", async () => {
			const hits = (await search({})).value as Record<string, unknown>[];
			const hit = hits.find((h) => h.id === NEWS_PODCAST_EPISODE)!;
			expect(hit).toMatchObject({ contentKind: "Episode", ...owned });
			for (const other of hits.filter((h) => h !== hit)) {
				expect(other).not.toHaveProperty("newsOrganisationId");
				expect(other).not.toHaveProperty("newsOrganisationName");
			}
			expect(JSON.stringify(await fetch(`/docs/${NEWS_PODCAST_EPISODE}`))).toContain(`"newsOrganisationId":"${ORG}"`);
		});

		it("clears them when a later upsert has no organisation", async () => {
			await fetch("/admin/docs", { upserts: [doc(NEWS_PODCAST_EPISODE, { modifiedAt: T0 + 1 })] });
			expect(await ids("newsOrganisationId ne null")).toEqual([]);
		});
	});
});

describe("search page plan for the News kind browse (Api #609)", () => {
	const SEARCH_IN = "(search.in(contentKind, 'NewsReport', '£') or (newsOrganisationId ne null))";
	const EQ = "(contentKind eq 'NewsReport' or newsOrganisationId ne null)";
	const pagePlan = (body: Record<string, unknown>) => {
		const { page } = prepareSearch({ search: "*", ...body });
		const rows = migratedSearchDb().prepare(`EXPLAIN QUERY PLAN ${page.sql}`).all(...(page.binds as string[]));
		return JSON.stringify(rows);
	};

	it.each([
		[SEARCH_IN, undefined],
		[SEARCH_IN, "release asc"],
		[EQ, "release desc"]
	])("reads the News page from both indexes, not the release index (%s, %s)", (filter, orderby) => {
		const plan = pagePlan({ filter, orderby });
		expect(plan).toContain("MULTI-INDEX OR");
		expect(plan).toContain("idx_search_docs_kind_release");
		expect(plan).toContain("idx_search_docs_news_organisation_release");
		expect(plan).not.toContain("idx_search_docs_release");
	});

	it.each([
		["no filter", undefined],
		["Podcast and News together", "search.in(contentKind, 'Episode£NewsReport', '£') or (newsOrganisationId ne null)"]
	])("keeps the release index for other browses (%s)", (_name, filter) => {
		expect(pagePlan({ filter })).toContain("idx_search_docs_release");
	});

	it("keeps the series index when the News kind is narrowed to a series", () => {
		expect(pagePlan({ filter: `${SEARCH_IN} and seriesName eq 'Show'` })).toContain("idx_search_docs_series_release");
	});
});

describe("search migration 0009: news organisation (Api #596)", () => {
	const sql = readFileSync(resolve(searchMigrationsDir, file), "utf8");

	it("documents its rollback and bumps schema_version to 9", () => {
		expect(sql).toMatch(/Rollback:[\s\S]*DROP INDEX idx_search_docs_news_organisation_release/);
		expect(sql).toMatch(/UPDATE\s+search_meta\s+SET\s+value\s*=\s*'9'\s+WHERE\s+key\s*=\s*'schema_version'/i);
	});

	it("leaves existing rows NULL and the FTS column list unchanged, and indexes an organisation's rows", () => {
		const db = migratedSearchDbThrough(8);
		db.prepare(
			"INSERT INTO search_docs (id, kind, title, release, duration, bbc, internet_archive, svc, modified_at) VALUES ('old', 'Episode', 't', '2026-11-01T10:00:00Z', '00:10:00', '', '', '', 1)"
		).run();
		const ftsColumns = () => (db.prepare("PRAGMA table_info(search_fts)").all() as { name: string }[]).map((c) => c.name);
		const before = ftsColumns();
		applySearchMigration(db, file);
		expect({ ...(db.prepare("SELECT news_organisation_id AS o, news_organisation_name AS n FROM search_docs WHERE id = 'old'").get() as any) })
			.toEqual({ o: null, n: null });
		expect(ftsColumns()).toEqual(before);
		const plan = db.prepare("EXPLAIN QUERY PLAN SELECT id FROM search_docs d WHERE d.news_organisation_id = ? ORDER BY d.release DESC, d.id ASC").all(ORG);
		expect(JSON.stringify(plan)).toContain("idx_search_docs_news_organisation_release");
		db.exec("INSERT INTO search_fts(search_fts, rank) VALUES ('integrity-check', 1)");
	});

	it("answers the News kind from indexes, not a walk of the table", () => {
		const filter = parseODataFilter("(search.in(contentKind, 'NewsReport', '£') or (newsOrganisationId ne null))");
		const plan = migratedSearchDb()
			.prepare(`EXPLAIN QUERY PLAN SELECT COUNT(*) FROM search_docs d WHERE ${filter.sql}`)
			.all(...(filter.binds as string[]));
		expect(JSON.stringify(plan)).toContain("MULTI-INDEX OR");
		expect(JSON.stringify(plan)).toContain("idx_search_docs_news_organisation_release");
	});
});
