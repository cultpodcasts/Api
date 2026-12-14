import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import searchWorker from "../workers/search/src/index";
import type { SearchEnv } from "../workers/search/src/env";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { YOUTUBE_ALTERNATE_SQL } from "../workers/search/src/lookup";
import { normalizeSeriesName } from "../workers/search/src/series-norm";
import { applySearchMigration, d1, migratedSearchDb, migratedSearchDbThrough, searchMigrationsDir } from "./support/searchD1";

/** cultpodcasts/Api#359: the search Worker's read-only lookups for the MCP tools (migration 0005). */

const T0 = Date.UTC(2026, 10, 1);

function doc(id: string, extra: Record<string, unknown> = {}) {
	return {
		id,
		contentKind: "Episode",
		title: `Title ${id}`,
		seriesName: "Synthetic Show",
		release: "2026-11-01T10:00:00Z",
		duration: "00:10:00",
		modifiedAt: T0,
		...extra
	};
}

async function seed(db: DatabaseSync, docs: Record<string, unknown>[]): Promise<SearchEnv> {
	const env: SearchEnv = { SEARCH_DB: d1(db), searchEnvironment: "preview" };
	const resp = await searchWorker.fetch(
		new Request("https://search.internal/admin/docs", { method: "POST", body: JSON.stringify({ upserts: docs }) }),
		env
	);
	expect(resp.status).toBe(200);
	return env;
}

async function get(env: SearchEnv, path: string, method = "GET") {
	const resp = await searchWorker.fetch(new Request(`https://search.internal${path}`, { method }), env);
	return { status: resp.status, body: (await resp.json()) as any };
}

