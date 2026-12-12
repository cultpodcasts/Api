import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));
vi.mock("@cfworker/jwt", () => ({ parseJwt: vi.fn() }));

import { parseJwt } from "@cfworker/jwt";
import worker from "../src/index";
import { testEnv } from "./support/honoRoute";

/**
 * A signed-in user without `admin` (Api #354) gets an explanation page for browsers and the
 * existing JSON 403 for API clients. The page itself is public and never echoes the token.
 */
const TOKENS: Record<string, string[]> = {
	"curator-token": ["curate"],
	"admin-token": ["admin"]
};

async function get(path: string, opts: { bearer?: string; accept?: string; cookie?: string } = {}) {
	const headers: Record<string, string> = {};
	if (opts.bearer) headers.authorization = `Bearer ${opts.bearer}`;
	if (opts.accept) headers.accept = opts.accept;
	if (opts.cookie) headers.cookie = opts.cookie;
	return worker.fetch(new Request(`https://api.example${path}`, { headers }), testEnv(), {} as ExecutionContext);
}

beforeEach(() => {
	vi.spyOn(console, "error").mockImplementation(() => {});
	vi.mocked(parseJwt).mockReset();
	vi.mocked(parseJwt).mockImplementation((async (token: string) => {
		const permissions = TOKENS[token];
		return permissions ? { valid: true, payload: { sub: "auth0|jon", permissions } } : { valid: false, reason: "expired" };
	}) as never);
});

describe("docs forbidden page (Api #354)", () => {
	it("redirects a browser without admin to /docs/forbidden", async () => {
		const resp = await get("/docs", { bearer: "curator-token", accept: "text/html" });
		expect(resp.status).toBe(302);
		expect(resp.headers.get("location")).toBe("/docs/forbidden");
	});

	it("keeps the JSON 403 for an API client without admin", async () => {
		const resp = await get("/openapi.json", { bearer: "curator-token", accept: "application/json" });
		expect(resp.status).toBe(403);
		expect(await resp.json()).toEqual({ error: "Forbidden" });
	});

	it("serves the forbidden page without any docs session", async () => {
		const resp = await get("/docs/forbidden", { accept: "text/html" });
		expect(resp.status).toBe(200);
		expect(resp.headers.get("content-type")).toContain("text/html");
		const html = await resp.text();
		expect(html).toContain('href="/docs/logout"');
		expect(html).toContain('href="/docs/login?prompt=login"');
		expect(html).not.toContain("curator-token");
		expect(html).not.toContain("auth0|jon");
		expect(resp.headers.get("cache-control")).toBe("no-store");
		expect(resp.headers.get("x-content-type-options")).toBe("nosniff");
		expect(resp.headers.get("content-security-policy")).toContain("default-src 'none'");
	});

	it("serves the forbidden page to a non-admin bearer without redirecting", async () => {
		const resp = await get("/docs/forbidden", { bearer: "curator-token", accept: "text/html" });
		expect(resp.status).toBe(200);
	});

	it("sends Vary: Accept and no-store on the redirect and the JSON 403", async () => {
		const redirect = await get("/docs", { bearer: "curator-token", accept: "text/html" });
		const json = await get("/docs", { bearer: "curator-token", accept: "application/json" });
		for (const resp of [redirect, json]) {
			expect(resp.headers.get("vary")).toContain("Accept");
			expect(resp.headers.get("cache-control")).toBe("no-store");
		}
	});

	it.each([
		["a missing Accept header", undefined],
		["*/*", "*/*"]
	])("keeps the JSON 403 for %s", async (_name, accept) => {
		const resp = await get("/openapi.json", { bearer: "curator-token", accept });
		expect(resp.status).toBe(403);
		expect(await resp.json()).toEqual({ error: "Forbidden" });
	});

	describe("/docs/auth/callback after a real sign-in", () => {
		const cookie = "openapi_auth_state=s1";
		const callback = (token: string, accept?: string) =>
			get(`/docs/auth/callback?access_token=${token}&state=s1`, { accept, cookie });

		it("redirects a non-admin browser to /docs/forbidden and sets no docs cookie", async () => {
			const resp = await callback("curator-token", "text/html");
			expect(resp.status).toBe(302);
			expect(resp.headers.get("location")).toBe("/docs/forbidden");
			expect(resp.headers.get("set-cookie") ?? "").not.toContain("curator-token");
		});

		it("keeps the JSON 403 for a non-admin API client", async () => {
			const resp = await callback("curator-token", "application/json");
			expect(resp.status).toBe(403);
			expect(await resp.json()).toEqual({ error: "Forbidden" });
		});

		it("lets an admin through to /docs and sets the docs cookie", async () => {
			const resp = await callback("admin-token", "text/html");
			expect(resp.status).toBe(302);
			expect(resp.headers.get("location")).toBe("/docs");
			expect(resp.headers.get("set-cookie") ?? "").toContain("admin-token");
		});
	});

	describe("signing in as another account", () => {
		it("forces Auth0 to prompt when /docs/login?prompt=login", async () => {
			const resp = await get("/docs/login?prompt=login");
			expect(new URL(resp.headers.get("location")!).searchParams.get("prompt")).toBe("login");
		});

		it("ignores an unknown prompt value and omits it by default", async () => {
			const unknown = await get("/docs/login?prompt=none");
			const plain = await get("/docs/login");
			expect(new URL(unknown.headers.get("location")!).searchParams.has("prompt")).toBe(false);
			expect(new URL(plain.headers.get("location")!).searchParams.has("prompt")).toBe(false);
		});

		it("gives a browser a sign-out page that links to a prompting sign-in", async () => {
			const resp = await get("/docs/logout", { accept: "text/html" });
			expect(resp.headers.get("content-type")).toContain("text/html");
			expect(await resp.text()).toContain('href="/docs/login?prompt=login"');
		});

		it("keeps the JSON logout message for API clients", async () => {
			const resp = await get("/docs/logout", { accept: "application/json" });
			expect(await resp.json()).toEqual({ message: "Logged out from docs session" });
		});
	});

	it("does not redirect an admin browser to the forbidden page", async () => {
		const resp = await get("/docs", { bearer: "admin-token", accept: "text/html" });
		expect(resp.status).toBe(200);
		expect(resp.headers.get("location")).toBeNull();
	});
});
