import { afterEach, describe, expect, it, vi } from "vitest";
import { podcastChangeRequestSchema, podcastDtoSchema } from "../src/openapiSchemas";
import { updatePodcast } from "../src/updatePodcast";
import { appWithPermissions, authJsonHeaders, testEnv } from "./honoTestApp";

const podcastId = "550e8400-e29b-41d4-a716-446655440000";
const filmId = "6c2e3d4f-5a6b-4c7d-9e8f-0a1b2c3d4e5f";

describe("podcast declinedFilmIds (RPP #1938, website#867)", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("takes a list of film ids on PATCH, including an empty one, and leaves it undefined when omitted", () => {
		expect(podcastChangeRequestSchema.parse({ declinedFilmIds: [filmId] })).toEqual({ declinedFilmIds: [filmId] });
		expect(podcastChangeRequestSchema.parse({ declinedFilmIds: [] })).toEqual({ declinedFilmIds: [] });
		expect(podcastChangeRequestSchema.parse({ name: "x" })).toEqual({ name: "x" });
		expect(() => podcastChangeRequestSchema.parse({ declinedFilmIds: ["not-an-id"] })).toThrow();
	});

	it("reports declinedFilmIds on the podcast read schema and tolerates its absence", () => {
		expect(podcastDtoSchema.parse({ declinedFilmIds: [filmId] })).toEqual({ declinedFilmIds: [filmId] });
		expect(podcastDtoSchema.parse({ name: "x" })).toEqual({ name: "x" });
	});

	it.each([[[filmId]], [[]]])("forwards a PATCH with declinedFilmIds %o to Azure unchanged", async (declinedFilmIds) => {
		const fetchMock = vi.fn(async () => new Response(null, { status: 202 }));
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/podcast/:id", "patch", updatePodcast, ["curate"]);

		const resp = await app.request(
			`/podcast/${podcastId}`,
			{ method: "PATCH", headers: authJsonHeaders, body: JSON.stringify({ declinedFilmIds }) },
			testEnv()
		);

		expect(resp.status).toBe(202);
		const [, init] = fetchMock.mock.calls[0] as unknown as [URL | string, RequestInit];
		expect(JSON.parse(String(init.body))).toEqual({ declinedFilmIds });
	});
});
