import { afterEach, describe, expect, it, vi } from "vitest";
import { getEpisodeFilmCandidates } from "../src/getEpisodeFilmCandidates";
import { filmCandidatesResponseSchema } from "../src/openapiSchemas";
import { appWithAuthPayload, appWithPermissions, authJsonHeaders, testEnv } from "./honoTestApp";

const podcast = "3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b";
const episode = "550e8400-e29b-41d4-a716-446655440000";
const route = "/episode/:podcastId/:episodeId/film-candidates";
const url = `/episode/${podcast}/${episode}/film-candidates?q=tt0137523&limit=3`;

const found = {
	query: "tt0137523",
	total: 2,
	films: [
		{
			id: "925e2a11-668f-4dfa-a78d-57dd4de0051f", name: "Manic", year: 2024, description: "d", subjects: ["S"],
			duration: "01:30:00", image: "https://img.example/a.jpg", match: "id"
		},
		{ id: "7d1b9c40-2f6e-4a8b-9c3d-1e2f3a4b5c6d", name: "Other", description: "", subjects: [], match: "weak" }
	]
};

function stubAzure(status: number, body: unknown) {
	const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
	vi.stubGlobal("fetch", fetchMock);
	return fetchMock;
}

function get(permissions: string[]) {
	const app = appWithPermissions(route, "get", getEpisodeFilmCandidates, permissions);
	return app.request(url, { headers: authJsonHeaders }, testEnv());
}

describe("episode film candidates (RPP #2058, curators)", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("requires curate: others get 403, missing auth 401, and Azure is not called", async () => {
		const fetchMock = stubAzure(200, found);
		const unauth = appWithAuthPayload(route, "get", getEpisodeFilmCandidates, null);
		expect((await unauth.request(url, {}, testEnv())).status).toBe(401);
		for (const permissions of [["submit"], ["curate:supervised"]]) {
			expect((await get(permissions)).status).toBe(403);
		}
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("proxies the GET with q and limit and returns the films unchanged, with no-store", async () => {
		const fetchMock = stubAzure(200, found);

		const resp = await get(["curate"]);

		expect(resp.status).toBe(200);
		expect(resp.headers.get("Cache-Control")).toBe("no-store");
		expect(await resp.json()).toEqual(found);
		const [called, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
		expect(String(called)).toBe(
			`https://functions.example/api/episode/${podcast}/${episode}/film-candidates?q=tt0137523&limit=3`);
		expect(init.method).toBe("GET");
		expect(init.body).toBeUndefined();
	});

	it("forwards Azure's 404 with its message", async () => {
		stubAzure(404, { error: "why" });

		const resp = await get(["curate"]);

		expect(resp.status).toBe(404);
		expect(await resp.json()).toEqual({ error: "why" });
	});

	it("answers 500 to an Azure failure without its body", async () => {
		stubAzure(500, { error: "stack" });

		const resp = await get(["curate"]);

		expect(resp.status).toBe(500);
		expect(JSON.stringify(await resp.json())).not.toContain("stack");
	});

	it("is registered on the worker", async () => {
		const registrations = (await import("node:fs")).readFileSync("src/registerOpenApiRoutes.ts", "utf8");
		expect(registrations).toContain('add("get", "/episode/:podcastId/:episodeId/film-candidates", GetEpisodeFilmCandidatesRoute)');
	});

	it("documents the RPP response shape, with year, duration and image optional", () => {
		expect(filmCandidatesResponseSchema.parse(found)).toEqual(found);
		expect(filmCandidatesResponseSchema.safeParse({ ...found, films: [{ ...found.films[0], match: "good" }] }).success).toBe(false);
	});
});
