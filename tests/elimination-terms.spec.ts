import { afterEach, describe, expect, it, vi } from "vitest";

// openapiRoutes pulls in the og-image route; its wasm renderer is not needed here.
vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));
import {
	deleteEliminationTerms,
	getEliminationTermMatches,
	getEliminationTerms,
	postEliminationTerms
} from "../src/eliminationTerms";
import { GetEliminationTermMatchesRoute, PostEliminationTermsRoute } from "../src/openapiRoutes";
import { eliminationTermAddRequestSchema, eliminationTermMatchesResponseSchema } from "../src/openapiSchemas";
import { registerOpenApiRoutes } from "../src/registerOpenApiRoutes";
import { appWithAuthPayload, appWithPermissions, authJsonHeaders, testEnv } from "./honoTestApp";

const azureList = { terms: ["alpha", "bible study"] };

describe("elimination-terms (RPP #1975, admin only)", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it.each([
		["get", "GET", getEliminationTerms, "/elimination-terms", undefined],
		["post", "POST", postEliminationTerms, "/elimination-terms", JSON.stringify({ term: "x term" })],
		["delete", "DELETE", deleteEliminationTerms, "/elimination-terms/:term", undefined]
	] as const)("%s requires admin: curate and curate:supervised get 403, missing auth 401", async (_m, method, handler, route, body) => {
		const fetchMock = vi.fn(async () => new Response("", { status: 202 }));
		vi.stubGlobal("fetch", fetchMock);
		const url = route.replace(":term", "alpha");
		const unauth = appWithAuthPayload(route, method.toLowerCase() as "get", handler, null);
		expect((await unauth.request(url, { method, headers: { "content-type": "application/json" }, body }, testEnv())).status).toBe(401);
		for (const permissions of [["curate"], ["curate:supervised"], ["submit"]]) {
			const app = appWithPermissions(route, method.toLowerCase() as "get", handler, permissions);
			const resp = await app.request(url, { method, headers: authJsonHeaders, body }, testEnv());
			expect(resp.status).toBe(403);
		}
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("admin GET returns { terms } with no-store", async () => {
		const fetchMock = vi.fn(async () => new Response(JSON.stringify(azureList), { status: 200 }));
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/elimination-terms", "get", getEliminationTerms, ["admin"]);
		const resp = await app.request("/elimination-terms", { method: "GET", headers: authJsonHeaders }, testEnv());

		expect(resp.status).toBe(200);
		expect(resp.headers.get("Cache-Control")).toBe("no-store");
		expect(await resp.json()).toEqual(azureList);
		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(String(url)).toMatch(/\/api\/elimination-terms$/);
		expect(init.method).toBe("GET");
	});

	it("admin POST forwards { term } and passes the 202 through with an empty body", async () => {
		const fetchMock = vi.fn(async () => new Response(JSON.stringify(azureList), { status: 202 }));
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/elimination-terms", "post", postEliminationTerms, ["admin"]);
		const resp = await app.request(
			"/elimination-terms",
			{ method: "POST", headers: authJsonHeaders, body: JSON.stringify({ term: "Bible Study" }) },
			testEnv()
		);

		expect(resp.status).toBe(202);
		expect(resp.headers.get("Cache-Control")).toBe("no-store");
		expect(await resp.text()).toBe("");
		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(String(url)).toMatch(/\/api\/elimination-terms$/);
		expect(init.method).toBe("POST");
		expect(JSON.parse(String(init.body))).toEqual({ term: "Bible Study" });
	});

	it.each([true, false])("admin POST forwards applyRetroactively %s with the term (Api#483)", async (applyRetroactively) => {
		const fetchMock = vi.fn(async () => new Response("", { status: 202 }));
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/elimination-terms", "post", postEliminationTerms, ["admin"]);
		const resp = await app.request(
			"/elimination-terms",
			{ method: "POST", headers: authJsonHeaders, body: JSON.stringify({ term: "Bible Study", applyRetroactively }) },
			testEnv()
		);

		expect(resp.status).toBe(202);
		const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(JSON.parse(String(init.body))).toEqual({ term: "Bible Study", applyRetroactively });
	});

	it("POST forwards Azure's 503 (term saved, sweep not queued) with its body (Api#483)", async () => {
		const payload = { error: "The term was saved, but applying it to stored episodes could not be started; send it again." };
		vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(payload), { status: 503 })));
		const app = appWithPermissions("/elimination-terms", "post", postEliminationTerms, ["admin"]);
		const resp = await app.request(
			"/elimination-terms",
			{ method: "POST", headers: authJsonHeaders, body: JSON.stringify({ term: "Bible Study", applyRetroactively: true }) },
			testEnv()
		);

		expect(resp.status).toBe(503);
		expect(await resp.json()).toEqual(payload);
	});

	it("documents applyRetroactively and the 503 in OpenAPI (Api#483)", () => {
		expect(eliminationTermAddRequestSchema.parse({ term: "x", applyRetroactively: true }).applyRetroactively).toBe(true);
		expect(eliminationTermAddRequestSchema.parse({ term: "x" })).not.toHaveProperty("applyRetroactively");
		expect(eliminationTermAddRequestSchema.safeParse({ term: "x", applyRetroactively: "true" }).success).toBe(false);
		const responses = PostEliminationTermsRoute.openApiSchema.responses as Record<number, { description: string }>;
		expect(responses[503].description).toContain("send the same request again");
		expect(responses[202].description).toContain("queued");
	});

	const matches = { term: "bible study", episodes: 12, tvShowEpisodes: 0, newsReports: 3 };
	const matchesRoute = "/elimination-terms/:term/matches";

	it.each([
		["bible study", "bible%20study"],
		["50% off/sale?", "50%25%20off%2Fsale%3F"],
		["a%20b", "a%2520b"]
	])("admin GET matches URL-encodes the term %j exactly once and returns the counts (Api#485)", async (term, encoded) => {
		const fetchMock = vi.fn(async () => new Response(JSON.stringify(matches), { status: 200 }));
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions(matchesRoute, "get", getEliminationTermMatches, ["admin"]);

		const resp = await app.request(
			`/elimination-terms/${encodeURIComponent(term)}/matches`,
			{ method: "GET", headers: authJsonHeaders },
			testEnv()
		);

		expect(resp.status).toBe(200);
		expect(resp.headers.get("Cache-Control")).toBe("no-store");
		expect(await resp.json()).toEqual(matches);
		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(String(url).endsWith(`/api/elimination-terms/${encoded}/matches`)).toBe(true);
		expect(init.method).toBe("GET");
	});

	it("GET matches requires admin: other permissions get 403, missing auth 401, Azure is not called (Api#485)", async () => {
		const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
		vi.stubGlobal("fetch", fetchMock);
		const get = (app: ReturnType<typeof appWithPermissions>) =>
			app.request("/elimination-terms/alpha/matches", { method: "GET", headers: authJsonHeaders }, testEnv());

		expect((await get(appWithAuthPayload(matchesRoute, "get", getEliminationTermMatches, null))).status).toBe(401);
		for (const permissions of [["curate"], ["submit"], ["read:mcp"]]) {
			expect((await get(appWithPermissions(matchesRoute, "get", getEliminationTermMatches, permissions))).status).toBe(403);
		}
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("GET matches forwards Azure's 400 for a term that could not be added (Api#485)", async () => {
		const payload = { error: "Term is too short" };
		vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(payload), { status: 400 })));
		const app = appWithPermissions(matchesRoute, "get", getEliminationTermMatches, ["admin"]);

		const resp = await app.request("/elimination-terms/ab/matches", { method: "GET", headers: authJsonHeaders }, testEnv());

		expect(resp.status).toBe(400);
		expect(await resp.json()).toEqual(payload);
	});

	it("registers GET /elimination-terms/:term/matches with its response schema (Api#485)", () => {
		const registered = registerOpenApiRoutes({
			get: () => undefined,
			post: () => undefined,
			put: () => undefined,
			patch: () => undefined,
			delete: () => undefined
		});
		expect(
			registered.some(
				(r) => r.method === "get" && r.path === matchesRoute && r.route === GetEliminationTermMatchesRoute
			)
		).toBe(true);
		expect(eliminationTermMatchesResponseSchema.parse(matches)).toEqual(matches);
		expect(eliminationTermMatchesResponseSchema.safeParse({ term: "x" }).success).toBe(false);
	});

	it("admin DELETE URL-encodes the term and returns an empty 202", async () => {
		const fetchMock = vi.fn(async () => new Response("", { status: 202 }));
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/elimination-terms/:term", "delete", deleteEliminationTerms, ["admin"]);
		const resp = await app.request(
			`/elimination-terms/${encodeURIComponent("bible study & more?")}`,
			{ method: "DELETE", headers: authJsonHeaders },
			testEnv()
		);

		expect(resp.status).toBe(202);
		expect(await resp.text()).toBe("");
		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(String(url)).toMatch(/\/api\/elimination-terms\/bible%20study%20%26%20more%3F$/);
		expect(init.method).toBe("DELETE");
	});

	it.each(["", "{not json"])("POST answers 400 for the unreadable body %j without calling Azure", async (body) => {
		const fetchMock = vi.fn(async () => new Response("", { status: 202 }));
		vi.stubGlobal("fetch", fetchMock);
		const send = (app: ReturnType<typeof appWithPermissions>) =>
			app.request("/elimination-terms", { method: "POST", headers: authJsonHeaders, body }, testEnv());

		const resp = await send(appWithPermissions("/elimination-terms", "post", postEliminationTerms, ["admin"]));
		expect(resp.status).toBe(400);
		expect(await resp.json()).toEqual({ error: "Invalid JSON body" });
		expect((await send(appWithPermissions("/elimination-terms", "post", postEliminationTerms, ["curate"]))).status).toBe(403);
		expect((await send(appWithAuthPayload("/elimination-terms", "post", postEliminationTerms, null))).status).toBe(401);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("POST forwards Azure 400 and does not turn it into an acknowledgement", async () => {
		const payload = { error: "Term is too short" };
		vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(payload), { status: 400 })));
		const app = appWithPermissions("/elimination-terms", "post", postEliminationTerms, ["admin"]);
		const resp = await app.request(
			"/elimination-terms",
			{ method: "POST", headers: authJsonHeaders, body: JSON.stringify({ term: "ab" }) },
			testEnv()
		);

		expect(resp.status).toBe(400);
		expect(await resp.json()).toEqual(payload);
	});
});