describe("search Worker GET /lookup/episode/{service}/{id} (cultpodcasts/Api#359)", () => {
	beforeEach(() => {
		vi.spyOn(console, "log").mockImplementation(() => {});
		vi.spyOn(console, "warn").mockImplementation(() => {});
		vi.spyOn(console, "error").mockImplementation(() => {});
	});
	afterEach(() => vi.restoreAllMocks());

	it("finds the episode by Spotify, Apple or YouTube id and returns its id and podcast Apple id", async () => {
		const env = await seed(migratedSearchDb(), [
			doc("ep-spotify", { spotifyId: "sp1", podcastAppleId: "123456" }),
			doc("ep-apple", { appleId: "ap1" }),
			doc("ep-youtube", { youtubeId: "yt1" })
		]);

		expect(await get(env, "/lookup/episode/spotify/sp1")).toEqual({
			status: 200,
			body: { id: "ep-spotify", kind: "Episode", podcastAppleId: "123456" }
		});
		expect(await get(env, "/lookup/episode/apple/ap1")).toEqual({
			status: 200,
			body: { id: "ep-apple", kind: "Episode", podcastAppleId: null }
		});
		expect((await get(env, "/lookup/episode/youtube/yt1")).body.id).toBe("ep-youtube");
	});

	it("finds the episode by an additional YouTube upload in youtube_alternates (#365)", async () => {
		const env = await seed(migratedSearchDb(), [
			doc("ep-alt", { youtubeId: "primary1", youTubeAlternates: ["altOne_1|2024-03-01|Channel A", "altTwo_2|2024-03-02|Channel B"] }),
			doc("ep-other", { youtubeId: "primary2" })
		]);
		expect((await get(env, "/lookup/episode/youtube/altTwo_2")).body).toEqual({ id: "ep-alt", kind: "Episode", podcastAppleId: null });
		expect((await get(env, "/lookup/episode/youtube/altOne_1")).body.id).toBe("ep-alt");
		expect((await get(env, "/lookup/episode/youtube/primary1")).body.id).toBe("ep-alt");
	});

	it("matches one alternate id exactly: no substring, no release or channel text, no case folding (#365)", async () => {
		const env = await seed(migratedSearchDb(), [
			doc("ep-alt", { youTubeAlternates: ["altOne_1|2024-03-01|Channel A|B"] })
		]);
		for (const probe of ["altOne", "ltOne_1", "alt", "2024-03-01", "Channel A", "altone_1", "altOne_1|2024-03-01", "%", "_"]) {
			expect((await get(env, `/lookup/episode/youtube/${encodeURIComponent(probe)}`)).status, probe).toBe(404);
		}
		expect((await get(env, "/lookup/episode/youtube/altOne_1")).status).toBe(200);
	});

	it("matches an alternate stored as a bare id with no release or channel (#365)", async () => {
		const env = await seed(migratedSearchDb(), [doc("ep-alt", { youTubeAlternates: ["bareId_1"] })]);
		expect((await get(env, "/lookup/episode/youtube/bareId_1")).body.id).toBe("ep-alt");
	});

	it("answers 409 when two documents hold the id as an alternate, and 404 for an alternate on the other services (#365)", async () => {
		const env = await seed(migratedSearchDb(), [
			doc("ep-a", { youTubeAlternates: ["shared_1|2024-03-01|C"] }),
			doc("ep-b", { youTubeAlternates: ["shared_1|2024-03-02|C"] })
		]);
		const resp = await get(env, "/lookup/episode/youtube/shared_1");
		expect(resp.status).toBe(409);
		expect(resp.body.ids).toEqual(["ep-a", "ep-b"]);
		expect((await get(env, "/lookup/episode/spotify/shared_1")).status).toBe(404);
	});

	it("a primary YouTube id is answered without probing alternates (fast path kept) (#365)", async () => {
		const seeded = await seed(migratedSearchDb(), [doc("ep-1", { youtubeId: "yt1" }), doc("ep-2", { youTubeAlternates: ["yt1|2024-03-01|C"] })]);
		const prepared: string[] = [];
		const inner = seeded.SEARCH_DB;
		const env = { ...seeded, SEARCH_DB: new Proxy(inner, { get: (t, p, r) => {
			const v = Reflect.get(t, p, r);
			return p === "withSession" ? (...a: unknown[]) => { const sess = (v as Function).apply(t, a); return new Proxy(sess, { get: (st, sp, sr) => { const sv = Reflect.get(st, sp, sr); return sp === "prepare" ? (q: string) => (prepared.push(q), (sv as Function).call(st, q)) : sv; } }); } : v;
		} }) } as SearchEnv;
		expect((await get(env, "/lookup/episode/youtube/yt1")).body.id).toBe("ep-1");
		expect(prepared.some((q) => q.includes("youtube_alternates"))).toBe(false);
	});

	it("reads only documents that have alternates: the query plan uses the partial index, not a table scan (#365)", () => {
		const db = migratedSearchDb();
		const plan = (db.prepare(`EXPLAIN QUERY PLAN ${YOUTUBE_ALTERNATE_SQL}`).all("x") as { detail: string }[]).map((r) => r.detail).join("\n");
		expect(plan).toContain("idx_search_docs_youtube_alternates");
		expect(plan).not.toMatch(/SCAN search_docs(?! USING)/);
		const fast = (db.prepare("EXPLAIN QUERY PLAN SELECT id FROM search_docs WHERE youtube_id = ?1").all("x") as { detail: string }[]).map((r) => r.detail).join("\n");
		expect(fast).toContain("idx_search_docs_youtube_id");
	});

	it("answers 404 when no document has the id", async () => {
		const env = await seed(migratedSearchDb(), [doc("ep-1", { spotifyId: "sp1" })]);
		const resp = await get(env, "/lookup/episode/spotify/nope");
		expect(resp.status).toBe(404);
		expect(resp.body.error.code).toBe("NotFound");
	});

	it("answers 409 with the ids when more than one document has the id", async () => {
		const env = await seed(migratedSearchDb(), [doc("ep-a", { youtubeId: "dup" }), doc("ep-b", { youtubeId: "dup" })]);
		const resp = await get(env, "/lookup/episode/youtube/dup");
		expect(resp.status).toBe(409);
		expect(resp.body.error.code).toBe("Ambiguous");
		expect(resp.body.ids).toEqual(["ep-a", "ep-b"]);
	});

	it("refuses an unknown service and an over-long id with 400", async () => {
		const env = await seed(migratedSearchDb(), [doc("placeholder", { spotifyId: "other" })]);
		expect((await get(env, "/lookup/episode/bbc/x")).status).toBe(400);
		const longId = "x".repeat(513);
		expect((await get(env, `/lookup/episode/spotify/${longId}`)).status).toBe(400);
	});

	it.each(["constructor", "toString", "__proto__", "hasOwnProperty"])(
		"answers 400 for the inherited key %s and never touches D1",
		async (service) => {
			const seeded = await seed(migratedSearchDb(), [doc("placeholder", { spotifyId: "other" })]);
			const touched: string[] = [];
			const env = { ...seeded, SEARCH_DB: new Proxy(seeded.SEARCH_DB, { get: (t, p, r) => (touched.push(String(p)), Reflect.get(t, p, r)) }) } as SearchEnv;
			const resp = await get(env, `/lookup/episode/${service}/x`);
			expect(resp.status).toBe(400);
			expect(resp.body.error.code).toBe("BadRequest");
			expect(touched).toEqual([]);
		}
	);

	it("rejects non-GET methods with 405", async () => {
		const env = await seed(migratedSearchDb(), [doc("placeholder", { spotifyId: "other" })]);
		expect((await get(env, "/lookup/episode/spotify/sp1", "POST")).status).toBe(405);
	});
});

