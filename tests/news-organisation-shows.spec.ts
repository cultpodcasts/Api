import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));
import { Hono } from "hono";
import worker from "../src/index";
import { getNewsOrganisationShows } from "../src/getNewsOrganisationShows";
import { GetNewsOrganisationShowsRoute } from "../src/openapiRoutes";
import { registerOpenApiRoutes } from "../src/registerOpenApiRoutes";
import { appWithAuthPayload, appWithPermissions, testEnv } from "./honoTestApp";
import { testEnv as auth0TestEnv } from "./support/honoRoute";

const orgId = "8a67dc27-8c17-44e6-b993-fcb924c539e4";
const showsPath = `/newsorganisation/${orgId}/shows`;
const route = "/newsorganisation/:id/shows";

/** The real route table registered into a Hono router, answering with the Hono path that matched. */
function realRouteTable(): Hono {
	const app = new Hono();
	const registrar = Object.fromEntries(
		(["get", "post", "put", "patch", "delete"] as const).map((method) => [
			method,
			(path: string) => app[method](path, (c) => c.json({ matched: path }))
		])
	) as Parameters<typeof registerOpenApiRoutes>[0];
	registerOpenApiRoutes(registrar);
	return app;
}

async function matched(path: string): Promise<string> {
	const resp = await realRouteTable().request(path, { method: "GET" });
	return ((await resp.json()) as { matched: string }).matched;
}

describe("GET /newsorganisation/:id/shows route table (Api #411)", () => {
	it("is won by the sibling shows route, not the greedy identifier route", async () => {
		expect(await matched(showsPath)).toBe(route);
	});

	it("still resolves an organisation identifier without /shows to the identifier route", async () => {
		expect(await matched(`/newsorganisation/${orgId}`)).toBe("/newsorganisation/:identifier{.+}");
		expect(await matched("/newsorganisation/NBC%20News")).toBe("/newsorganisation/:identifier{.+}");
	});

	it("is listed in the OpenAPI route table as a curate-authenticated GET", () => {
		const registered = registerOpenApiRoutes({
			get: () => undefined,
			post: () => undefined,
			put: () => undefined,
			patch: () => undefined,
			delete: () => undefined
		});
		const entry = registered.find((r) => r.path === route);
		expect(entry?.method).toBe("get");
		expect(entry?.openApiPath).toBe("/newsorganisation/{id}/shows");
		expect(registered.findIndex((r) => r.path === route)).toBeLessThan(
			registered.findIndex((r) => r.path === "/newsorganisation/:identifier{.+}")
		);
		expect(GetNewsOrganisationShowsRoute.requiresAuth).toBe(true);
	});
});

describe("GET /newsorganisation/:id/shows proxy", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("forwards to Azure /api/newsorganisation/{id}/shows with the curator token and returns the bare array", async () => {
		const shows = [{ newsOrganisationId: orgId, newsOrganisationName: "NBC News", youTubeChannelId: "UCsyntheticchannel000000" }];
		const fetchMock = vi.fn(async () => new Response(JSON.stringify(shows), { status: 200 }));
		vi.stubGlobal("fetch", fetchMock);

		const resp = await appWithPermissions(route, "get", getNewsOrganisationShows, ["curate"]).request(
			showsPath,
			{ method: "GET", headers: { Authorization: "Bearer test-token" } },
			testEnv()
		);

		expect(resp.status).toBe(200);
		expect(await resp.json()).toEqual(shows);
		const [url, init] = fetchMock.mock.calls[0] as unknown as [URL | string, RequestInit];
		expect(String(url).endsWith(`/api/newsorganisation/${orgId}/shows`)).toBe(true);
		expect(init.method).toBe("GET");
		expect(new Headers(init.headers).get("Authorization")).toBe("Bearer test-token");
	});

	it("passes Azure 404 through", async () => {
		vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ id: orgId }), { status: 404 })));

		const resp = await appWithPermissions(route, "get", getNewsOrganisationShows, ["curate"]).request(
			showsPath,
			{ method: "GET", headers: { Authorization: "Bearer test-token" } },
			testEnv()
		);

		expect(resp.status).toBe(404);
	});

	it("returns 403 without curate and does not call Azure", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		const resp = await appWithPermissions(route, "get", getNewsOrganisationShows, ["submit"]).request(
			showsPath,
			{ method: "GET" },
			testEnv()
		);

		expect(resp.status).toBe(403);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("returns 401 without a token payload and does not call Azure", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		const resp = await appWithAuthPayload(route, "get", getNewsOrganisationShows, null).request(
			showsPath,
			{ method: "GET" },
			testEnv()
		);

		expect(resp.status).toBe(401);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("is registered on the Worker and answers 401 without a token, without calling Azure", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		const resp = await worker.fetch(new Request(`https://api.example${showsPath}`), auth0TestEnv(), {} as ExecutionContext);

		expect(resp.status).toBe(401);
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
