import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import searchWorker from "../workers/search/src/index";
import { parseAdminDocsRequest, toDocRow, type SearchDocUpsert } from "../workers/search/src/admin-docs";
import { searchIndexDocSchema } from "../src/openapiSchemas";
import type { SearchEnv } from "../workers/search/src/env";
import { applySearchMigration, d1, migratedSearchDb, migratedSearchDbThrough, searchMigrationsDir } from "./support/searchD1";

/** cultpodcasts/RedditPodcastPoster#1706 (RPP PR #1712): podcast ids on D1 search documents, migration 0007. */

const T0 = Date.UTC(2026, 11, 1);
const file = "0007_podcast_ids.sql";

function doc(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return { id, contentKind: "Episode", title: `Title ${id}`, release: "2026-12-01T10:00:00Z", duration: "00:45:00", modifiedAt: T0, ...overrides };
}

const parse = (d: Record<string, unknown>) => parseAdminDocsRequest(JSON.stringify({ upserts: [d] })).upserts[0] as SearchDocUpsert;

describe("search document podcast ids (RPP #1706)", () => {
	it("accepts podcastSpotifyId and podcastYouTubeId on the OpenAPI document schema", () => {
		const parsed = searchIndexDocSchema.parse(doc("a", { podcastSpotifyId: "4mhwtKjyV3b5JgS2Ck7yqB", podcastYouTubeId: "UCabcdefghijklmnopqrstuv" }));
		expect(parsed.podcastSpotifyId).toBe("4mhwtKjyV3b5JgS2Ck7yqB");
		expect(parsed.podcastYouTubeId).toBe("UCabcdefghijklmnopqrstuv");
	});

	it("accepts null for the new keys, and a payload without them is unchanged", () => {
		expect(searchIndexDocSchema.parse(doc("a", { podcastSpotifyId: null, podcastYouTubeId: null }))).toMatchObject({ podcastSpotifyId: null, podcastYouTubeId: null });
		const old = searchIndexDocSchema.parse(doc("a"));
		expect(old).not.toHaveProperty("podcastSpotifyId");
		expect(old).not.toHaveProperty("podcastYouTubeId");
		const row = toDocRow(parse(doc("a")));
		expect(row.podcast_spotify_id).toBeNull();
		expect(row.podcast_youtube_id).toBeNull();
	});

	it("rejects a non-string value for either key", () => {
		expect(searchIndexDocSchema.safeParse(doc("a", { podcastSpotifyId: 5 })).success).toBe(false);
		expect(searchIndexDocSchema.safeParse(doc("a", { podcastYouTubeId: ["x"] })).success).toBe(false);
		expect(() => parse(doc("a", { podcastSpotifyId: 5 }))).toThrow(/podcastSpotifyId/);
		expect(() => parse(doc("a", { podcastYouTubeId: {} }))).toThrow(/podcastYouTubeId/);
	});

	it("maps the keys to the podcast_spotify_id and podcast_youtube_id columns", () => {
		const row = toDocRow(parse(doc("a", { podcastSpotifyId: "sp1", podcastYouTubeId: "UCyt1" })));
		expect(row.podcast_spotify_id).toBe("sp1");
		expect(row.podcast_youtube_id).toBe("UCyt1");
	});

	describe("through POST /admin/docs on the migrated schema", () => {
		let env: SearchEnv;
		let db: ReturnType<typeof migratedSearchDb>;
		beforeEach(() => {
			vi.spyOn(console, "log").mockImplementation(() => {});
			db = migratedSearchDb();
			env = { SEARCH_DB: d1(db), searchEnvironment: "preview" };
		});
		afterEach(() => vi.restoreAllMocks());

		const post = async (d: Record<string, unknown>) =>
			searchWorker.fetch(new Request("https://search.internal/admin/docs", { method: "POST", body: JSON.stringify({ upserts: [d] }) }), env);
		const stored = (id: string) => db.prepare("SELECT podcast_spotify_id AS s, podcast_youtube_id AS y FROM search_docs WHERE id = ?").get(id) as any;

		it("stores the ids, and a later upsert with newer modifiedAt replaces and clears them", async () => {
			expect((await post(doc("ep-1", { podcastSpotifyId: "sp1", podcastYouTubeId: "UCyt1" }))).status).toBe(200);
			expect({ ...stored("ep-1") }).toEqual({ s: "sp1", y: "UCyt1" });
			expect((await post(doc("ep-1", { modifiedAt: T0 + 1, podcastSpotifyId: "sp2" }))).status).toBe(200);
			expect({ ...stored("ep-1") }).toEqual({ s: "sp2", y: null });
		});

		it("still stores a document sent without the new keys", async () => {
			expect((await post(doc("ep-2"))).status).toBe(200);
			expect({ ...stored("ep-2") }).toEqual({ s: null, y: null });
		});
	});
});

describe("search migration 0007: podcast_spotify_id and podcast_youtube_id (RPP #1706)", () => {
	const sql = readFileSync(resolve(searchMigrationsDir, file), "utf8");

	it("adds two nullable text columns, documents its rollback, and bumps schema_version to 7", () => {
		expect(sql).toMatch(/ALTER TABLE search_docs ADD COLUMN podcast_spotify_id TEXT;/);
		expect(sql).toMatch(/ALTER TABLE search_docs ADD COLUMN podcast_youtube_id TEXT;/);
		expect(sql).toMatch(/Rollback:[\s\S]*DROP COLUMN podcast_youtube_id[\s\S]*DROP COLUMN[\s-]*podcast_spotify_id/);
		expect(sql).toMatch(/UPDATE\s+search_meta\s+SET\s+value\s*=\s*'7'\s+WHERE\s+key\s*=\s*'schema_version'/i);
		expect(sql).not.toMatch(/CREATE\s+(VIRTUAL\s+)?(TABLE|INDEX)/i);
	});

	it("leaves existing rows NULL and the FTS column list unchanged", () => {
		const db = migratedSearchDbThrough(6);
		db.prepare(
			"INSERT INTO search_docs (id, kind, title, release, duration, bbc, internet_archive, svc, modified_at) VALUES ('old', 'Episode', 't', '2026-11-01T10:00:00Z', '00:10:00', '', '', '', 1)"
		).run();
		const ftsBefore = (db.prepare("PRAGMA table_info(search_fts)").all() as { name: string }[]).map((c) => c.name);
		applySearchMigration(db, file);
		const r = db.prepare("SELECT podcast_spotify_id AS s, podcast_youtube_id AS y FROM search_docs WHERE id = 'old'").get() as any;
		expect({ ...r }).toEqual({ s: null, y: null });
		expect((db.prepare("PRAGMA table_info(search_fts)").all() as { name: string }[]).map((c) => c.name)).toEqual(ftsBefore);
		db.exec("INSERT INTO search_fts(search_fts, rank) VALUES ('integrity-check', 1)");
	});
});
