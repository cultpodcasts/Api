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

async function get(path: string, opts: { bearer?: string; accept?: string } = {}) {
	const headers: Record<string, string> = {};
	if (opts.bearer) headers.authorization = `Bearer ${opts.bearer}`;
	if (opts.accept) headers.accept = opts.accept;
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
		expect(html).toContain('href="/docs/login"');
		expect(html).not.toContain("curator-token");
		expect(html).not.toContain("auth0|jon");
	});

	it("does not redirect an admin browser to the forbidden page", async () => {
		const resp = await get("/docs", { bearer: "admin-token", accept: "text/html" });
		expect(resp.headers.get("location")).not.toBe("/docs/forbidden");
	});
});
