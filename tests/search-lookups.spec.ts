import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import searchWorker from "../workers/search/src/index";
import type { SearchEnv } from "../workers/search/src/env";
import { d1, migratedSearchDb } from "./support/searchD1";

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

	it("refuses an empty series and an over-long id with 400, and non-GET with 405", async () => {
		const env = await seed(migratedSearchDb(), [doc("ep-1")]);
		expect((await get(env, "/docs/ep-1?series=%20")).status).toBe(400);
		expect((await get(env, `/docs/${"x".repeat(513)}`)).status).toBe(400);
		expect((await get(env, "/docs/ep-1", "DELETE")).status).toBe(405);
	});
});
