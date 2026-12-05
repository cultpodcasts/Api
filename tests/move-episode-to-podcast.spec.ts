import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("workers-og", () => ({
	ImageResponse: class ImageResponse {}
}));

import { moveEpisodeToPodcast } from "../src/moveEpisodeToPodcast";
import { MoveEpisodeToPodcastRoute } from "../src/openapiRoutes";
import {
	episodePodcastMoveRequestSchema,
	episodePodcastMoveResponseSchema
} from "../src/openapiSchemas";
import { registerOpenApiRoutes } from "../src/registerOpenApiRoutes";
import { appWithPermissions, authJsonHeaders, testEnv } from "./honoTestApp";

const podcastId = "7d1b9c40-2f6e-4a8b-9c3d-1e2f3a4b5c6d";
const episodeId = "0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d";
const targetPodcastId = "925e2a11-668f-4dfa-a78d-57dd4de0051f";
const podcastPath = `/episode/${podcastId}/${episodeId}/podcast`;
const route = "/episode/:podcastId/:episodeId/podcast";

function appWithAdmin() {
	return appWithPermissions(route, "post", moveEpisodeToPodcast, ["admin"]);
}

describe("move episode to podcast", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("POSTs Azure /episode/{podcastId}/{episodeId}/podcast with targetPodcastId and returns 202", async () => {
		const outcome = {
			targetPodcastId,
			targetPodcastName: "Synthetic Target Show",
			episodeId,
			sitePath: `/podcast/Synthetic%20Target%20Show/${episodeId}`,
			failureIndexing: false
		};
		const fetchMock = vi.fn(async () => new Response(JSON.stringify(outcome), { status: 202 }));
		vi.stubGlobal("fetch", fetchMock);

		const resp = await appWithAdmin().request(
			podcastPath,
			{ method: "POST", headers: authJsonHeaders, body: JSON.stringify({ targetPodcastId }) },
			testEnv()
		);

		expect(resp.status).toBe(202);
		expect(await resp.json()).toEqual(outcome);
		expect(fetchMock).toHaveBeenCalledOnce();
		const [url, init] = fetchMock.mock.calls[0] as [URL | string, RequestInit];
		expect(String(url).endsWith(`/episode/${podcastId}/${episodeId}/podcast`)).toBe(true);
		expect(init.method).toBe("POST");
		expect(JSON.parse(String(init.body))).toEqual({ targetPodcastId });
	});

	it("passes targetPodcastName through to Azure", async () => {
		const outcome = { targetPodcastId, targetPodcastName: "Synthetic Target Show", episodeId };
		const fetchMock = vi.fn(async () => new Response(JSON.stringify(outcome), { status: 202 }));
		vi.stubGlobal("fetch", fetchMock);

		const resp = await appWithAdmin().request(
			podcastPath,
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({ targetPodcastName: "Synthetic Target Show" })
			},
			testEnv()
		);

		expect(resp.status).toBe(202);
		const [, init] = fetchMock.mock.calls[0] as [URL | string, RequestInit];
		expect(JSON.parse(String(init.body))).toEqual({ targetPodcastName: "Synthetic Target Show" });
	});

	it("returns 400 for a malformed body without calling Azure", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		const resp = await appWithAdmin().request(
			podcastPath,
			{ method: "POST", headers: authJsonHeaders, body: "{not json" },
			testEnv()
		);

		expect(resp.status).toBe(400);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("returns 403, not 400, for a malformed body without admin", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions(route, "post", moveEpisodeToPodcast, ["curate"]);

		const resp = await app.request(
			podcastPath,
			{ method: "POST", headers: authJsonHeaders, body: "{not json" },
			testEnv()
		);

		expect(resp.status).toBe(403);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("returns 403 without admin", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions(route, "post", moveEpisodeToPodcast, ["curate"]);

		const resp = await app.request(
			podcastPath,
			{ method: "POST", headers: authJsonHeaders, body: JSON.stringify({ targetPodcastId }) },
			testEnv()
		);

		expect(resp.status).toBe(403);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it.each([
		[400, { error: "Send exactly one of targetPodcastId or targetPodcastName" }],
		[404, { podcastId, episodeId, error: "Podcast not found" }],
		[409, { error: "Several podcasts have this name. Pick the podcast by id" }],
		[500, { targetPodcastId, failureIndexing: true }]
	] as const)("passes Azure %s through", async (status, body) => {
		vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));

		const resp = await appWithAdmin().request(
			podcastPath,
			{ method: "POST", headers: authJsonHeaders, body: JSON.stringify({ targetPodcastId }) },
			testEnv()
		);

		expect(resp.status).toBe(status);
		expect(await resp.json()).toEqual(body);
	});
});

describe("move episode to podcast route registration", () => {
	it("registers openapi.post /episode/:podcastId/:episodeId/podcast with documented schemas", () => {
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
					r.path === "/episode/:podcastId/:episodeId/podcast" &&
					r.route === MoveEpisodeToPodcastRoute
			)
		).toBe(true);

		type JsonContent = { content?: { "application/json"?: { schema?: unknown } } };
		const request = MoveEpisodeToPodcastRoute.openApiSchema.request as
			| { body?: JsonContent }
			| undefined;
		const response202 = MoveEpisodeToPodcastRoute.openApiSchema.responses?.[202] as
			| JsonContent
			| undefined;
		expect(request?.body?.content?.["application/json"]?.schema).toBe(episodePodcastMoveRequestSchema);
		expect(response202?.content?.["application/json"]?.schema).toBe(episodePodcastMoveResponseSchema);
	});
});
