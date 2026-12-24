import { afterEach, describe, expect, it, vi } from "vitest";
import { getPodcastMergePreview } from "../src/getPodcastMergePreview";
import { podcastMergePreviewResponseSchema } from "../src/openapiSchemas";
import { appWithAuthPayload, appWithPermissions, authJsonHeaders, testEnv } from "./honoTestApp";

const target = "3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b";
const source = "550e8400-e29b-41d4-a716-446655440000";
const route = "/podcast/:targetId/merge-preview";
const url = `/podcast/${target}/merge-preview?sourceId=${source}`;

const preview = {
	targetPodcastId: target,
	targetPodcastName: "Target",
	sourcePodcastId: source,
	sourcePodcastName: "Source",
	episodes: [
		{ episodeId: "7d1b9c40-2f6e-4a8b-9c3d-1e2f3a4b5c6d", title: "A", release: "2026-12-23T10:00:00Z", action: "Move", hasPostState: false },
		{
			episodeId: "8d1b9c40-2f6e-4a8b-9c3d-1e2f3a4b5c6d", title: "B", release: "2026-12-22T10:00:00Z", action: "Conflict",
			reason: "DifferentSpotifyId", targetEpisodeId: "9d1b9c40-2f6e-4a8b-9c3d-1e2f3a4b5c6d", targetTitle: "B2", hasPostState: true
		}
	],
	differences: [{ field: "titleRegex", source: "a", target: null }]
};

function stubAzure(status: number, body: unknown) {
	const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
	vi.stubGlobal("fetch", fetchMock);
	return fetchMock;
}

function get(permissions: string[], path = url) {
	const app = appWithPermissions(route, "get", getPodcastMergePreview, permissions);
	return app.request(path, { headers: authJsonHeaders }, testEnv());
}

describe("podcast merge preview (RPP #2036 / #1921, admin only)", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("requires admin: curate gets 403, missing auth 401, and Azure is not called", async () => {
		const fetchMock = stubAzure(200, preview);
		const unauth = appWithAuthPayload(route, "get", getPodcastMergePreview, null);
		expect((await unauth.request(url, {}, testEnv())).status).toBe(401);
		for (const permissions of [["curate"], ["curate:supervised"], ["submit"]]) {
			expect((await get(permissions)).status).toBe(403);
		}
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("proxies the GET with sourceId and returns the preview unchanged, with no-store", async () => {
		const fetchMock = stubAzure(200, preview);

		const resp = await get(["admin"]);

		expect(resp.status).toBe(200);
		expect(resp.headers.get("Cache-Control")).toBe("no-store");
		expect(await resp.json()).toEqual(preview);
		const [called, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
		expect(String(called)).toBe(`https://functions.example/api/podcast/${target}/merge-preview?sourceId=${source}`);
		expect(init.method).toBe("GET");
		expect(init.body).toBeUndefined();
	});

	it.each([400, 404])("forwards Azure's %i with its message", async (status) => {
		stubAzure(status, { error: "why" });

		const resp = await get(["admin"]);

		expect(resp.status).toBe(status);
		expect(await resp.json()).toEqual({ error: "why" });
	});

	it("answers 500 to an Azure failure without its body", async () => {
		stubAzure(500, { error: "stack" });

		const resp = await get(["admin"]);

		expect(resp.status).toBe(500);
		expect(JSON.stringify(await resp.json())).not.toContain("stack");
	});

	it("is registered before /podcast/:name/:id, which would otherwise take the request", async () => {
		const registrations = (await import("node:fs")).readFileSync("src/registerOpenApiRoutes.ts", "utf8");
		expect(registrations.indexOf('"/podcast/:targetId/merge-preview"')).toBeGreaterThan(-1);
		expect(registrations.indexOf('"/podcast/:targetId/merge-preview"')).toBeLessThan(registrations.indexOf('"/podcast/:name/:id"'));
	});

	it("documents the RPP response shape", () => {
		expect(podcastMergePreviewResponseSchema.parse(preview)).toEqual(preview);
		expect(podcastMergePreviewResponseSchema.safeParse({ ...preview, episodes: [{ ...preview.episodes[0], action: "Delete" }] }).success).toBe(false);
	});
});
