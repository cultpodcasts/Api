import { afterEach, describe, expect, it, vi } from "vitest";
import type { Auth0JwtPayload } from "../src/Auth0JwtPayload";
import { Endpoint } from "../src/Endpoint";
import { getEndpoint } from "../src/endpoints";
import { submit } from "../src/submit";
import { streamMetaKvKey } from "../src/submitPrepareMeta";
import { appWithAuthPayload, appWithPermissions, authJsonHeaders, testEnv } from "./honoTestApp";

const submissionsCreate = vi.hoisted(() => vi.fn());

vi.mock("@prisma/client", () => ({
	PrismaClient: class {
		submissions = { create: submissionsCreate };
	},
	Prisma: {
		PrismaClientKnownRequestError: class extends Error {
			code = "";
		}
	}
}));

vi.mock("@prisma/adapter-d1", () => ({
	PrismaD1: class {}
}));

const conflictIds = [
	"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
	"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
];

describe("submit", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
		submissionsCreate.mockReset();
	});

	it("returns Azure 409 UUID list and does not D1-queue as Submitted", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response(JSON.stringify(conflictIds), { status: 409 }))
		);
		const app = appWithPermissions("/submit", "post", submit, ["curate", "submit"]);

		const resp = await app.request(
			"/submit",
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({ url: "https://example.com/episode" })
			},
			testEnv()
		);

		expect(resp.status).toBe(409);
		expect(await resp.json()).toEqual(conflictIds);
		expect(submissionsCreate).not.toHaveBeenCalled();
	});

	it("returns Azure 409 for attach-by-name with url and flushes submit.azure_client_error", async () => {
		const env = testEnv();
		const fetchMock = vi.fn(
			async () => new Response(JSON.stringify(conflictIds), { status: 409 })
		);
		vi.stubGlobal("fetch", fetchMock);
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
		const app = appWithPermissions("/submit", "post", submit, ["curate", "submit"]);

		const resp = await app.request(
			"/submit",
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({
					url: "https://example.com/episode",
					podcastName: "Shared Show Name"
				})
			},
			env
		);

		expect(resp.status).toBe(409);
		expect(await resp.json()).toEqual(conflictIds);
		expect(submissionsCreate).not.toHaveBeenCalled();
		expect(fetchMock).toHaveBeenCalledOnce();
		expect(String(fetchMock.mock.calls[0]?.[0])).toBe(getEndpoint(Endpoint.submit, env).toString());
		expect(warnSpy).toHaveBeenCalledWith(
			expect.objectContaining({
				event: "submit.azure_client_error",
				status: 409
			})
		);
	});

	it("proxies Azure 409 when submit is granted via OAuth scope only", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response(JSON.stringify(conflictIds), { status: 409 }))
		);
		const app = appWithAuthPayload("/submit", "post", submit, {
			scope: "openid curate submit",
			azp: "m2m"
		} as Auth0JwtPayload);

		const resp = await app.request(
			"/submit",
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({
					url: "https://example.com/episode",
					podcastName: "Shared Show Name"
				})
			},
			testEnv()
		);

		expect(resp.status).toBe(409);
		expect(await resp.json()).toEqual(conflictIds);
		expect(submissionsCreate).not.toHaveBeenCalled();
	});

	it("returns Azure 404 body and does not D1-queue as Submitted", async () => {
		const notFound = { message: "Podcast not found" };
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response(JSON.stringify(notFound), { status: 404 }))
		);
		const app = appWithPermissions("/submit", "post", submit, ["curate", "submit"]);

		const resp = await app.request(
			"/submit",
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({ url: "https://example.com/episode" })
			},
			testEnv()
		);

		expect(resp.status).toBe(404);
		expect(await resp.json()).toEqual(notFound);
		expect(submissionsCreate).not.toHaveBeenCalled();
	});

	it("returns Azure 400 for binding/missing Url and does not D1-queue", async () => {
		const azureBody = { error: "Required property 'Url' not found in JSON. Path ''." };
		const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response(JSON.stringify(azureBody), { status: 400 }))
		);
		const app = appWithPermissions("/submit", "post", submit, ["curate", "submit"]);

		const resp = await app.request(
			"/submit",
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({ url: "https://example.com/episode" })
			},
			testEnv()
		);

		expect(resp.status).toBe(400);
		expect(await resp.json()).toEqual(azureBody);
		expect(submissionsCreate).not.toHaveBeenCalled();
		expect(warnSpy).toHaveBeenCalledWith(
			expect.objectContaining({
				event: "submit.azure_client_error",
				status: 400
			})
		);
	});

	it("returns Azure 400 for name-only submit when Url is required and does not D1-queue", async () => {
		const fetchMock = vi.fn(
			async () => new Response("Required property 'Url' not found in JSON.", { status: 400 })
		);
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/submit", "post", submit, ["curate", "submit"]);

		const resp = await app.request(
			"/submit",
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({ podcastName: "Shared Show Name" })
			},
			testEnv()
		);

		expect(resp.status).toBe(400);
		expect(await resp.text()).toContain("Url");
		expect(fetchMock).toHaveBeenCalledOnce();
		expect(submissionsCreate).not.toHaveBeenCalled();
	});

	it("does not retry Isolated Azure 500 even when a second call would succeed", async () => {
		const fetchMock = vi.fn()
			.mockResolvedValueOnce(new Response("upstream failure", { status: 500 }))
			.mockResolvedValueOnce(new Response(JSON.stringify({ message: "ok" }), { status: 200 }));
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/submit", "post", submit, ["curate"]);

		const resp = await app.request(
			"/submit",
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({
					url: "https://example.com/episode",
					podcastId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
					podcastName: "Example Show"
				})
			},
			testEnv()
		);

		expect(resp.status).toBe(500);
		expect(await resp.json()).toEqual({ error: "Error" });
		expect(fetchMock).toHaveBeenCalledOnce();
		expect(submissionsCreate).not.toHaveBeenCalled();
	});

	it("returns Worker 500 for authenticated URL-only submit when Azure returns 500 and does not D1-queue", async () => {
		const fetchMock = vi.fn(async () => new Response("upstream failure", { status: 500 }));
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/submit", "post", submit, ["curate"]);

		const resp = await app.request(
			"/submit",
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({ url: "https://example.com/episode" })
			},
			testEnv()
		);

		expect(resp.status).toBe(500);
		expect(await resp.json()).toEqual({ error: "Error" });
		expect(fetchMock).toHaveBeenCalledOnce();
		expect(submissionsCreate).not.toHaveBeenCalled();
	});

	it("returns Azure 422 once and does not D1-queue or retry", async () => {
		const disposition = { error: "RequiresCurator" };
		const fetchMock = vi.fn(
			async () => new Response(JSON.stringify(disposition), { status: 422 })
		);
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/submit", "post", submit, ["submit"]);

		const resp = await app.request(
			"/submit",
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({ url: "https://example.com/episode" })
			},
			testEnv()
		);

		expect(resp.status).toBe(422);
		expect(await resp.json()).toEqual(disposition);
		expect(fetchMock).toHaveBeenCalledOnce();
		expect(submissionsCreate).not.toHaveBeenCalled();
	});

	it("retries Azure once after gateway 502 and does not D1-queue when the retry succeeds", async () => {
		const fetchMock = vi.fn()
			.mockResolvedValueOnce(new Response("bad gateway", { status: 502 }))
			.mockResolvedValueOnce(new Response(JSON.stringify({ message: "ok" }), { status: 200 }));
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/submit", "post", submit, ["curate"]);

		const resp = await app.request(
			"/submit",
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({ url: "https://example.com/episode" })
			},
			testEnv()
		);

		expect(resp.status).toBe(200);
		expect(resp.headers.get("X-Origin")).toBe("true");
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(submissionsCreate).not.toHaveBeenCalled();
	});

	it.each([502, 503] as const)(
		"retries upstream %s once and does not D1-queue when the gateway error persists",
		async (status) => {
			const fetchMock = vi.fn(async () => new Response("bad gateway", { status }));
			vi.stubGlobal("fetch", fetchMock);
			const app = appWithPermissions("/submit", "post", submit, ["submit"]);

			const resp = await app.request(
				"/submit",
				{
					method: "POST",
					headers: authJsonHeaders,
					body: JSON.stringify({ url: "https://example.com/episode" })
				},
				testEnv()
			);

			expect(resp.status).toBe(500);
			expect(await resp.json()).toEqual({ error: "Error" });
			expect(fetchMock).toHaveBeenCalledTimes(2);
			expect(submissionsCreate).not.toHaveBeenCalled();
		}
	);

	const submitPost = (app: ReturnType<typeof appWithPermissions>) =>
		app.request(
			"/submit",
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({ url: "https://example.com/episode" })
			},
			testEnv()
		);

	it("forwards a 503 whose JSON body has retryable true with status and body unchanged, without a gateway retry", async () => {
		const refusal = { message: "Name-redirect check unavailable, retry shortly.", retryable: true };
		const fetchMock = vi.fn(
			async () => new Response(JSON.stringify(refusal), { status: 503, headers: { "Content-Type": "application/json" } })
		);
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/submit", "post", submit, ["curate"]);

		const resp = await submitPost(app);

		expect(resp.status).toBe(503);
		expect(await resp.json()).toEqual(refusal);
		expect(fetchMock).toHaveBeenCalledOnce();
		expect(submissionsCreate).not.toHaveBeenCalled();
	});

	it("forwards a 503 retryable refusal that carries extra fields unchanged", async () => {
		const refusal = { message: "m", retryable: true, detail: { a: 1 } };
		vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(refusal), { status: 503 })));
		const app = appWithPermissions("/submit", "post", submit, ["submit"]);

		const resp = await submitPost(app);

		expect(resp.status).toBe(503);
		expect(await resp.json()).toEqual(refusal);
	});

	it.each([
		["retryable false", JSON.stringify({ message: "x", retryable: false })],
		["retryable missing", JSON.stringify({ message: "x" })],
		["retryable the string true", JSON.stringify({ message: "x", retryable: "true" })],
		["a JSON array", JSON.stringify([{ retryable: true }])],
		["a JSON null", "null"],
		["HTML", "<html><body>Service Unavailable</body></html>"],
		["an empty body", ""],
		["truncated JSON", "{\"retryable\": tr"]
	])("keeps the one-shot retry then Worker 500 for a 503 with %s", async (_name, body) => {
		const fetchMock = vi.fn(async () => new Response(body, { status: 503 }));
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/submit", "post", submit, ["curate"]);

		const resp = await submitPost(app);

		expect(resp.status).toBe(500);
		expect(await resp.json()).toEqual({ error: "Error" });
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(submissionsCreate).not.toHaveBeenCalled();
	});

	it("does not forward an oversized 503 body even when it says retryable true", async () => {
		const huge = JSON.stringify({ retryable: true, pad: "x".repeat(40_000) });
		const fetchMock = vi.fn(async () => new Response(huge, { status: 503 }));
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/submit", "post", submit, ["curate"]);

		const resp = await submitPost(app);

		expect(resp.status).toBe(500);
		expect(await resp.json()).toEqual({ error: "Error" });
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it("does not forward a 503 retryable body whose declared Content-Length is over the cap, even when the actual body is small", async () => {
		const fetchMock = vi.fn(
			async () =>
				new Response(JSON.stringify({ retryable: true }), {
					status: 503,
					headers: { "Content-Length": "100000" }
				})
		);
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/submit", "post", submit, ["curate"]);

		const resp = await submitPost(app);

		expect(resp.status).toBe(500);
		expect(await resp.json()).toEqual({ error: "Error" });
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it("does not forward a multi-chunk 503 stream over the cap with no Content-Length, and cancels the stream", async () => {
		const cancelled = vi.fn();
		const makeStream = () => {
			let sent = 0;
			return new ReadableStream<Uint8Array>({
				pull(controller) {
					if (sent === 0) {
						controller.enqueue(new TextEncoder().encode('{"retryable":true,"pad":"'));
					} else {
						controller.enqueue(new TextEncoder().encode("x".repeat(6000)));
					}
					sent++;
					if (sent > 50) {
						controller.close();
					}
				},
				cancel: cancelled
			});
		};
		const fetchMock = vi.fn(async () => new Response(makeStream(), { status: 503 }));
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/submit", "post", submit, ["curate"]);

		const resp = await submitPost(app);

		expect(resp.status).toBe(500);
		expect(await resp.json()).toEqual({ error: "Error" });
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(cancelled).toHaveBeenCalledTimes(2);
	});

	it("labels a forwarded retryable 503 as application/json whatever Content-Type the upstream sent", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response(JSON.stringify({ retryable: true }), { status: 503, headers: { "Content-Type": "text/html" } }))
		);
		const app = appWithPermissions("/submit", "post", submit, ["curate"]);

		const resp = await submitPost(app);

		expect(resp.status).toBe(503);
		expect(resp.headers.get("Content-Type")).toContain("application/json");
	});

	it("does not forward a retryable true body on a 502 (only 503 is forwarded)", async () => {
		const fetchMock = vi.fn(async () => new Response(JSON.stringify({ retryable: true }), { status: 502 }));
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/submit", "post", submit, ["curate"]);

		const resp = await submitPost(app);

		expect(resp.status).toBe(500);
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it("retries a bare 503 once and forwards the retry when it is a retryable refusal", async () => {
		const refusal = { message: "retry shortly", retryable: true };
		const fetchMock = vi.fn()
			.mockResolvedValueOnce(new Response("bad gateway", { status: 503 }))
			.mockResolvedValueOnce(new Response(JSON.stringify(refusal), { status: 503 }));
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/submit", "post", submit, ["curate"]);

		const resp = await submitPost(app);

		expect(resp.status).toBe(503);
		expect(await resp.json()).toEqual(refusal);
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it("still forwards the redirect-refusal 409 body unchanged and does not retry it", async () => {
		const refusal = { message: "name is a redirect", retryable: false, redirectKey: "old", redirectTarget: "new" };
		const fetchMock = vi.fn(async () => new Response(JSON.stringify(refusal), { status: 409 }));
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/submit", "post", submit, ["curate"]);

		const resp = await submitPost(app);

		expect(resp.status).toBe(409);
		expect(await resp.json()).toEqual(refusal);
		expect(fetchMock).toHaveBeenCalledOnce();
	});

	it("retries a thrown fetch once and does not D1-queue when the retry succeeds", async () => {
		const fetchMock = vi.fn()
			.mockRejectedValueOnce(new TypeError("network"))
			.mockResolvedValueOnce(new Response(JSON.stringify({ message: "ok" }), { status: 200 }));
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/submit", "post", submit, ["curate", "submit"]);

		const resp = await app.request(
			"/submit",
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({ url: "https://example.com/episode" })
			},
			testEnv()
		);

		expect(resp.status).toBe(200);
		expect(resp.headers.get("X-Origin")).toBe("true");
		expect(fetchMock).toHaveBeenCalledTimes(2);
		expect(submissionsCreate).not.toHaveBeenCalled();
	});

	it("returns 403 for podcastName attach when authenticated without submit or curate", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/submit", "post", submit, ["admin"]);

		const resp = await app.request(
			"/submit",
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({ podcastName: "Example Show" })
			},
			testEnv()
		);

		expect(resp.status).toBe(403);
		expect(await resp.json()).toEqual({ error: "Forbidden" });
		expect(fetchMock).not.toHaveBeenCalled();
		expect(submissionsCreate).not.toHaveBeenCalled();
	});

	it("does not D1-queue attach-by-id as Submitted when the caller is unauthenticated", async () => {
		submissionsCreate.mockResolvedValue({});
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithAuthPayload("/submit", "post", submit, null);

		const resp = await app.request(
			"/submit",
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					url: "https://example.com/episode",
					podcastId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
					podcastName: "Example Show"
				})
			},
			testEnv()
		);

		expect(resp.status).toBe(401);
		expect(await resp.json()).toEqual({ error: "Unauthorised" });
		expect(fetchMock).not.toHaveBeenCalled();
		expect(submissionsCreate).not.toHaveBeenCalled();
	});

	it("D1-queues when the caller is unauthenticated", async () => {
		submissionsCreate.mockResolvedValue({});
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithAuthPayload("/submit", "post", submit, null);

		const resp = await app.request(
			"/submit",
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ url: "https://example.com/episode" })
			},
			testEnv()
		);

		expect(resp.status).toBe(200);
		expect(await resp.json()).toEqual({ success: "Submitted" });
		expect(fetchMock).not.toHaveBeenCalled();
		expect(submissionsCreate).toHaveBeenCalledOnce();
	});

	it("fetches Azure SubmitUrl when the caller has submit permission only", async () => {
		const env = testEnv();
		const fetchMock = vi.fn(
			async () => new Response(JSON.stringify(conflictIds), { status: 409 })
		);
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/submit", "post", submit, ["submit"]);

		const resp = await app.request(
			"/submit",
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({ url: "https://example.com/episode" })
			},
			env
		);

		expect(resp.status).toBe(409);
		expect(await resp.json()).toEqual(conflictIds);
		expect(fetchMock).toHaveBeenCalledOnce();
		expect(String(fetchMock.mock.calls[0]?.[0])).toBe(getEndpoint(Endpoint.submit, env).toString());
		expect(submissionsCreate).not.toHaveBeenCalled();
	});

	it("fetches Azure SubmitUrl when Curator has curate permission only", async () => {
		const env = testEnv();
		const fetchMock = vi.fn(
			async () => new Response(JSON.stringify(conflictIds), { status: 409 })
		);
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/submit", "post", submit, ["curate"]);

		const resp = await app.request(
			"/submit",
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({ url: "https://example.com/episode" })
			},
			env
		);

		expect(resp.status).toBe(409);
		expect(await resp.json()).toEqual(conflictIds);
		expect(fetchMock).toHaveBeenCalledOnce();
		expect(String(fetchMock.mock.calls[0]?.[0])).toBe(getEndpoint(Endpoint.submit, env).toString());
		expect(submissionsCreate).not.toHaveBeenCalled();
	});

	it("returns Azure 200 with X-Origin and does not write D1", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response(JSON.stringify({ message: "ok" }), { status: 200 }))
		);
		const app = appWithPermissions("/submit", "post", submit, ["curate", "submit"]);

		const resp = await app.request(
			"/submit",
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({ url: "https://example.com/episode" })
			},
			testEnv()
		);

		expect(resp.status).toBe(200);
		expect(resp.headers.get("X-Origin")).toBe("true");
		expect(submissionsCreate).not.toHaveBeenCalled();
	});
});

