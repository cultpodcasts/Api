import { afterEach, describe, expect, it, vi } from "vitest";
import {
	dismissDiscoveryIdentityHold,
	getDiscoveryIdentityHolds,
	resolveDiscoveryIdentityHold
} from "../src/discoveryIdentityHolds";
import {
	discoveryIdentityHoldResolveRequestSchema,
	discoveryIdentityHoldsResponseSchema
} from "../src/openapiSchemas";
import { appWithPermissions, authJsonHeaders, testEnv } from "./honoTestApp";

const holdId = "b6f1c2d4-0000-4000-8000-000000000001";
const podcastId = "c7a2d3e5-0000-4000-8000-000000000002";
const azureBase = "https://functions.example/api/DiscoveryCuration";

const holdsBody = {
	count: 1,
	holds: [
		{
			id: holdId,
			discoveryResultsDocumentId: "d8b3e4f6-0000-4000-8000-000000000003",
			createdUtc: "2026-12-17T10:00:00Z",
			videoId: "abc123",
			videoUrl: "https://www.youtube.com/watch?v=abc123",
			title: "Episode title",
			thumbnailUrl: "https://i.ytimg.com/vi/abc123/hq720.jpg",
			channelId: "UCRK4_2FGAAmajCaB8ZefJHw",
			channelTitle: "Shared channel",
			candidates: [{ podcastId, name: "Podcast A" }, { podcastId: "e9c4f5a7-0000-4000-8000-000000000004" }],
			preselectedPodcastId: podcastId
		}
	]
};

function holdsApp(permissions: string[]) {
	return appWithPermissions("/discovery-curation/holds", "get", getDiscoveryIdentityHolds, permissions);
}
function resolveApp(permissions: string[]) {
	return appWithPermissions("/discovery-curation/holds/:id/resolve", "post", resolveDiscoveryIdentityHold, permissions);
}
function dismissApp(permissions: string[]) {
	return appWithPermissions("/discovery-curation/holds/:id/dismiss", "post", dismissDiscoveryIdentityHold, permissions);
}
const post = (body?: string): RequestInit => ({ method: "POST", headers: authJsonHeaders, ...(body === undefined ? {} : { body }) });

