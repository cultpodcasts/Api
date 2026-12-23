import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));
vi.mock("@cfworker/jwt", () => ({ parseJwt: vi.fn() }));

import { parseJwt } from "@cfworker/jwt";
import worker from "../src/index";
import type { Env } from "../src/Env";
import { testEnv } from "./support/honoRoute";

/**
 * cultpodcasts/Api#364: POST /mcp refuses any Origin header (no browser client is allowed) and the
 * read:mcp surface is rate limited per Auth0 client through the MCP_RATE_LIMITER binding.
 */

const EPISODE = "5b1f2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const READ_ROUTES = ["/search/lookup/episode/spotify/abc", `/search/docs/${EPISODE}`];

const client = (azp: string) => ({ gty: "client_credentials", sub: `${azp}@clients`, azp, scope: "read:mcp", permissions: ["read:mcp"] });
const payloadFor: Record<string, Record<string, unknown>> = {
	alpha: client("alpha"),
	beta: client("beta"),
	person: { sub: "auth0|person", azp: "web", scope: "read:mcp", permissions: ["read:mcp"] }
};

/** Allows `limit` calls per key, as the binding does within one period. */
function limiter(limit: number) {
	const counts = new Map<string, number>();
	return {
		counts,
		limit: vi.fn(async ({ key }: { key: string }) => {
			const used = counts.get(key) ?? 0;
			if (used >= limit) return { success: false };
			counts.set(key, used + 1);
			return { success: true };
		})
	};
}

function env(rateLimiter?: { limit: unknown }) {
	const search = { fetch: vi.fn(async () => new Response(JSON.stringify({ id: EPISODE }), { status: 200 })) };
	return {
		search,
		env: testEnv({
			SEARCH: search as unknown as Fetcher,
			MCP_RATE_LIMITER: rateLimiter as Env["MCP_RATE_LIMITER"]
		})
	};
}

function mcp(caller: string | null, headers: Record<string, string> = {}, body: unknown = { jsonrpc: "2.0", id: 1, method: "ping" }, method = "POST") {
	const all: Record<string, string> = { "content-type": "application/json", ...headers };
	if (caller) all.Authorization = `Bearer ${caller}`;
	return new Request("https://api.test/mcp", { method, headers: all, body: method === "POST" ? JSON.stringify(body) : undefined });
}

const lookupCall = {
	jsonrpc: "2.0",
	id: 1,
	method: "tools/call",
	params: { name: "lookup_episode_by_service_id", arguments: { service: "spotify", id: "abc" } }
};

const get = (path: string, caller: string) =>
	new Request(`https://api.test${path}`, { headers: { Authorization: `Bearer ${caller}` } });

beforeEach(() => {
	vi.mocked(parseJwt).mockReset();
	vi.mocked(parseJwt).mockImplementation(async (token: string) => {
		const payload = payloadFor[token.replace("Bearer ", "")];
		return (payload ? { valid: true, payload } : { valid: false }) as never;
	});
	vi.spyOn(console, "log").mockImplementation(() => {});
	vi.spyOn(console, "warn").mockImplementation(() => {});
	vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("POST /mcp Origin validation", () => {
	it("serves a request with no Origin header, as a non-browser client sends it", async () => {
		const resp = await worker.fetch(mcp("alpha"), env(limiter(10)).env);
		expect(resp.status).toBe(200);
	});

	it.each(["https://evil.example", "https://cultpodcasts.com", "https://api.test", "null", ""])(
		"refuses Origin %j with 403, even with a valid token, without spending the limit",
		async (origin) => {
			const rate = limiter(10);
			const { env: e, search } = env(rate);
			const resp = await worker.fetch(mcp("alpha", { Origin: origin }, lookupCall), e);
			expect(resp.status).toBe(403);
			expect(search.fetch).not.toHaveBeenCalled();
			expect(rate.limit).not.toHaveBeenCalled();
		}
	);

	it("refuses a foreign Origin before looking at the token, on POST and GET", async () => {
		for (const method of ["POST", "GET"]) {
			const resp = await worker.fetch(mcp(null, { Origin: "https://evil.example" }, undefined, method), env().env);
			expect(resp.status).toBe(403);
		}
		expect(parseJwt).not.toHaveBeenCalled();
	});
});

describe("read:mcp rate limit", () => {
	it("answers 429 with Retry-After once a client is over the limit on /mcp", async () => {
		const e = env(limiter(2)).env;
		expect((await worker.fetch(mcp("alpha"), e)).status).toBe(200);
		expect((await worker.fetch(mcp("alpha"), e)).status).toBe(200);
		const refused = await worker.fetch(mcp("alpha"), e);
		expect(refused.status).toBe(429);
		expect(refused.headers.get("Retry-After")).toBe("60");
	});

	it("counts each client separately", async () => {
		const e = env(limiter(1)).env;
		expect((await worker.fetch(mcp("alpha"), e)).status).toBe(200);
		expect((await worker.fetch(mcp("alpha"), e)).status).toBe(429);
		expect((await worker.fetch(mcp("beta"), e)).status).toBe(200);
	});

	it.each(READ_ROUTES)("limits a direct call to %s, so /mcp cannot be bypassed", async (path) => {
		const { env: e, search } = env(limiter(1));
		expect((await worker.fetch(get(path, "alpha"), e)).status).toBe(200);
		const refused = await worker.fetch(get(path, "alpha"), e);
		expect(refused.status).toBe(429);
		expect(refused.headers.get("Retry-After")).toBe("60");
		expect(search.fetch).toHaveBeenCalledTimes(1);
	});

	it("charges a tool call once to the mcp counter and once to the read counter", async () => {
		const rate = limiter(10);
		const resp = await worker.fetch(mcp("alpha", {}, lookupCall), env(rate).env);
		expect(resp.status).toBe(200);
		expect(Object.fromEntries(rate.counts)).toEqual({ "mcp:alpha": 1, "read:alpha": 1 });
	});

	it("reports a tool call over the read limit as a tool error, without reading search", async () => {
		const rate = limiter(1);
		const { env: e, search } = env(rate);
		expect((await worker.fetch(get(READ_ROUTES[0], "alpha"), e)).status).toBe(200);
		const body = (await (await worker.fetch(mcp("alpha", {}, lookupCall), e)).json()) as any;
		expect(body.result.isError).toBe(true);
		expect(body.result.content[0].text).toContain("HTTP 429");
		expect(search.fetch).toHaveBeenCalledTimes(1);
	});

	it("does not spend the limit on a refused caller", async () => {
		const rate = limiter(10);
		const e = env(rate).env;
		expect((await worker.fetch(mcp(null), e)).status).toBe(401);
		expect((await worker.fetch(mcp("person"), e)).status).toBe(403);
		expect((await worker.fetch(get(READ_ROUTES[0], "person"), e)).status).toBe(403);
		expect(rate.limit).not.toHaveBeenCalled();
	});

	it("keeps serving and logs when the binding is missing or throws", async () => {
		const broken = { limit: vi.fn(async () => { throw new Error("limiter down"); }) };
		expect((await worker.fetch(mcp("alpha"), env(broken).env)).status).toBe(200);
		expect((await worker.fetch(mcp("alpha"), env().env)).status).toBe(200);
		expect(console.error).toHaveBeenCalledTimes(2);
	});
});
