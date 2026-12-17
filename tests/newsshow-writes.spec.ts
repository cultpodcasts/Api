import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));
import worker from "../src/index";
import { createNewsShow } from "../src/createNewsShow";
import { getNewsShow } from "../src/getNewsShow";
import { clearNewsShowReports } from "../src/clearNewsShowReports";
import { moveNewsShowReports } from "../src/moveNewsShowReports";
import { ClearNewsShowReportsRoute, CreateNewsShowRoute, GetNewsShowRoute, MoveNewsShowReportsRoute, UpdateNewsShowRoute } from "../src/openapiRoutes";
import {
	newsShowCreateRequestSchema,
	newsShowCreateResponseSchema,
	newsShowDtoSchema,
	newsShowPatchRequestSchema
} from "../src/openapiSchemas";
import { updateNewsShow } from "../src/updateNewsShow";
import { appWithAuthPayload, appWithPermissions, authJsonHeaders, testEnv } from "./honoTestApp";
import { testEnv as auth0TestEnv } from "./support/honoRoute";

const orgId = "8a67dc27-8c17-44e6-b993-fcb924c539e4";
const showId = "3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c";
const reportId = "9e8f7a6b-5c4d-4e3f-8a1b-0c9d8e7f6a5b";
const createPath = "/newsshow";
const showPath = `/newsshow/${showId}`;
const clearPath = "/newsshow/reports/clear";
const movePath = `/newsshow/${showId}/reports/move`;

type Handler = Parameters<typeof appWithPermissions>[2];

function curateApp(route: string, method: "get" | "post" | "patch", handler: Handler) {
	return appWithPermissions(route, method, handler, ["curate"]);
}