describe("discovery identity holds proxy", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	describe("GET /discovery-curation/holds", () => {
		it("forwards the open-holds read model verbatim from GET DiscoveryCuration/holds, uncached", async () => {
			const fetchMock = vi.fn(async () => new Response(JSON.stringify(holdsBody), { status: 200 }));
			vi.stubGlobal("fetch", fetchMock);

			const resp = await holdsApp(["curate"]).request(
				"/discovery-curation/holds",
				{ headers: authJsonHeaders },
				testEnv()
			);

			expect(resp.status).toBe(200);
			expect(await resp.json()).toEqual(holdsBody);
			expect(String(fetchMock.mock.calls[0][0])).toBe(`${azureBase}/holds`);
			expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe("GET");
			expect(resp.headers.get("Cache-Control") ?? "").not.toMatch(/max-age=[1-9]/);
		});

		it("the forwarded read model satisfies the published response schema, with no holds an empty list", () => {
			expect(discoveryIdentityHoldsResponseSchema.parse(holdsBody)).toEqual(holdsBody);
			expect(discoveryIdentityHoldsResponseSchema.parse({ count: 0, holds: [] })).toEqual({ count: 0, holds: [] });
			expect(() => discoveryIdentityHoldsResponseSchema.parse({ count: 1, holds: [{ id: "not-a-guid" }] })).toThrow();
		});

		it("requires curate: a caller without it is refused before Azure is called", async () => {
			const fetchMock = vi.fn();
			vi.stubGlobal("fetch", fetchMock);

			const resp = await holdsApp(["submit"]).request(
				"/discovery-curation/holds",
				{ headers: authJsonHeaders },
				testEnv()
			);

			expect(resp.status).toBe(403);
			expect(fetchMock).not.toHaveBeenCalled();
		});

		it.each([400, 403, 404])("passes Azure %i through", async (status) => {
			vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: `e${status}` }), { status })));

			const resp = await holdsApp(["curate"]).request("/discovery-curation/holds", { headers: authJsonHeaders }, testEnv());

			expect(resp.status).toBe(status);
			expect(await resp.json()).toEqual({ error: `e${status}` });
		});

		it("maps an unexpected Azure 500 to a Worker 500 (reads do not forward it)", async () => {
			vi.stubGlobal("fetch", vi.fn(async () => new Response("boom", { status: 500 })));

			const resp = await holdsApp(["curate"]).request("/discovery-curation/holds", { headers: authJsonHeaders }, testEnv());

			expect(resp.status).toBe(500);
		});
	});

	describe("POST /discovery-curation/holds/:id/resolve", () => {
		it("forwards the { podcastId } body verbatim to the Azure resolve route and answers an empty 202", async () => {
			const fetchMock = vi.fn(async () => new Response(JSON.stringify({ status: "Accepted" }), { status: 202 }));
			vi.stubGlobal("fetch", fetchMock);
			const body = JSON.stringify({ podcastId });

			const resp = await resolveApp(["curate"]).request(`/discovery-curation/holds/${holdId}/resolve`, post(body), testEnv());

			expect(resp.status).toBe(202);
			expect(await resp.text()).toBe("");
			expect(String(fetchMock.mock.calls[0][0])).toBe(`${azureBase}/holds/${holdId}/resolve`);
			const init = fetchMock.mock.calls[0][1] as RequestInit;
			expect(init.method).toBe("POST");
			expect(init.body).toBe(body);
		});

		it("the request body satisfies the published request schema and a non-guid podcastId does not", () => {
			expect(discoveryIdentityHoldResolveRequestSchema.parse({ podcastId })).toEqual({ podcastId });
			expect(() => discoveryIdentityHoldResolveRequestSchema.parse({ podcastId: "nope" })).toThrow();
		});

		it("requires curate: a caller without it is refused before Azure is called", async () => {
			const fetchMock = vi.fn();
			vi.stubGlobal("fetch", fetchMock);

			const resp = await resolveApp(["submit"]).request(
				`/discovery-curation/holds/${holdId}/resolve`,
				post(JSON.stringify({ podcastId })),
				testEnv()
			);

			expect(resp.status).toBe(403);
			expect(fetchMock).not.toHaveBeenCalled();
		});

		it("a caller who holds curate and curate:supervised reaches Azure, and Azure's 403 (a supervisor must resolve) is forwarded unchanged", async () => {
			const refusal = { error: "A supervised curator cannot resolve a hold; a supervisor must." };
			const fetchMock = vi.fn(async () => new Response(JSON.stringify(refusal), { status: 403 }));
			vi.stubGlobal("fetch", fetchMock);

			const resp = await resolveApp(["curate", "curate:supervised"]).request(
				`/discovery-curation/holds/${holdId}/resolve`,
				post(JSON.stringify({ podcastId })),
				testEnv()
			);

			expect(fetchMock).toHaveBeenCalledOnce();
			expect(resp.status).toBe(403);
			expect(await resp.json()).toEqual(refusal);
		});

		it.each([400, 404, 409, 500])("passes Azure %i and its body through, not a Worker 500", async (status) => {
			vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: `e${status}` }), { status })));

			const resp = await resolveApp(["curate"]).request(
				`/discovery-curation/holds/${holdId}/resolve`,
				post(JSON.stringify({ podcastId })),
				testEnv()
			);

			expect(resp.status).toBe(status);
			expect(await resp.json()).toEqual({ error: `e${status}` });
		});
	});

	describe("POST /discovery-curation/holds/:id/dismiss", () => {
		it("posts to the Azure dismiss route with no body and answers an empty 202", async () => {
			const fetchMock = vi.fn(async () => new Response(JSON.stringify({ status: "Accepted" }), { status: 202 }));
			vi.stubGlobal("fetch", fetchMock);

			const resp = await dismissApp(["curate"]).request(`/discovery-curation/holds/${holdId}/dismiss`, post(), testEnv());

			expect(resp.status).toBe(202);
			expect(await resp.text()).toBe("");
			expect(String(fetchMock.mock.calls[0][0])).toBe(`${azureBase}/holds/${holdId}/dismiss`);
			expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe("POST");
		});

		it("requires curate: a caller without it is refused before Azure is called", async () => {
			const fetchMock = vi.fn();
			vi.stubGlobal("fetch", fetchMock);

			const resp = await dismissApp(["curate:supervised"]).request(`/discovery-curation/holds/${holdId}/dismiss`, post(), testEnv());

			expect(resp.status).toBe(403);
			expect(fetchMock).not.toHaveBeenCalled();
		});

		it("a supervised curator who also holds curate may dismiss (only resolve is refused, by Azure)", async () => {
			const fetchMock = vi.fn(async () => new Response("", { status: 202 }));
			vi.stubGlobal("fetch", fetchMock);

			const resp = await dismissApp(["curate", "curate:supervised"]).request(
				`/discovery-curation/holds/${holdId}/dismiss`,
				post(),
				testEnv()
			);

			expect(resp.status).toBe(202);
			expect(fetchMock).toHaveBeenCalledOnce();
		});

		it.each([400, 403, 404, 409, 500])("passes Azure %i and its body through, not a Worker 500", async (status) => {
			vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: `e${status}` }), { status })));

			const resp = await dismissApp(["curate"]).request(`/discovery-curation/holds/${holdId}/dismiss`, post(), testEnv());

			expect(resp.status).toBe(status);
			expect(await resp.json()).toEqual({ error: `e${status}` });
		});
	});
});
