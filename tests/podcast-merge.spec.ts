import { afterEach, describe, expect, it, vi } from "vitest";
import { getPodcastMergeStatus, postPodcastMerge } from "../src/podcastMerge";
import { podcastMergeAcceptedResponseSchema, podcastMergeStatusResponseSchema } from "../src/openapiSchemas";
import { appWithAuthPayload, appWithPermissions, authJsonHeaders, testEnv } from "./honoTestApp";

const target = "3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b";
const source = "550e8400-e29b-41d4-a716-446655440000";
const mergeId = "7d1b9c40-2f6e-4a8b-9c3d-1e2f3a4b5c6d";
const accepted = { mergeId, statusPath: `podcast/${target}/merge/${mergeId}` };
const status = {
	mergeId, targetPodcastId: target, sourcePodcastId: source, state: "Running", moved: 2, merged: 1, leftBehind: 0,
	enqueuedUtc: "2026-12-27T10:00:00Z"
};

const routes = {
	post: { route: "/podcast/:targetId/merge", url: `/podcast/${target}/merge`, handler: postPodcastMerge },
	get: { route: "/podcast/:targetId/merge/:mergeId", url: `/podcast/${target}/merge/${mergeId}`, handler: getPodcastMergeStatus }
} as const;

function stubAzure(code: number, body: unknown) {
	const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status: code }));
	vi.stubGlobal("fetch", fetchMock);
	return fetchMock;
}

function call(method: "post" | "get", permissions: string[] | null, body: string = JSON.stringify({ sourceId: source })) {
	const { route, url, handler } = routes[method];
	const app = permissions === null
		? appWithAuthPayload(route, method, handler, null)
		: appWithPermissions(route, method, handler, permissions);
	return app.request(url, { method: method.toUpperCase(), headers: authJsonHeaders, body: method === "post" ? body : undefined }, testEnv());
}

describe("podcast merge command and status (RPP #2180, admin only)", () => {
	afterEach(() => vi.unstubAllGlobals());

	it.each(["post", "get"] as const)("%s requires admin, whatever the body, and Azure is not called", async (method) => {
		const fetchMock = stubAzure(200, {});

		expect((await call(method, null)).status).toBe(401);
		for (const permissions of [["curate"], ["curate:supervised"], ["submit"]]) {
			expect((await call(method, permissions)).status).toBe(403);
			expect((await call(method, permissions, "{not json")).status).toBe(403);
		}
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("POSTs sourceId to Azure and passes its 202 body through", async () => {
		const fetchMock = stubAzure(202, accepted);

		const resp = await call("post", ["admin"]);

		expect(resp.status).toBe(202);
		expect(await resp.json()).toEqual(accepted);
		const [called, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
		expect(String(called)).toBe(`https://functions.example/api/podcast/${target}/merge`);
		expect(init.method).toBe("POST");
		expect(JSON.parse(String(init.body))).toEqual({ sourceId: source });
	});

	it.each(["", "{not json"])("answers 400 to an admin's body %j without calling Azure", async (body) => {
		const fetchMock = stubAzure(202, accepted);

		expect((await call("post", ["admin"], body)).status).toBe(400);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("GETs the job and returns it unchanged, with no-store", async () => {
		const fetchMock = stubAzure(200, status);

		const resp = await call("get", ["admin"]);

		expect(resp.status).toBe(200);
		expect(resp.headers.get("Cache-Control")).toBe("no-store");
		expect(await resp.json()).toEqual(status);
		const [called, init] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
		expect(String(called)).toBe(`https://functions.example/api/podcast/${target}/merge/${mergeId}`);
		expect(init.method).toBe("GET");
	});

	it.each([["post", 400], ["post", 404], ["post", 409], ["get", 404]] as const)("%s forwards Azure's %i with its message", async (method, code) => {
		stubAzure(code, { error: "why" });

		const resp = await call(method, ["admin"]);

		expect(resp.status).toBe(code);
		expect(await resp.json()).toEqual({ error: "why" });
	});

	it.each(["post", "get"] as const)("%s answers 500 to an Azure failure without its body", async (method) => {
		stubAzure(500, { error: "stack" });

		const resp = await call(method, ["admin"]);

		expect(resp.status).toBe(500);
		expect(JSON.stringify(await resp.json())).not.toContain("stack");
	});

	it("registers the command after the podcast rename and index routes, so a podcast named merge keeps them", async () => {
		const registrations = (await import("node:fs")).readFileSync("src/registerOpenApiRoutes.ts", "utf8");
		const at = (path: string) => registrations.indexOf(`"post", "${path}"`);
		expect(at("/podcast/:targetId/merge")).toBeGreaterThan(at("/podcast/name/:name"));
		expect(at("/podcast/:targetId/merge")).toBeGreaterThan(at("/podcast/index/:name"));
	});

	it("documents the RPP response shapes", () => {
		expect(podcastMergeAcceptedResponseSchema.parse(accepted)).toEqual(accepted);
		expect(podcastMergeStatusResponseSchema.parse(status)).toEqual(status);
	});
});