describe("submit prefetchedMeta madeAsFilm", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	const url = "https://iview.abc.net.au/video/SYNTHETIC0001";

	function captureAzureBody(bodies: Array<Record<string, unknown>>) {
		return vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
			bodies.push(JSON.parse(String(init?.body ?? "{}")));
			return new Response(JSON.stringify({ success: true }), { status: 200 });
		});
	}

	it("injects a cached film's madeAsFilm=true into the Azure submit body", async () => {
		const get = vi.fn(async () => ({
			service: "abcIview",
			podcastName: null,
			title: "Synthetic Film",
			description: "Synthetic description",
			madeAsFilm: true
		}));
		const env = testEnv({
			StreamMeta: { get, put: vi.fn() } as unknown as KVNamespace
		});
		const bodies: Array<Record<string, unknown>> = [];
		vi.stubGlobal("fetch", captureAzureBody(bodies));
		const app = appWithPermissions("/submit", "post", submit, ["submit"]);

		const resp = await app.request(
			"/submit",
			{ method: "POST", headers: authJsonHeaders, body: JSON.stringify({ url }) },
			env
		);

		expect(resp.status).toBe(200);
		expect(get).toHaveBeenCalledWith(streamMetaKvKey(url), "json");
		expect(bodies[0]?.prefetchedMeta).toEqual({
			title: "Synthetic Film",
			description: "Synthetic description",
			madeAsFilm: true
		});
	});

	it("treats a v2 entry without a boolean madeAsFilm as a cache miss and lets Azure fetch the page", async () => {
		const get = vi.fn(async () => ({
			service: "abcIview",
			podcastName: null,
			title: "Synthetic Film",
			description: "Synthetic description"
		}));
		const env = testEnv({
			StreamMeta: { get, put: vi.fn() } as unknown as KVNamespace
		});
		const bodies: Array<Record<string, unknown>> = [];
		vi.stubGlobal("fetch", captureAzureBody(bodies));
		const app = appWithPermissions("/submit", "post", submit, ["submit"]);

		const resp = await app.request(
			"/submit",
			{ method: "POST", headers: authJsonHeaders, body: JSON.stringify({ url }) },
			env
		);

		expect(resp.status).toBe(200);
		expect(get).toHaveBeenCalledWith(streamMetaKvKey(url), "json");
		expect(bodies).toHaveLength(1);
		expect(bodies[0]).not.toHaveProperty("prefetchedMeta");
	});

	it("strips a client-supplied prefetchedMeta.madeAsFilm when nothing is cached", async () => {
		const env = testEnv({
			StreamMeta: { get: vi.fn(async () => null), put: vi.fn() } as unknown as KVNamespace
		});
		const bodies: Array<Record<string, unknown>> = [];
		vi.stubGlobal("fetch", captureAzureBody(bodies));
		const app = appWithPermissions("/submit", "post", submit, ["submit"]);

		const resp = await app.request(
			"/submit",
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({
					url,
					prefetchedMeta: { title: "client", description: "client", madeAsFilm: true }
				})
			},
			env
		);

		expect(resp.status).toBe(200);
		expect(bodies[0]).not.toHaveProperty("prefetchedMeta");
	});
});
