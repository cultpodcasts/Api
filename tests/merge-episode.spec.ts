import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("workers-og", () => ({
	ImageResponse: class ImageResponse {}
}));

import { mergeEpisode } from "../src/mergeEpisode";
import { MergeEpisodeRoute } from "../src/openapiRoutes";
import { episodeMergeRequestSchema, episodeMergeResponseSchema } from "../src/openapiSchemas";
import { registerOpenApiRoutes } from "../src/registerOpenApiRoutes";
import { appWithPermissions, authJsonHeaders, testEnv } from "./honoTestApp";

const podcastId = "7d1b9c40-2f6e-4a8b-9c3d-1e2f3a4b5c6d";
const episodeId = "0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d";
const sourceId = "925e2a11-668f-4dfa-a78d-57dd4de0051f";
const mergePath = `/episode/${podcastId}/${episodeId}/merge`;
const route = "/episode/:podcastId/:episodeId/merge";

function appWithCurate() {
	return appWithPermissions(route, "post", mergeEpisode, ["curate"]);
}

describe("merge episode", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("POSTs Azure /episode/{podcastId}/{episodeId}/merge with sourceEpisodeIds and returns 202", async () => {
		const outcome = {
			targetEpisodeId: episodeId,
			mergedSourceEpisodeIds: [sourceId],
			failureIndexing: false
		};
		const fetchMock = vi.fn(async () => new Response(JSON.stringify(outcome), { status: 202 }));
		vi.stubGlobal("fetch", fetchMock);

		const resp = await appWithCurate().request(
			mergePath,
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({ sourceEpisodeIds: [sourceId] })
			},
			testEnv()
		);

		expect(resp.status).toBe(202);
		expect(await resp.json()).toEqual(outcome);
		expect(fetchMock).toHaveBeenCalledOnce();
		const [url, init] = fetchMock.mock.calls[0] as [URL | string, RequestInit];
		expect(String(url).endsWith(`/episode/${podcastId}/${episodeId}/merge`)).toBe(true);
		expect(init.method).toBe("POST");
		expect(JSON.parse(String(init.body))).toEqual({ sourceEpisodeIds: [sourceId] });
	});

	it("forwards Azure 409 service-link conflict", async () => {
		const outcome = {
			targetEpisodeId: episodeId,
			error: "Target already has a different spotify link."
		};
		vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(outcome), { status: 409 })));

		const resp = await appWithCurate().request(
			mergePath,
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({ sourceEpisodeIds: [sourceId] })
			},
			testEnv()
		);

		expect(resp.status).toBe(409);
		expect(await resp.json()).toEqual(outcome);
	});

	it("forwards Azure 500 failureIndexing without mergedSourceEpisodeIds", async () => {
		const outcome = {
			targetEpisodeId: episodeId,
			failureIndexing: true,
			error: "Search upsert failed"
		};
		vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(outcome), { status: 500 })));

		const resp = await appWithCurate().request(
			mergePath,
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({ sourceEpisodeIds: [sourceId] })
			},
			testEnv()
		);

		expect(resp.status).toBe(500);
		expect(await resp.json()).toEqual(outcome);
	});

	it("returns 400 for a malformed body without calling Azure", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		const resp = await appWithCurate().request(
			mergePath,
			{ method: "POST", headers: authJsonHeaders, body: "{not json" },
			testEnv()
		);

		expect(resp.status).toBe(400);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("returns 403 without curate", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions(route, "post", mergeEpisode, ["submit"]);

		const resp = await app.request(
			mergePath,
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({ sourceEpisodeIds: [sourceId] })
			},
			testEnv()
		);

		expect(resp.status).toBe(403);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it.each([
		[400, { error: "sourceEpisodeIds is required" }],
		[404, { podcastId, episodeId }]
	] as const)("passes Azure %s through", async (status, body) => {
		vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));

		const resp = await appWithCurate().request(
			mergePath,
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({ sourceEpisodeIds: [sourceId] })
			},
			testEnv()
		);

		expect(resp.status).toBe(status);
		expect(await resp.json()).toEqual(body);
	});
});

describe("merge episode route registration", () => {
	it("registers openapi.post /episode/:podcastId/:episodeId/merge with documented schemas", () => {
		const registered = registerOpenApiRoutes({
			get: () => undefined,
			post: () => undefined,
			put: () => undefined,
			patch: () => undefined,
			delete: () => undefined
		});
		expect(
			registered.some(
				(r) =>
					r.method === "post" &&
					r.path === "/episode/:podcastId/:episodeId/merge" &&
					r.route === MergeEpisodeRoute
			)
		).toBe(true);

		type JsonContent = { content?: { "application/json"?: { schema?: unknown } } };
		const request = MergeEpisodeRoute.openApiSchema.request as { body?: JsonContent } | undefined;
		const response202 = MergeEpisodeRoute.openApiSchema.responses?.[202] as JsonContent | undefined;
		expect(request?.body?.content?.["application/json"]?.schema).toBe(episodeMergeRequestSchema);
		expect(response202?.content?.["application/json"]?.schema).toBe(episodeMergeResponseSchema);
	});
});
