import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("workers-og", () => ({
	ImageResponse: class ImageResponse {}
}));

import { UndoEpisodeAttachRoute } from "../src/openapiRoutes";
import {
	episodeUndoAttachRequestSchema,
	episodeUndoAttachResponseSchema
} from "../src/openapiSchemas";
import { registerOpenApiRoutes } from "../src/registerOpenApiRoutes";
import { undoEpisodeAttach } from "../src/undoEpisodeAttach";
import { appWithPermissions, authJsonHeaders, testEnv } from "./honoTestApp";

const podcastId = "3c2b1a09-8f7e-4d6c-9b5a-4f3e2d1c0b9a";
const episodeId = "a4af375d-acef-469b-8d77-c8808a16f9b1";
const targetId = "925e2a11-668f-4dfa-a78d-57dd4de0051f";
const undoPath = `/episode/${podcastId}/${episodeId}/undo-attach`;
const route = "/episode/:podcastId/:episodeId/undo-attach";

// Raw dump text: a big number, a trailing-zero decimal, a 7-digit fraction date and odd spacing that JSON.parse/stringify would change.
const rawBody =
	`{ "attachKind": "YouTubeAlternate", "targetKind": "NewsReport", "targetId": "${targetId}",\n` +
	`  "episode": { "id": "${episodeId}", "length": "01:02:03.0000000", "bigNumber": 12345678901234567890, "ratio": 1.10, "release": "2026-01-02T03:04:05.1234560Z" } }`;

function appWith(permissions: string[]) {
	return appWithPermissions(route, "post", undoEpisodeAttach, permissions);
}

describe("undo an episode attach", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("forwards the body text to Azure byte for byte and returns the 202 outcome as sent", async () => {
		const outcomeText = '{"episodeId":"x","targetId":"y","name":"N","failureIndexing":false,"targetReverted":true,"unrevertedTargetLinks":["spotify"],"unrevertedTargetSubjects":[]}';
		const fetchMock = vi.fn(async () => new Response(outcomeText, { status: 202 }));
		vi.stubGlobal("fetch", fetchMock);

		const resp = await appWith(["admin"]).request(
			undoPath,
			{ method: "POST", headers: authJsonHeaders, body: rawBody },
			testEnv()
		);

		expect(resp.status).toBe(202);
		expect(await resp.text()).toBe(outcomeText);
		expect(fetchMock).toHaveBeenCalledOnce();
		const [url, init] = fetchMock.mock.calls[0] as [URL | string, RequestInit];
		expect(String(url).endsWith(`/episode/${podcastId}/${episodeId}/undo-attach`)).toBe(true);
		expect(init.method).toBe("POST");
		expect(init.body).toBe(rawBody);
	});

	it("URL-encodes the path parameters", async () => {
		const fetchMock = vi.fn(async () => new Response("{}", { status: 202 }));
		vi.stubGlobal("fetch", fetchMock);
		const app = appWith(["admin"]);

		await app.request(
			"/episode/a%2Fb/c%20d/undo-attach",
			{ method: "POST", headers: authJsonHeaders, body: rawBody },
			testEnv()
		);

		const [url] = fetchMock.mock.calls[0] as [URL | string, RequestInit];
		expect(String(url).endsWith("/episode/a%2Fb/c%20d/undo-attach")).toBe(true);
	});

	it("returns 403 for a curate-only token, whatever the body, and never calls Azure", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		const app = appWith(["curate", "submit"]);

		const valid = await app.request(undoPath, { method: "POST", headers: authJsonHeaders, body: rawBody }, testEnv());
		const malformed = await app.request(undoPath, { method: "POST", headers: authJsonHeaders, body: "{not json" }, testEnv());

		expect(valid.status).toBe(403);
		expect(malformed.status).toBe(403);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("returns 400 for a malformed body without calling Azure", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		const resp = await appWith(["admin"]).request(
			undoPath,
			{ method: "POST", headers: authJsonHeaders, body: "{not json" },
			testEnv()
		);

		expect(resp.status).toBe(400);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("sends {} when there is no body so Azure reports what is missing", async () => {
		const fetchMock = vi.fn(async () => new Response('{"error":"attachKind is required"}', { status: 400 }));
		vi.stubGlobal("fetch", fetchMock);

		const resp = await appWith(["admin"]).request(undoPath, { method: "POST", headers: authJsonHeaders }, testEnv());

		expect(resp.status).toBe(400);
		const [, init] = fetchMock.mock.calls[0] as [URL | string, RequestInit];
		expect(init.body).toBe("{}");
	});

	it.each([
		[400, '{"error":"Route ids differ from the episode row"}'],
		[404, '{"error":"Target not found"}'],
		[409, '{"reason":"AlreadyRestored","error":"nothing to undo"}'],
		[409, '{"reason":"HeldByAnother","error":"held","holder":"abc"}'],
		[500, '{"error":"Unable to undo","failureIndexing":true}']
	] as const)("passes Azure %s through with the body as sent", async (status, text) => {
		vi.stubGlobal("fetch", vi.fn(async () => new Response(text, { status })));

		const resp = await appWith(["admin"]).request(
			undoPath,
			{ method: "POST", headers: authJsonHeaders, body: rawBody },
			testEnv()
		);

		expect(resp.status).toBe(status);
		expect(await resp.text()).toBe(text);
	});
});

describe("undo an episode attach route registration", () => {
	it("registers openapi.post /episode/:podcastId/:episodeId/undo-attach with documented schemas", () => {
		const registered = registerOpenApiRoutes({
			get: () => undefined,
			post: () => undefined,
			put: () => undefined,
			patch: () => undefined,
			delete: () => undefined
		});
		expect(
			registered.some(
				(r) => r.method === "post" && r.path === route && r.route === UndoEpisodeAttachRoute
			)
		).toBe(true);

		type JsonContent = { content?: { "application/json"?: { schema?: unknown } } };
		const request = UndoEpisodeAttachRoute.openApiSchema.request as { body?: JsonContent } | undefined;
		const response202 = UndoEpisodeAttachRoute.openApiSchema.responses?.[202] as JsonContent | undefined;
		expect(request?.body?.content?.["application/json"]?.schema).toBe(episodeUndoAttachRequestSchema);
		expect(response202?.content?.["application/json"]?.schema).toBe(episodeUndoAttachResponseSchema);
	});

	it("accepts an episode object with unknown members untouched in the request schema", () => {
		const parsed = episodeUndoAttachRequestSchema.parse({
			attachKind: "TvShowTrailer",
			targetKind: "TvShow",
			targetId,
			episode: { id: episodeId, anything: { nested: [1, 2] } }
		});
		expect(parsed.episode).toEqual({ id: episodeId, anything: { nested: [1, 2] } });
	});
});
