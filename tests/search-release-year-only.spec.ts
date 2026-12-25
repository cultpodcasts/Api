import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import searchWorker from "../workers/search/src/index";
import { parseAdminDocsRequest, toDocRow, type SearchDocUpsert } from "../workers/search/src/admin-docs";
import { searchIndexDocSchema } from "../src/openapiSchemas";
import type { SearchEnv } from "../workers/search/src/env";
import { applySearchMigration, d1, migratedSearchDb, migratedSearchDbThrough, searchMigrationsDir } from "./support/searchD1";

/** cultpodcasts/RedditPodcastPoster#2024 (RPP PR #2103): year-only news report releases, migration 0008. */

const T0 = Date.UTC(2026, 11, 1);
const file = "0008_release_year_only.sql";

function doc(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return { id, contentKind: "NewsReport", title: `Title ${id}`, release: "1998-01-01T00:00:00Z", duration: "00:45:00", modifiedAt: T0, ...overrides };
}

const parse = (d: Record<string, unknown>) => parseAdminDocsRequest(JSON.stringify({ upserts: [d] })).upserts[0] as SearchDocUpsert;

describe("year-only release on a search document (RPP #2024)", () => {
	it("accepts releaseYearOnly on the OpenAPI document schema, and a payload without it is unchanged", () => {
		expect(searchIndexDocSchema.parse(doc("a", { releaseYearOnly: true })).releaseYearOnly).toBe(true);
		expect(searchIndexDocSchema.parse(doc("a", { releaseYearOnly: null })).releaseYearOnly).toBeNull();
		expect(searchIndexDocSchema.parse(doc("a"))).not.toHaveProperty("releaseYearOnly");
	});

	it("rejects a value that is not a boolean", () => {
		for (const releaseYearOnly of ["true", 1, {}]) {
			expect(searchIndexDocSchema.safeParse(doc("a", { releaseYearOnly })).success).toBe(false);
			expect(() => parse(doc("a", { releaseYearOnly }))).toThrow(/releaseYearOnly must be a boolean/);
		}
	});

	it("stores 1 only for true", () => {
		expect(toDocRow(parse(doc("a", { releaseYearOnly: true }))).release_year_only).toBe(1);
		expect(toDocRow(parse(doc("a", { releaseYearOnly: false }))).release_year_only).toBeNull();
		expect(toDocRow(parse(doc("a", { releaseYearOnly: null }))).release_year_only).toBeNull();
		expect(toDocRow(parse(doc("a"))).release_year_only).toBeNull();
	});

	describe("through POST /admin/docs, then search and lookup", () => {
		let env: SearchEnv;
		beforeEach(() => {
			vi.spyOn(console, "log").mockImplementation(() => {});
			env = { SEARCH_DB: d1(migratedSearchDb()), searchEnvironment: "preview" };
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
		const searchHit = async () => (await fetch("/indexes/cultpodcasts/docs/search", { search: "*" })).value[0];

		it("returns releaseYearOnly after release, and drops it when a later upsert has a full date", async () => {
			await fetch("/admin/docs", { upserts: [doc("nr-1", { releaseYearOnly: true })] });
			const hit = await searchHit();
			expect(hit).toMatchObject({ release: "1998-01-01T00:00:00Z", releaseYearOnly: true });
			const keys = Object.keys(hit);
			expect(keys[keys.indexOf("release") + 1]).toBe("releaseYearOnly");

			await fetch("/admin/docs", { upserts: [doc("nr-1", { release: "1998-05-04T00:00:00Z", modifiedAt: T0 + 1 })] });
			expect(await searchHit()).not.toHaveProperty("releaseYearOnly");
		});

		it("returns it from the document lookup too", async () => {
			const id = "3f2504e0-4f89-11d3-9a0c-0305e82c3301";
			await fetch("/admin/docs", { upserts: [doc(id, { releaseYearOnly: true })] });
			expect(JSON.stringify(await fetch(`/docs/${id}`))).toContain('"releaseYearOnly":true');
		});
	});
});

describe("search migration 0008: release_year_only (RPP #2024)", () => {
	const sql = readFileSync(resolve(searchMigrationsDir, file), "utf8");

	it("adds one nullable column, documents its rollback, and bumps schema_version to 8", () => {
		expect(sql).toMatch(/ALTER TABLE search_docs ADD COLUMN release_year_only INTEGER;/);
		expect(sql).toMatch(/Rollback:[\s\S]*DROP COLUMN release_year_only/);
		expect(sql).toMatch(/UPDATE\s+search_meta\s+SET\s+value\s*=\s*'8'\s+WHERE\s+key\s*=\s*'schema_version'/i);
		expect(sql).not.toMatch(/CREATE\s+(VIRTUAL\s+)?(TABLE|INDEX)/i);
	});

	it("leaves existing rows NULL and the FTS column list unchanged", () => {
		const db = migratedSearchDbThrough(7);
		db.prepare(
			"INSERT INTO search_docs (id, kind, title, release, duration, bbc, internet_archive, svc, modified_at) VALUES ('old', 'NewsReport', 't', '2026-11-01T10:00:00Z', '00:10:00', '', '', '', 1)"
		).run();
		const ftsColumns = () => (db.prepare("PRAGMA table_info(search_fts)").all() as { name: string }[]).map((c) => c.name);
		const before = ftsColumns();
		applySearchMigration(db, file);
		expect({ ...(db.prepare("SELECT release_year_only AS y FROM search_docs WHERE id = 'old'").get() as any) }).toEqual({ y: null });
		expect(ftsColumns()).toEqual(before);
		db.exec("INSERT INTO search_fts(search_fts, rank) VALUES ('integrity-check', 1)");
	});
});
