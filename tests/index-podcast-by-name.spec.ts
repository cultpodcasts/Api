import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));
import {
	getPodcastBacklogStatusByName,
	indexPodcastBacklogByName,
	indexPodcastByName,
	previewPodcastBacklogByName
} from "../src/indexPodcastByName";
import {
	IndexPodcastBacklogByNameRoute,
	IndexPodcastByNameRoute,
	PreviewPodcastBacklogByNameRoute
} from "../src/openapiRoutes";
import {
	catalogueIndexTimedOutSchema,
	indexPodcastBacklogAcceptedResponseSchema,
	indexPodcastBacklogJobStatusResponseSchema,
	indexPodcastBacklogPreviewResponseSchema,
	indexPodcastBacklogRequestSchema,
	indexPodcastResponseSchema,
	podcastIndexBusySchema,
	podcastIndexConflictSchema,
	podcastIndexPreviewExpiredSchema
} from "../src/openapiSchemas";
import { appWithPermissions, authJsonHeaders, testEnv } from "./honoTestApp";

const name = "Synthetic Show & Co";
const azureBase = "https://functions.example/api/podcast/index/";
const okBody = {
	indexedEpisodes: [],
	indexStatus: "Performed",
	searchIndexerState: "Executed"
};
const busyBody = {
	reason: "indexingInProgress",
	message: "Another index of this parent is already running. Try again shortly."
};
const previewExpiredBody = {
	reason: "previewExpired",
	message: "The preview expired (previews are kept for 10 minutes). Count the backlog again before indexing."
};
const previewContractBody = {
	newEpisodeCount: 12,
	ignoredEpisodeCount: 3,
	previewExpiresUtc: "2026-12-04T22:10:00Z",
	message:
		"The index will save exactly these episodes without walking the catalogue again. Episodes published after this count are not included; the next hourly index picks them up."
};
const timedOutBody = {
	reason: "TimedOut",
	message: "Indexing ran out of time; anything it saved will reach search on the next pull-indexer run. Try again later."
};

function stubFetch(status: number, body: unknown) {
	const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
	vi.stubGlobal("fetch", fetchMock);
	return fetchMock;
}

