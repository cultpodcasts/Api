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

	it("forwards 409 when several podcasts share the target name", async () => {
		const outcome = { error: "Several podcasts have this name. Pick the podcast by id" };
		vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(outcome), { status: 409 })));

		const resp = await appWithAdmin().request(
			podcastPath,
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({ targetPodcastName: "Ambiguous Name" })
			},
			testEnv()
		);

		expect(resp.status).toBe(409);
		expect(await resp.json()).toEqual(outcome);
	});

	it("forwards 500 with failureIndexing when search upload failed", async () => {
		const outcome = { targetPodcastId, failureIndexing: true };
		vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(outcome), { status: 500 })));

		const resp = await appWithAdmin().request(
			podcastPath,
			{ method: "POST", headers: authJsonHeaders, body: JSON.stringify({ targetPodcastId }) },
			testEnv()
		);

		expect(resp.status).toBe(500);
		expect(await resp.json()).toEqual(outcome);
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

	it("registers the OpenAPI route for POST /episode/:podcastId/:episodeId/podcast", () => {
		const registered = registerOpenApiRoutes({
			get: () => undefined,
			post: () => undefined,
			patch: () => undefined,
			delete: () => undefined,
			put: () => undefined
		} as never);
		expect(registered.some((r) => r.route === MoveEpisodeToPodcastRoute)).toBe(true);
		const request = MoveEpisodeToPodcastRoute.openApiSchema.request as
			{ body?: { content?: { "application/json"?: { schema?: unknown } } } };
		expect(request.body?.content?.["application/json"]?.schema).toBe(episodePodcastMoveRequestSchema);
		const response202 = MoveEpisodeToPodcastRoute.openApiSchema.responses?.[202] as
			{ content?: { "application/json"?: { schema?: unknown } } };
		expect(response202.content?.["application/json"]?.schema).toBe(episodePodcastMoveResponseSchema);
		expect(episodePodcastMoveRequestSchema.safeParse({ targetPodcastId }).success).toBe(true);
		expect(episodePodcastMoveRequestSchema.safeParse({ targetPodcastName: "x" }).success).toBe(true);
		expect(
			episodePodcastMoveResponseSchema.safeParse({
				targetPodcastId,
				sitePath: "/podcast/x/y",
				failureIndexing: false
			}).success
		).toBe(true);
	});
});
