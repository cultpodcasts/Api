import { afterEach, describe, expect, it, vi } from "vitest";
import { getXPostQueue } from "../src/xPostOrder";
import { xPostQueueResponseSchema } from "../src/openapiSchemas";
import { appWithAuthPayload, appWithPermissions, authJsonHeaders, testEnv } from "./honoTestApp";

const queue = {
	items: [
		{
			id: "3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b",
			kind: "Episode",
			title: "A title",
			parentName: "A podcast",
			release: "2026-12-23T10:00:00Z",
			reason: "Hero",
			fitsTodaysBudget: true
		}
	]
};

function stubAzure(status: number, body: unknown) {
	const fetchMock = vi.fn(async () => new Response(JSON.stringify(body), { status }));
	vi.stubGlobal("fetch", fetchMock);
	return fetchMock;
}

function get(permissions: string[]) {
	const app = appWithPermissions("/x-post-queue", "get", getXPostQueue, permissions);
	return app.request("/x-post-queue", { headers: authJsonHeaders }, testEnv());
}

describe("x-post-queue (RPP #2034 / #2009, admin only)", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("requires admin: curate and curate:supervised get 403, missing auth 401", async () => {
		const fetchMock = stubAzure(200, queue);
		const unauth = appWithAuthPayload("/x-post-queue", "get", getXPostQueue, null);
		expect((await unauth.request("/x-post-queue", {}, testEnv())).status).toBe(401);
		for (const permissions of [["curate"], ["curate:supervised"], ["submit"]]) {
			expect((await get(permissions)).status).toBe(403);
		}
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("admin GET returns the queue unchanged, in order, with no-store", async () => {
		const fetchMock = stubAzure(200, queue);

		const resp = await get(["admin"]);

		expect(resp.status).toBe(200);
		expect(resp.headers.get("Cache-Control")).toBe("no-store");
		expect(await resp.json()).toEqual(queue);
		const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
		expect(String(url)).toBe("https://functions.example/api/x-post-queue");
		expect(init.method).toBe("GET");
	});

	it("forwards an Azure failure status", async () => {
		stubAzure(500, {});
		expect((await get(["admin"])).status).toBe(500);
	});

	it("documents the RPP response shape", () => {
		expect(xPostQueueResponseSchema.parse(queue)).toEqual(queue);
		expect(xPostQueueResponseSchema.safeParse({ items: [{ ...queue.items[0], reason: "Saved" }] }).success).toBe(false);
	});
});