describe("indexPodcastByName Azure proxy", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("posts to Azure /api/podcast/index/{name} without a search string so short lookback stays the default", async () => {
		const fetchMock = stubFetch(200, okBody);
		const app = appWithPermissions("/podcast/index/:name", "post", indexPodcastByName, ["curate"]);
		const resp = await app.request(
			`/podcast/index/${encodeURIComponent(name)}`,
			{ method: "POST", headers: authJsonHeaders, body: "{}" },
			testEnv()
		);
		expect(resp.status).toBe(200);
		const [url] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(String(url)).toBe(`${azureBase}${encodeURIComponent(name)}`);
	});

	it("does not forward obsolete ?backlog=true onto the default Azure index path", async () => {
		const fetchMock = stubFetch(200, okBody);
		const app = appWithPermissions("/podcast/index/:name", "post", indexPodcastByName, ["curate"]);
		await app.request(
			`/podcast/index/${encodeURIComponent(name)}?backlog=true`,
			{ method: "POST", headers: authJsonHeaders, body: "{}" },
			testEnv()
		);
		const [url] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(String(url)).toBe(`${azureBase}${encodeURIComponent(name)}`);
		expect(String(url)).not.toContain("backlog");
	});

	it("forwards 409 indexingInProgress and 504 TimedOut with bodies; maps other upstream statuses to 500", async () => {
		const app = appWithPermissions("/podcast/index/:name", "post", indexPodcastByName, ["curate"]);
		for (const [status, body] of [
			[409, busyBody],
			[504, timedOutBody]
		] as const) {
			stubFetch(status, body);
			const resp = await app.request(
				`/podcast/index/${encodeURIComponent(name)}`,
				{ method: "POST", headers: authJsonHeaders, body: "{}" },
				testEnv()
			);
			expect(resp.status).toBe(status);
			expect(await resp.json()).toEqual(body);
			vi.unstubAllGlobals();
		}
		stubFetch(502, { error: "Bad gateway" });
		const gateway = await app.request(
			`/podcast/index/${encodeURIComponent(name)}`,
			{ method: "POST", headers: authJsonHeaders, body: "{}" },
			testEnv()
		);
		expect(gateway.status).toBe(500);
		expect(await gateway.json()).toEqual({ error: "Error" });
	});

	it("rejects a non-JSON body with a hub-specific 400 that does not mention requirePreview", async () => {
		const fetchMock = stubFetch(200, okBody);
		const app = appWithPermissions("/podcast/index/:name", "post", indexPodcastByName, ["curate"]);
		const resp = await app.request(
			`/podcast/index/${encodeURIComponent(name)}`,
			{ method: "POST", headers: authJsonHeaders, body: "not-json" },
			testEnv()
		);
		expect(resp.status).toBe(400);
		const body = (await resp.json()) as { error: string };
		expect(body.error).toMatch(/^Body must be JSON: \{/);
		expect(body.error).not.toMatch(/requirePreview/);
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

describe("indexPodcastBacklogByName Azure proxy", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("posts to Azure /api/podcast/index/{name}/backlog for an admin cold-start", async () => {
		const fetchMock = stubFetch(200, okBody);
		const app = appWithPermissions(
			"/podcast/index/:name/backlog",
			"post",
			indexPodcastBacklogByName,
			["admin"]
		);
		const resp = await app.request(
			`/podcast/index/${encodeURIComponent(name)}/backlog`,
			{ method: "POST", headers: authJsonHeaders, body: "{}" },
			testEnv()
		);
		expect(resp.status).toBe(200);
		expect(await resp.json()).toEqual(okBody);
		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(String(url)).toBe(`${azureBase}${encodeURIComponent(name)}/backlog`);
		expect(init?.method).toBe("POST");
		expect(init?.body).toBe("{}");
	});

	it("treats an empty/absent body as {} so Azure still receives a JSON object (Api #341)", async () => {
		const fetchMock = stubFetch(200, okBody);
		const app = appWithPermissions(
			"/podcast/index/:name/backlog",
			"post",
			indexPodcastBacklogByName,
			["admin"]
		);
		const resp = await app.request(
			`/podcast/index/${encodeURIComponent(name)}/backlog`,
			{ method: "POST", headers: authJsonHeaders },
			testEnv()
		);
		expect(resp.status).toBe(200);
		const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(init?.body).toBe("{}");
	});

	it("rejects a non-JSON body with a backlog 400 that documents optional requirePreview", async () => {
		const fetchMock = stubFetch(200, okBody);
		const app = appWithPermissions(
			"/podcast/index/:name/backlog",
			"post",
			indexPodcastBacklogByName,
			["admin"]
		);
		const resp = await app.request(
			`/podcast/index/${encodeURIComponent(name)}/backlog`,
			{ method: "POST", headers: authJsonHeaders, body: "not-json" },
			testEnv()
		);
		expect(resp.status).toBe(400);
		expect(await resp.json()).toEqual({
			error: 'Body must be JSON: { "requirePreview"?: boolean }'
		});
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("forwards { requirePreview: true } verbatim on the backlog confirm path", async () => {
		const fetchMock = stubFetch(200, {
			...okBody,
			usedPreview: true,
			message:
				"Indexed the episodes found by the preview. Episodes published since the preview are not included; the next hourly index picks them up."
		});
		const app = appWithPermissions(
			"/podcast/index/:name/backlog",
			"post",
			indexPodcastBacklogByName,
			["admin"]
		);
		const resp = await app.request(
			`/podcast/index/${encodeURIComponent(name)}/backlog`,
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({ requirePreview: true })
			},
			testEnv()
		);
		expect(resp.status).toBe(200);
		const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(init?.body).toBe(JSON.stringify({ requirePreview: true }));
		expect(await resp.json()).toMatchObject({ usedPreview: true });
	});

	it("forwards 409 indexingInProgress, 409 previewExpired, and 504 TimedOut with bodies on the backlog path", async () => {
		const app = appWithPermissions(
			"/podcast/index/:name/backlog",
			"post",
			indexPodcastBacklogByName,
			["admin"]
		);
		for (const [status, body] of [
			[409, busyBody],
			[409, previewExpiredBody],
			[504, timedOutBody]
		] as const) {
			stubFetch(status, body);
			const resp = await app.request(
				`/podcast/index/${encodeURIComponent(name)}/backlog`,
				{ method: "POST", headers: authJsonHeaders, body: "{}" },
				testEnv()
			);
			expect(resp.status).toBe(status);
			expect(await resp.json()).toEqual(body);
			vi.unstubAllGlobals();
		}
	});
});

describe("indexPodcastBacklogByName admin gate (RPP #1433)", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("rejects a curate-only caller with 403 and never calls Azure, because the backlog walk is admin only", async () => {
		const fetchMock = stubFetch(200, okBody);
		const app = appWithPermissions(
			"/podcast/index/:name/backlog",
			"post",
			indexPodcastBacklogByName,
			["curate"]
		);
		const resp = await app.request(
			`/podcast/index/${encodeURIComponent(name)}/backlog`,
			{ method: "POST", headers: authJsonHeaders, body: "{}" },
			testEnv()
		);
		expect(resp.status).toBe(403);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("keeps the default hub index open to a curate-only caller", async () => {
		stubFetch(200, okBody);
		const app = appWithPermissions("/podcast/index/:name", "post", indexPodcastByName, ["curate"]);
		const resp = await app.request(
			`/podcast/index/${encodeURIComponent(name)}`,
			{ method: "POST", headers: authJsonHeaders, body: "{}" },
			testEnv()
		);
		expect(resp.status).toBe(200);
	});
});

describe("previewPodcastBacklogByName Azure proxy (RPP #1433)", () => {
	const previewBody = { newEpisodeCount: 12, ignoredEpisodeCount: 3 };
	const path = `/podcast/index/${encodeURIComponent(name)}/backlog/preview`;

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	function previewApp(permissions: string[]) {
		return appWithPermissions(
			"/podcast/index/:name/backlog/preview",
			"get",
			previewPodcastBacklogByName,
			permissions
		);
	}

	it("GETs Azure /api/podcast/index/{name}/backlog/preview for an admin and returns the counts uncached", async () => {
		const fetchMock = stubFetch(200, previewBody);
		const resp = await previewApp(["admin"]).request(
			path,
			{ method: "GET", headers: authJsonHeaders },
			testEnv()
		);
		expect(resp.status).toBe(200);
		expect(await resp.json()).toEqual(previewBody);
		expect(resp.headers.get("Cache-Control")).toBe("no-store");
		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(String(url)).toBe(`${azureBase}${encodeURIComponent(name)}/backlog/preview`);
		expect(init?.method).toBe("GET");
	});

	it("rejects a curate-only caller with 403 and never calls Azure", async () => {
		const fetchMock = stubFetch(200, previewBody);
		const resp = await previewApp(["curate"]).request(
			path,
			{ method: "GET", headers: authJsonHeaders },
			testEnv()
		);
		expect(resp.status).toBe(403);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("forwards 404, 400 and 504 TimedOut bodies; maps other upstream statuses to 500", async () => {
		const app = previewApp(["admin"]);
		for (const [status, body] of [
			[404, { indexStatus: "NotFound" }],
			[400, { indexStatus: "NotPerformed" }],
			[504, timedOutBody]
		] as const) {
			stubFetch(status, body);
			const resp = await app.request(path, { method: "GET", headers: authJsonHeaders }, testEnv());
			expect(resp.status).toBe(status);
			expect(await resp.json()).toEqual(body);
			vi.unstubAllGlobals();
		}
		stubFetch(502, { error: "Bad gateway" });
		const gateway = await app.request(path, { method: "GET", headers: authJsonHeaders }, testEnv());
		expect(gateway.status).toBe(500);
	});
});
describe("indexPodcastByName OpenAPI contract", () => {
	it("documents short lookback without a backlog query, plus 409 busy and 504 TimedOut", () => {
		expect(podcastIndexBusySchema.parse(busyBody)).toEqual(busyBody);
		expect(catalogueIndexTimedOutSchema.parse(timedOutBody)).toEqual(timedOutBody);
		expect(indexPodcastResponseSchema.parse(okBody)).toEqual(okBody);

		const schema = IndexPodcastByNameRoute.openApiSchema;
		expect(schema.description).toMatch(/short hub Index lookback/i);
		expect(schema.description).toMatch(/\/backlog/i);
		const request = schema.request as { query?: unknown } | undefined;
		expect(request?.query).toBeUndefined();
		expect(schema.responses?.[409]).toBeDefined();
		expect(schema.responses?.[504]).toBeDefined();
		const busy = schema.responses?.[409] as { content?: { "application/json"?: { schema?: unknown } } };
		expect(busy?.content?.["application/json"]?.schema).toBe(podcastIndexBusySchema);
		const timedOut = schema.responses?.[504] as { content?: { "application/json"?: { schema?: unknown } } };
		expect(timedOut?.content?.["application/json"]?.schema).toBe(catalogueIndexTimedOutSchema);
	});

	it("documents the dedicated backlog path with optional requirePreview body and 409 busy|previewExpired plus 504", () => {
		const schema = IndexPodcastBacklogByNameRoute.openApiSchema;
		expect(schema.summary).toMatch(/backlog/i);
		expect(schema.description).toMatch(/\/api\/podcast\/index\/\{name\}\/backlog/);
		expect(schema.description).toMatch(/requirePreview/i);
		expect(schema.description).toMatch(/previewExpired/);
		expect(indexPodcastBacklogRequestSchema.parse({ requirePreview: true })).toEqual({ requirePreview: true });
		expect(indexPodcastBacklogRequestSchema.parse({})).toEqual({});
		expect(podcastIndexPreviewExpiredSchema.parse(previewExpiredBody)).toEqual(previewExpiredBody);
		expect(podcastIndexConflictSchema.parse(busyBody)).toEqual(busyBody);
		expect(podcastIndexConflictSchema.parse(previewExpiredBody)).toEqual(previewExpiredBody);
		const request = schema.request as {
			query?: unknown;
			body?: { content?: { "application/json"?: { schema?: unknown } }; required?: boolean };
		} | undefined;
		expect(request?.query).toBeUndefined();
		expect(request?.body?.required).toBe(false);
		expect(request?.body?.content?.["application/json"]?.schema).toBe(indexPodcastBacklogRequestSchema);
		expect(schema.responses?.[409]).toBeDefined();
		expect(schema.responses?.[504]).toBeDefined();
		const conflict = schema.responses?.[409] as { content?: { "application/json"?: { schema?: unknown } } };
		expect(conflict?.content?.["application/json"]?.schema).toBe(podcastIndexConflictSchema);
		const timedOut = schema.responses?.[504] as { content?: { "application/json"?: { schema?: unknown } } };
		expect(timedOut?.content?.["application/json"]?.schema).toBe(catalogueIndexTimedOutSchema);
		expect(
			indexPodcastResponseSchema.parse({
				...okBody,
				usedPreview: true,
				message: "Indexed the episodes found by the preview."
			})
		).toMatchObject({ usedPreview: true });
	});

	it("documents the backlog index as admin only", () => {
		expect(IndexPodcastBacklogByNameRoute.openApiSchema.description).toMatch(/with `admin`.*Admin only/s);
	});

	it("documents the backlog preview as an admin-only query with counts, optional previewExpiresUtc, 404, 400 and 504 TimedOut", () => {
		const schema = PreviewPodcastBacklogByNameRoute.openApiSchema;
		expect(schema.description).toMatch(/with `admin`.*Admin only/s);
		expect(schema.description).toMatch(/\/api\/podcast\/index\/\{name\}\/backlog\/preview/);
		expect(schema.description).toMatch(/previewExpiresUtc/);
		expect(indexPodcastBacklogPreviewResponseSchema.parse(previewContractBody)).toEqual(previewContractBody);
		expect(
			indexPodcastBacklogPreviewResponseSchema.parse({ newEpisodeCount: 1, ignoredEpisodeCount: 0 })
		).toEqual({ newEpisodeCount: 1, ignoredEpisodeCount: 0 });
		const ok = schema.responses?.[200] as { content?: { "application/json"?: { schema?: unknown } } };
		expect(ok?.content?.["application/json"]?.schema).toBe(indexPodcastBacklogPreviewResponseSchema);
		expect(schema.responses?.[400]).toBeDefined();
		expect(schema.responses?.[404]).toBeDefined();
		const timedOut = schema.responses?.[504] as { content?: { "application/json"?: { schema?: unknown } } };
		expect(timedOut?.content?.["application/json"]?.schema).toBe(catalogueIndexTimedOutSchema);
	});
});
describe("backlog confirm durable job proxy (RPP #1668 / Api #388)", () => {
	const confirmPath = `/podcast/index/${encodeURIComponent(name)}/backlog`;
	const statusPath = `${confirmPath}/status`;
	const jobId = "3f2b8f0e-1a7c-4c55-9a1d-0e6f4d6a9b11";
	const acceptedBody = {
		status: "Queued",
		jobId,
		enqueuedUtc: "2026-12-17T10:00:00Z",
		statusPath: `podcast/index/${encodeURIComponent(name)}/backlog/status`
	};
	const statusBody = {
		status: "Running",
		jobId,
		totalEpisodes: 300,
		processedEpisodes: 120,
		savedEpisodes: 118,
		batchSize: 40,
		enqueuedUtc: "2026-12-17T10:00:00Z",
		startedUtc: "2026-12-17T10:00:05Z",
		lastProgressUtc: "2026-12-17T10:03:00Z"
	};

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	function confirmApp(permissions: string[]) {
		return appWithPermissions("/podcast/index/:name/backlog", "post", indexPodcastBacklogByName, permissions);
	}
	function statusApp(permissions: string[]) {
		return appWithPermissions("/podcast/index/:name/backlog/status", "get", getPodcastBacklogStatusByName, permissions);
	}
	function sentHeaders(fetchMock: ReturnType<typeof stubFetch>): Headers {
		const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		return new Headers(init.headers);
	}

	it("passes a 202 acceptance through with status 202 and its body unchanged instead of a Worker 500", async () => {
		stubFetch(202, acceptedBody);
		const resp = await confirmApp(["admin"]).request(
			confirmPath,
			{ method: "POST", headers: { ...authJsonHeaders, Prefer: "respond-async" }, body: JSON.stringify({ requirePreview: true }) },
			testEnv()
		);
		expect(resp.status).toBe(202);
		const body = await resp.json();
		expect(body).toEqual(acceptedBody);
		expect(indexPodcastBacklogAcceptedResponseSchema.safeParse(body).success).toBe(true);
	});

	it("keeps passing RPP's temporary sync-shim 200 body through during the transition (RPP #1858)", async () => {
		stubFetch(200, okBody);
		const resp = await confirmApp(["admin"]).request(
			confirmPath,
			{ method: "POST", headers: authJsonHeaders, body: "{}" },
			testEnv()
		);
		expect(resp.status).toBe(200);
		expect(await resp.json()).toEqual(okBody);
	});

	it("forwards the client's Prefer: respond-async header to Azure on the confirm", async () => {
		const fetchMock = stubFetch(202, acceptedBody);
		await confirmApp(["admin"]).request(
			confirmPath,
			{ method: "POST", headers: { ...authJsonHeaders, Prefer: "respond-async" }, body: "{}" },
			testEnv()
		);
		expect(sentHeaders(fetchMock).get("Prefer")).toBe("respond-async");
	});

	it("never adds Prefer itself when the client did not send it", async () => {
		const fetchMock = stubFetch(200, okBody);
		await confirmApp(["admin"]).request(
			confirmPath,
			{ method: "POST", headers: authJsonHeaders, body: "{}" },
			testEnv()
		);
		expect(sentHeaders(fetchMock).has("Prefer")).toBe(false);
	});

	it("does not forward Prefer on the default hub index", async () => {
		const fetchMock = stubFetch(200, okBody);
		await appWithPermissions("/podcast/index/:name", "post", indexPodcastByName, ["curate"]).request(
			`/podcast/index/${encodeURIComponent(name)}`,
			{ method: "POST", headers: { ...authJsonHeaders, Prefer: "respond-async" }, body: "{}" },
			testEnv()
		);
		expect(sentHeaders(fetchMock).has("Prefer")).toBe(false);
	});

	it("still forwards both 409 bodies and maps an unexpected upstream status to 500 on the confirm", async () => {
		const app = confirmApp(["admin"]);
		for (const [status, body] of [
			[409, busyBody],
			[409, previewExpiredBody]
		] as const) {
			stubFetch(status, body);
			const resp = await app.request(confirmPath, { method: "POST", headers: authJsonHeaders, body: "{}" }, testEnv());
			expect(resp.status).toBe(status);
			expect(await resp.json()).toEqual(body);
			vi.unstubAllGlobals();
		}
		stubFetch(201, acceptedBody);
		const odd = await app.request(confirmPath, { method: "POST", headers: authJsonHeaders, body: "{}" }, testEnv());
		expect(odd.status).toBe(500);
	});

	it("proxies GET backlog/status to Azure for an admin and returns the job status unchanged", async () => {
		const fetchMock = stubFetch(200, statusBody);
		const resp = await statusApp(["admin"]).request(statusPath, { method: "GET", headers: authJsonHeaders }, testEnv());
		expect(resp.status).toBe(200);
		const body = await resp.json();
		expect(body).toEqual(statusBody);
		expect(indexPodcastBacklogJobStatusResponseSchema.safeParse(body).success).toBe(true);
		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(String(url)).toBe(`${azureBase}${encodeURIComponent(name)}/backlog/status`);
		expect(init.method).toBe("GET");
	});

	it("never caches the status poll", async () => {
		stubFetch(200, statusBody);
		const resp = await statusApp(["admin"]).request(statusPath, { method: "GET", headers: authJsonHeaders }, testEnv());
		expect(resp.headers.get("Cache-Control")).toBe("no-store");
	});

	it("gives the status route the same admin gate as the confirm: curate-only is 403 and Azure is not called", async () => {
		const fetchMock = stubFetch(200, statusBody);
		const status = await statusApp(["curate"]).request(statusPath, { method: "GET", headers: authJsonHeaders }, testEnv());
		const confirm = await confirmApp(["curate"]).request(confirmPath, { method: "POST", headers: authJsonHeaders, body: "{}" }, testEnv());
		expect(status.status).toBe(403);
		expect(confirm.status).toBe(403);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("forwards 404 and 400 on the status poll; maps other upstream statuses to 500", async () => {
		const app = statusApp(["admin"]);
		for (const status of [404, 400]) {
			stubFetch(status, { indexStatus: "NotFound" });
			const resp = await app.request(statusPath, { method: "GET", headers: authJsonHeaders }, testEnv());
			expect(resp.status).toBe(status);
			vi.unstubAllGlobals();
		}
		stubFetch(502, { error: "Bad gateway" });
		const gateway = await app.request(statusPath, { method: "GET", headers: authJsonHeaders }, testEnv());
		expect(gateway.status).toBe(500);
	});
});
