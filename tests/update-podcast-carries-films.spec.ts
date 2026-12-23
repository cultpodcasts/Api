import { afterEach, describe, expect, it, vi } from "vitest";
import { podcastChangeRequestSchema, podcastDtoSchema } from "../src/openapiSchemas";
import { updatePodcast } from "../src/updatePodcast";
import { appWithPermissions, authJsonHeaders, testEnv } from "./honoTestApp";

const podcastId = "550e8400-e29b-41d4-a716-446655440000";

describe("podcast carriesFilms (RPP #1872)", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("accepts carriesFilms true/false and leaves it undefined when omitted on the PATCH schema", () => {
		expect(podcastChangeRequestSchema.parse({ carriesFilms: true })).toEqual({ carriesFilms: true });
		expect(podcastChangeRequestSchema.parse({ carriesFilms: false })).toEqual({ carriesFilms: false });
		expect(podcastChangeRequestSchema.parse({ name: "x" })).toEqual({ name: "x" });
		expect(() => podcastChangeRequestSchema.parse({ carriesFilms: "yes" })).toThrow();
	});

	it("reports carriesFilms on the podcast read schema and tolerates its absence", () => {
		expect(podcastDtoSchema.parse({ carriesFilms: true })).toEqual({ carriesFilms: true });
		expect(podcastDtoSchema.parse({ name: "x" })).toEqual({ name: "x" });
	});

	it("forwards a PATCH body with carriesFilms unchanged and an unknown field exactly as before", async () => {
		const fetchMock = vi.fn(async () => new Response(null, { status: 202 }));
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/podcast/:id", "patch", updatePodcast, ["curate"]);
		const sent = { carriesFilms: true, someUnknownField: 1 };

		const resp = await app.request(
			`/podcast/${podcastId}`,
			{ method: "PATCH", headers: authJsonHeaders, body: JSON.stringify(sent) },
			testEnv()
		);

		expect(resp.status).toBe(202);
		expect(fetchMock).toHaveBeenCalledOnce();
		const [url, init] = fetchMock.mock.calls[0] as unknown as [URL | string, RequestInit];
		expect(String(url).endsWith(`/${encodeURIComponent(podcastId)}`)).toBe(true);
		expect(init.method).toBe("PATCH");
		expect(JSON.parse(String(init.body))).toEqual(sent);
	});
});
