import { afterEach, describe, expect, it, vi } from "vitest";
import { getDiscoveryFilmCandidates } from "../src/getDiscoveryFilmCandidates";
import { discoveryFilmCandidatesResponseSchema } from "../src/openapiSchemas";
import { appWithAuthPayload, appWithPermissions, authJsonHeaders, testEnv } from "./honoTestApp";

const result = "550e8400-e29b-41d4-a716-446655440000";
const route = "/discovery-curation/:resultId/film-candidates";
const url = `/discovery-curation/${result}/film-candidates?q=tt0137523&limit=3`;

const found = {
	query: "tt0137523",
	total: 1,
	films: [{ id: "925e2a11-668f-4dfa-a78d-57dd4de0051f", name: "Manic", description: "d", subjects: [], match: "id" }],
	carriesFilms: true
};

function stubAzure(status: number, body: unknown) {
	const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
	vi.stubGlobal("fetch", fetchMock);
	return fetchMock;
}

function get(permissions: string[]) {
	const app = appWithPermissions(route, "get", getDiscoveryFilmCandidates, permissions);
	return app.request(url, { headers: authJsonHeaders }, testEnv());
}

describe("discovery result film candidates (RPP #2058, curators)", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("requires curate: others get 403, missing auth 401, and Azure is not called", async () => {
		const fetchMock = stubAzure(200, found);
		const unauth = appWithAuthPayload(route, "get", getDiscoveryFilmCandidates, null);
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
		expect(String(called)).toMatch(new RegExp(`/DiscoveryCuration/${result}/film-candidates\\?q=tt0137523&limit=3$`, "i"));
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
		expect(registrations).toContain('add("get", "/discovery-curation/:resultId/film-candidates", GetDiscoveryFilmCandidatesRoute)');
	});

	it("documents carriesFilms on the response", () => {
		expect(discoveryFilmCandidatesResponseSchema.parse(found)).toEqual(found);
		const { carriesFilms, ...without } = found;
		expect(discoveryFilmCandidatesResponseSchema.safeParse(without).success).toBe(false);
	});
});