describe("search Worker GET /docs/{id} (cultpodcasts/Api#359)", () => {
	beforeEach(() => {
		vi.spyOn(console, "log").mockImplementation(() => {});
		vi.spyOn(console, "warn").mockImplementation(() => {});
		vi.spyOn(console, "error").mockImplementation(() => {});
	});
	afterEach(() => vi.restoreAllMocks());

	it("returns the Azure-shaped document with its subjects", async () => {
		const env = await seed(migratedSearchDb(), [
			doc("film-1", { contentKind: "Film", title: "Synthetic Film", seriesName: null, subjects: ["drama", "action"] })
		]);
		const resp = await get(env, "/docs/film-1");
		expect(resp.status).toBe(200);
		expect(resp.body).toMatchObject({ id: "film-1", contentKind: "Film", title: "Synthetic Film" });
		expect(resp.body.subjects).toEqual(["action", "drama"]);
	});

	it("answers 404 for an unknown id", async () => {
		const env = await seed(migratedSearchDb(), [doc("placeholder", { spotifyId: "other" })]);
		expect((await get(env, "/docs/missing")).status).toBe(404);
	});

	it("matches the optional series name case-insensitively, and 404s on a different series", async () => {
		const env = await seed(migratedSearchDb(), [doc("ep-1", { seriesName: "Synthetic Show" })]);
		expect((await get(env, "/docs/ep-1?series=synthetic%20show")).status).toBe(200);
		expect((await get(env, "/docs/ep-1?series=Other")).status).toBe(404);
	});

	it.each([
		["Café Crime", "cafe crime"],
		["Cafe Crime", "CAFÉ CRIME"],
		["Ünal Özdemir Show", "unal ozdemir show"],
		["İstanbul Stories", "istanbul stories"],
		["İstanbul Stories", "Istanbul Stories"],
		["Crème Brûlée", "creme brulee"],
		["Ｆｕｌｌｗｉｄｔｈ", "fullwidth"]
	])("matches series %j with %j ignoring case and accents (#365)", async (stored, asked) => {
		const env = await seed(migratedSearchDb(), [doc("ep-1", { seriesName: stored })]);
		expect((await get(env, `/docs/ep-1?series=${encodeURIComponent(asked)}`)).status).toBe(200);
	});

	it.each([
		["Straße Show", "strasse show"],
		["ISTANBUL", "ıstanbul"],
		["Cafe Crime", "Cafe Crime Extra"],
		["Cafe Crime", "Caf Crime"]
	])("does not match series %j with %j: documented limits of the fold (#365)", async (stored, asked) => {
		const env = await seed(migratedSearchDb(), [doc("ep-1", { seriesName: stored })]);
		expect((await get(env, `/docs/ep-1?series=${encodeURIComponent(asked)}`)).status).toBe(404);
	});

	it("matches ß and ø by their exact letter, either case (#365)", async () => {
		const env = await seed(migratedSearchDb(), [doc("ep-1", { seriesName: "Straße & Søren" })]);
		expect((await get(env, "/docs/ep-1?series=STRAßE%20%26%20SøREN")).status).toBe(200);
	});

	it("a row with a NULL series_name_norm (written before 0006, non-ASCII) still matches the old ASCII comparison (#365)", async () => {
		const db = migratedSearchDb();
		const env = await seed(db, [doc("ep-1", { seriesName: "Café Crime" })]);
		db.exec("UPDATE search_docs SET series_name_norm = NULL WHERE id = 'ep-1'");
		expect((await get(env, "/docs/ep-1?series=caf%C3%A9%20crime")).status).toBe(200);
		expect((await get(env, "/docs/ep-1?series=cafe%20crime")).status).toBe(404);
	});

	it("refuses an empty series and an over-long id with 400, and non-GET with 405", async () => {
		const env = await seed(migratedSearchDb(), [doc("ep-1")]);
		expect((await get(env, "/docs/ep-1?series=%20")).status).toBe(400);
		expect((await get(env, `/docs/${"x".repeat(513)}`)).status).toBe(400);
		expect((await get(env, "/docs/ep-1", "DELETE")).status).toBe(405);
	});
});