describe("news show write proxies", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("POST /newsshow forwards the create to Azure /api/newsshow and returns the 202 outcome", async () => {
		const accepted = { id: showId, name: "Dateline", newsOrganisationId: orgId, newsOrganisationName: "NBC", message: "Accepted" };
		const fetchMock = vi.fn(async () => new Response(JSON.stringify(accepted), { status: 202 }));
		vi.stubGlobal("fetch", fetchMock);
		const request = { name: "Dateline", newsOrganisationId: orgId, publisher: "NBC News" };

		const resp = await curateApp("/newsshow", "post", createNewsShow).request(
			createPath,
			{ method: "POST", headers: authJsonHeaders, body: JSON.stringify(request) },
			testEnv()
		);

		expect(resp.status).toBe(202);
		expect(await resp.json()).toEqual(accepted);
		const [url, init] = fetchMock.mock.calls[0] as unknown as [URL | string, RequestInit];
		expect(String(url).endsWith("/api/newsshow")).toBe(true);
		expect(init.method).toBe("POST");
		expect(JSON.parse(String(init.body))).toEqual(request);
	});

	it.each([
		[400, { error: "name is required" }],
		[404, { error: "Organisation not found" }],
		[409, { error: "Conflicting news show" }]
	] as const)("POST /newsshow passes Azure %s through", async (status, body) => {
		vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));

		const resp = await curateApp("/newsshow", "post", createNewsShow).request(
			createPath,
			{ method: "POST", headers: authJsonHeaders, body: JSON.stringify({ name: "Dateline", newsOrganisationId: orgId }) },
			testEnv()
		);

		expect(resp.status).toBe(status);
		expect(await resp.json()).toEqual(body);
	});

	it("POST /newsshow returns 400 for a malformed body without calling Azure", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		const resp = await curateApp("/newsshow", "post", createNewsShow).request(
			createPath,
			{ method: "POST", headers: authJsonHeaders, body: "{not json" },
			testEnv()
		);

		expect(resp.status).toBe(400);
		expect(((await resp.json()) as { error: string }).error).toContain("newsOrganisationId");
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("POST /newsshow returns 403 without curate and does not call Azure", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/newsshow", "post", createNewsShow, ["submit"]);

		const resp = await app.request(createPath, { method: "POST", headers: authJsonHeaders, body: "{not json" }, testEnv());

		expect(resp.status).toBe(403);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("POST /newsshow returns 401 without a token payload and does not call Azure", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithAuthPayload("/newsshow", "post", createNewsShow, null);

		const resp = await app.request(createPath, { method: "POST", headers: authJsonHeaders, body: "{not json" }, testEnv());

		expect(resp.status).toBe(401);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("PATCH /newsshow/:id forwards the exact change body and returns an empty 202", async () => {
		const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: showId }), { status: 202 }));
		vi.stubGlobal("fetch", fetchMock);
		const request = { description: "x", youTubeChannelId: "UCsyntheticchannel000000" };

		const resp = await curateApp("/newsshow/:id", "patch", updateNewsShow).request(
			showPath,
			{ method: "PATCH", headers: authJsonHeaders, body: JSON.stringify(request) },
			testEnv()
		);

		expect(resp.status).toBe(202);
		expect(await resp.text()).toBe("");
		const [url, init] = fetchMock.mock.calls[0] as unknown as [URL | string, RequestInit];
		expect(String(url).endsWith(`/api/newsshow/${showId}`)).toBe(true);
		expect(init.method).toBe("PATCH");
		expect(JSON.parse(String(init.body))).toEqual(request);
	});

	it.each([
		[400, { error: "Invalid youTubeChannelId" }],
		[404, { id: showId }],
		[409, { error: "Conflicting change" }]
	] as const)("PATCH /newsshow/:id passes Azure %s through", async (status, body) => {
		vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));

		const resp = await curateApp("/newsshow/:id", "patch", updateNewsShow).request(
			showPath,
			{ method: "PATCH", headers: authJsonHeaders, body: JSON.stringify({ description: "x" }) },
			testEnv()
		);

		expect(resp.status).toBe(status);
		expect(await resp.json()).toEqual(body);
	});

	it("PATCH /newsshow/:id returns 400 for a malformed body with curate without calling Azure", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		const resp = await curateApp("/newsshow/:id", "patch", updateNewsShow).request(
			showPath,
			{ method: "PATCH", headers: authJsonHeaders, body: "{not json" },
			testEnv()
		);

		expect(resp.status).toBe(400);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("PATCH /newsshow/:id returns 401 for a malformed body with no token, before the body is judged", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithAuthPayload("/newsshow/:id", "patch", updateNewsShow, null);

		const resp = await app.request(showPath, { method: "PATCH", headers: authJsonHeaders, body: "{not json" }, testEnv());

		expect(resp.status).toBe(401);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("PATCH /newsshow/:id returns 403 for a malformed body without curate, before the body is judged", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/newsshow/:id", "patch", updateNewsShow, ["submit"]);

		const resp = await app.request(showPath, { method: "PATCH", headers: authJsonHeaders, body: "{not json" }, testEnv());

		expect(resp.status).toBe(403);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("POST /newsshow/:id/reports/move forwards the report ids to Azure and returns 202", async () => {
		const fetchMock = vi.fn(async () => new Response(JSON.stringify({ movedReportIds: [reportId] }), { status: 202 }));
		vi.stubGlobal("fetch", fetchMock);

		const resp = await curateApp("/newsshow/:id/reports/move", "post", moveNewsShowReports).request(
			movePath,
			{ method: "POST", headers: authJsonHeaders, body: JSON.stringify({ reportIds: [reportId] }) },
			testEnv()
		);

		expect(resp.status).toBe(202);
		const [url, init] = fetchMock.mock.calls[0] as unknown as [URL | string, RequestInit];
		expect(String(url).endsWith(`/api/newsshow/${showId}/reports/move`)).toBe(true);
		expect(JSON.parse(String(init.body))).toEqual({ reportIds: [reportId] });
	});

	it.each([
		[400, { error: "reportIds must not be empty" }],
		[404, { notFoundReportIds: [reportId], error: "Some report ids were not found" }],
		[409, { conflictReportIds: [reportId], error: "Some report ids belong elsewhere" }]
	] as const)("POST /newsshow/:id/reports/move passes Azure %s through", async (status, body) => {
		vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));

		const resp = await curateApp("/newsshow/:id/reports/move", "post", moveNewsShowReports).request(
			movePath,
			{ method: "POST", headers: authJsonHeaders, body: JSON.stringify({ reportIds: [reportId] }) },
			testEnv()
		);

		expect(resp.status).toBe(status);
		expect(await resp.json()).toEqual(body);
	});

	it("POST /newsshow/:id/reports/move returns 400 for a malformed body without calling Azure", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		const resp = await curateApp("/newsshow/:id/reports/move", "post", moveNewsShowReports).request(
			movePath,
			{ method: "POST", headers: authJsonHeaders, body: "{not json" },
			testEnv()
		);

		expect(resp.status).toBe(400);
		expect(((await resp.json()) as { error: string }).error).toContain("reportIds");
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("POST /newsshow/:id/reports/move returns 403 without curate and does not call Azure", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/newsshow/:id/reports/move", "post", moveNewsShowReports, ["submit"]);

		const resp = await app.request(movePath, { method: "POST", headers: authJsonHeaders, body: "{}" }, testEnv());

		expect(resp.status).toBe(403);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("POST /newsshow/reports/clear forwards the body verbatim to Azure /api/newsshow/reports/clear and returns the 202 outcome unchanged", async () => {
		const outcome = { clearedReportIds: [reportId] };
		const fetchMock = vi.fn(async () => new Response(JSON.stringify(outcome), { status: 202 }));
		vi.stubGlobal("fetch", fetchMock);

		const resp = await curateApp("/newsshow/reports/clear", "post", clearNewsShowReports).request(
			clearPath,
			{ method: "POST", headers: authJsonHeaders, body: JSON.stringify({ reportIds: [reportId] }) },
			testEnv()
		);

		expect(resp.status).toBe(202);
		expect(await resp.json()).toEqual(outcome);
		const [url, init] = fetchMock.mock.calls[0] as unknown as [URL | string, RequestInit];
		expect(String(url).endsWith("/api/newsshow/reports/clear")).toBe(true);
		expect(init.method).toBe("POST");
		expect(JSON.parse(String(init.body))).toEqual({ reportIds: [reportId] });
	});

	it.each([
		[400, { error: "reportIds must not be empty" }],
		[404, { notFoundReportIds: [reportId], error: "Some report ids were not found" }],
		[409, { conflictReportIds: [reportId], error: "Some report ids conflict" }]
	] as const)("POST /newsshow/reports/clear passes Azure %s and its body through unchanged", async (status, body) => {
		vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));

		const resp = await curateApp("/newsshow/reports/clear", "post", clearNewsShowReports).request(
			clearPath,
			{ method: "POST", headers: authJsonHeaders, body: JSON.stringify({ reportIds: [reportId] }) },
			testEnv()
		);

		expect(resp.status).toBe(status);
		expect(await resp.json()).toEqual(body);
	});

	it("POST /newsshow/reports/clear does not reject a well-formed body in the Worker (Azure owns the 1-500 limit)", async () => {
		const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: "reportIds must not be empty" }), { status: 400 }));
		vi.stubGlobal("fetch", fetchMock);

		const resp = await curateApp("/newsshow/reports/clear", "post", clearNewsShowReports).request(
			clearPath,
			{ method: "POST", headers: authJsonHeaders, body: JSON.stringify({ reportIds: [] }) },
			testEnv()
		);

		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(resp.status).toBe(400);
	});

	it("POST /newsshow/reports/clear returns 403 without curate and does not call Azure", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/newsshow/reports/clear", "post", clearNewsShowReports, ["submit"]);

		const resp = await app.request(clearPath, { method: "POST", headers: authJsonHeaders, body: JSON.stringify({ reportIds: [reportId] }) }, testEnv());

		expect(resp.status).toBe(403);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("GET /newsshow/:id forwards the read model to Azure and returns 200", async () => {
		const show = { newsOrganisationId: orgId, youTubeChannelId: "UCsyntheticchannel000000" };
		const fetchMock = vi.fn(async () => new Response(JSON.stringify(show), { status: 200 }));
		vi.stubGlobal("fetch", fetchMock);

		const resp = await curateApp("/newsshow/:id", "get", getNewsShow).request(showPath, { headers: authJsonHeaders }, testEnv());

		expect(resp.status).toBe(200);
		expect(await resp.json()).toEqual(show);
		const [url, init] = fetchMock.mock.calls[0] as unknown as [URL | string, RequestInit];
		expect(String(url).endsWith(`/api/newsshow/${showId}`)).toBe(true);
		expect(init.method).toBe("GET");
	});

	it("GET /newsshow/:id passes Azure 404 through and returns 403 without curate", async () => {
		const body = { id: showId };
		vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status: 404 })));
		const resp = await curateApp("/newsshow/:id", "get", getNewsShow).request(showPath, { headers: authJsonHeaders }, testEnv());
		expect(resp.status).toBe(404);
		expect(await resp.json()).toEqual(body);

		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		const denied = await appWithPermissions("/newsshow/:id", "get", getNewsShow, ["submit"]).request(
			showPath,
			{ headers: authJsonHeaders },
			testEnv()
		);
		expect(denied.status).toBe(403);
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

