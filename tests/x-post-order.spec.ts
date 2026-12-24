import { afterEach, describe, expect, it, vi } from "vitest";
import { xPostOrderResponseSchema } from "../src/openapiSchemas";
import { getXPostOrder, putXPostOrder } from "../src/xPostOrder";
import { appWithAuthPayload, appWithPermissions, authJsonHeaders, testEnv } from "./honoTestApp";

const id = "3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b";
const azureOrder = { items: [{ id, kind: "Film", rank: 0 }], updatedUtc: "2026-12-22T10:00:00Z" };
const putBody = JSON.stringify({ items: [{ id, kind: "Film" }] });

describe("x-post-order (RPP #1990 / #1947, admin only)", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it.each([
		["get", "GET", getXPostOrder, undefined],
		["put", "PUT", putXPostOrder, putBody]
	] as const)("%s requires admin: curate and curate:supervised get 403, missing auth 401", async (_m, method, handler, body) => {
		const fetchMock = vi.fn(async () => new Response("", { status: 202 }));
		vi.stubGlobal("fetch", fetchMock);
		const verb = method.toLowerCase() as "get";
		const unauth = appWithAuthPayload("/x-post-order", verb, handler, null);
		expect((await unauth.request("/x-post-order", { method, headers: { "content-type": "application/json" }, body }, testEnv())).status).toBe(401);
		for (const permissions of [["curate"], ["curate:supervised"], ["submit"]]) {
			const app = appWithPermissions("/x-post-order", verb, handler, permissions);
			expect((await app.request("/x-post-order", { method, headers: authJsonHeaders, body }, testEnv())).status).toBe(403);
		}
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("admin GET returns the stored order with no-store", async () => {
		const fetchMock = vi.fn(async () => new Response(JSON.stringify(azureOrder), { status: 200 }));
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/x-post-order", "get", getXPostOrder, ["admin"]);
		const resp = await app.request("/x-post-order", { method: "GET", headers: authJsonHeaders }, testEnv());

		expect(resp.status).toBe(200);
		expect(resp.headers.get("Cache-Control")).toBe("no-store");
		expect(await resp.json()).toEqual(azureOrder);
		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(String(url)).toMatch(/\/api\/x-post-order$/);
		expect(init.method).toBe("GET");
	});

	it("the published schema accepts a null updatedUtc when no order is stored", () => {
		const none = { items: [], updatedUtc: null };
		expect(xPostOrderResponseSchema.parse(none)).toEqual(none);
	});

	it("admin PUT forwards the body and passes the 202 through with an empty body", async () => {
		const fetchMock = vi.fn(async () => new Response(JSON.stringify(azureOrder), { status: 202 }));
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/x-post-order", "put", putXPostOrder, ["admin"]);
		const resp = await app.request("/x-post-order", { method: "PUT", headers: authJsonHeaders, body: putBody }, testEnv());

		expect(resp.status).toBe(202);
		expect(resp.headers.get("Cache-Control")).toBe("no-store");
		expect(await resp.text()).toBe("");
		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(String(url)).toMatch(/\/api\/x-post-order$/);
		expect(init.method).toBe("PUT");
		expect(JSON.parse(String(init.body))).toEqual({ items: [{ id, kind: "Film" }] });
	});

	it("PUT forwards Azure 400 (ineligible id) and does not turn it into an acknowledgement", async () => {
		const payload = { error: "Item is not eligible" };
		vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(payload), { status: 400 })));
		const app = appWithPermissions("/x-post-order", "put", putXPostOrder, ["admin"]);
		const resp = await app.request("/x-post-order", { method: "PUT", headers: authJsonHeaders, body: putBody }, testEnv());

		expect(resp.status).toBe(400);
		expect(await resp.json()).toEqual(payload);
	});
});