describe("normalizeSeriesName (#365)", () => {
	it.each([
		["Café", "cafe"],
		["ÉCOLE", "ecole"],
		["İstanbul", "istanbul"],
		["ıstanbul", "ıstanbul"],
		["Straße", "straße"],
		["Søren Łukasz", "søren łukasz"],
		["  Padded  ", "padded"],
		["Ⅷ Show", "viii show"],
		["Plain", "plain"]
	])("folds %j to %j", (input, expected) => {
		expect(normalizeSeriesName(input)).toBe(expected);
	});

	it("is idempotent", () => {
		for (const s of ["Café", "İstanbul", "Straße", "Ⅷ"]) expect(normalizeSeriesName(normalizeSeriesName(s))).toBe(normalizeSeriesName(s));
	});
});

describe("search migration 0006: series_name_norm and the alternates index (#365)", () => {
	const file = "0006_series_norm_youtube_alternate_index.sql";
	const sql = readFileSync(resolve(searchMigrationsDir, file), "utf8");

	it("is re-runnable except the ALTER, documents its rollback, and bumps schema_version to 6", () => {
		expect(sql).toMatch(/CREATE INDEX IF NOT EXISTS idx_search_docs_youtube_alternates ON search_docs \(id\) WHERE youtube_alternates IS NOT NULL;/);
		expect(sql).toMatch(/ALTER TABLE search_docs ADD COLUMN series_name_norm TEXT;/);
		expect(sql).toMatch(/Rollback:[\s\S]*DROP INDEX idx_search_docs_youtube_alternates[\s\S]*DROP COLUMN\s+-*\s*series_name_norm/);
		expect(sql).toMatch(/UPDATE\s+search_meta\s+SET\s+value\s*=\s*'6'\s+WHERE\s+key\s*=\s*'schema_version'/i);
		const rerun = migratedSearchDb();
		rerun.exec(sql.replace(/^ALTER TABLE search_docs ADD COLUMN[^;]*;/m, ""));
	});

	it("backfills printable-ASCII series names, leaves other names NULL, and does not touch the FTS index", () => {
		const db = migratedSearchDbThrough(5);
		const insert = db.prepare("INSERT INTO search_docs (id, kind, title, series_name, release, duration, bbc, internet_archive, svc, modified_at) VALUES (?, 'Episode', 't', ?, '2026-11-01T10:00:00Z', '00:10:00', '', '', '', 1)");
		insert.run("ascii", "  Synthetic SHOW ");
		insert.run("accent", "Café Crime");
		insert.run("none", null);
		applySearchMigration(db, file);
		const norm = (id: string) => (db.prepare("SELECT series_name_norm AS n FROM search_docs WHERE id = ?").get(id) as { n: string | null }).n;
		expect(norm("ascii")).toBe("synthetic show");
		expect(norm("accent")).toBeNull();
		expect(norm("none")).toBeNull();
		expect(norm("ascii")).toBe(normalizeSeriesName("  Synthetic SHOW "));
		db.exec("INSERT INTO search_fts(search_fts, rank) VALUES ('integrity-check', 1)");
	});
});