describe("news show write routes on the Worker app", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it.each([
		["GET", showPath, undefined],
		["POST", createPath, "{}"],
		["PATCH", showPath, "{}"],
		["POST", movePath, "{}"]
	] as const)("%s %s is registered and answers 401 without a token, without calling Azure", async (method, path, body) => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		const resp = await worker.fetch(
			new Request(`https://api.example${path}`, { method, body, headers: { "Content-Type": "application/json" } }),
			auth0TestEnv(),
			{} as ExecutionContext
		);

		expect(resp.status).toBe(401);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("keeps a malformed PATCH body behind the auth gate (401, not 400)", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		const resp = await worker.fetch(
			new Request(`https://api.example${showPath}`, {
				method: "PATCH",
				body: "{not json",
				headers: { "Content-Type": "application/json" }
			}),
			auth0TestEnv(),
			{} as ExecutionContext
		);

		expect(resp.status).toBe(401);
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

describe("news show write OpenAPI contract", () => {
	it("requires auth on every news show route", () => {
		expect(GetNewsShowRoute.requiresAuth).toBe(true);
		expect(CreateNewsShowRoute.requiresAuth).toBe(true);
		expect(UpdateNewsShowRoute.requiresAuth).toBe(true);
		expect(MoveNewsShowReportsRoute.requiresAuth).toBe(true);
		expect(ClearNewsShowReportsRoute.requiresAuth).toBe(true);
	});

	it("documents the PATCH field set (publisher, service ids and additional YouTube channels)", () => {
		const fields = Object.keys(newsShowPatchRequestSchema.shape);
		for (const field of [
			"publisher",
			"description",
			"youTubeChannelId",
			"youTubePlaylistId",
			"spotifyId",
			"additionalYouTubeChannels",
			"additionalYouTubeChannelIds"
		]) {
			expect(fields).toContain(field);
		}
		expect(newsShowDtoSchema.parse({ newsOrganisationId: orgId, youTubeChannelId: "UCsyntheticchannel000000" }).newsOrganisationId).toBe(orgId);
	});

	it("newsShowCreateRequestSchema rejects an empty create name (schema check only; Azure is the runtime refusal)", () => {
		expect(() => newsShowCreateRequestSchema.parse({ name: "", newsOrganisationId: orgId })).toThrow();
		expect(() => newsShowCreateRequestSchema.parse({ name: "   ", newsOrganisationId: orgId })).toThrow();
		const outcome = newsShowCreateResponseSchema.parse({
			id: showId,
			name: "Dateline",
			newsOrganisationId: orgId,
			newsOrganisationName: "NBC",
			message: "Accepted"
		});
		expect(outcome.newsOrganisationName).toBe("NBC");
		expect(outcome.message).toBe("Accepted");
	});
});
