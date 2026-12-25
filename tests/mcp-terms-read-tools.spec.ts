import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));
vi.mock("@cfworker/jwt", () => ({ parseJwt: vi.fn() }));

import { parseJwt } from "@cfworker/jwt";
import worker from "../src/index";
import { buildReadToolRequest } from "../src/mcpReadTools";
import { isMcpAudiencePath } from "../src/mcpReadAccess";
import { testEnv } from "./honoTestApp";

/** cultpodcasts/Api#455 (slice of #420): the elimination-terms and known-terms read tools. */

const AUDIENCE = "https://api.test";

const payloads: Record<string, Record<string, unknown>> = {
	"m2m-read": { gty: "client_credentials", sub: "abc@clients", azp: "abc", scope: "read:mcp", permissions: ["read:mcp"] },
	"m2m-admin": { gty: "client_credentials", sub: "xyz@clients", azp: "xyz", scope: "admin", permissions: ["admin"] },
	"person-mcp": { sub: "auth0|jon", azp: "connector", aud: `${AUDIENCE}/mcp`, permissions: ["use:mcp", "admin"] },
	"person-mcp-curate": { sub: "auth0|cur", azp: "connector", aud: `${AUDIENCE}/mcp`, permissions: ["use:mcp", "curate"] },
	"person-api-admin": { sub: "auth0|jon", azp: "web", aud: AUDIENCE, permissions: ["use:mcp", "admin"] }
};

const RULES = {
	language: "en",
	lowerCaseTerms: ["a", "the"],
	knownTerms: [{ literal: "NXIVM", pattern: "\\bnxivm\\b", options: "IgnoreCase" }],
	ignoredSubjects: ["secret-subject"],
	isDefault: false
};

let azure: ReturnType<typeof vi.fn>;

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

beforeEach(() => {
	azure = vi.fn(async (input: unknown) =>
		String(input).includes("elimination-terms") ? json({ terms: ["nasa"] }) : json(RULES)
	);
	vi.stubGlobal("fetch", azure);
	// The token's audience is checked by parseJwt; honour it so a person token only verifies on its own audience.
	vi.mocked(parseJwt).mockReset();
	vi.mocked(parseJwt).mockImplementation((async (token: string, _issuer: string, audience: string) => {
		const payload = payloads[token.replace("Bearer ", "")];
		if (!payload || (payload.aud !== undefined && payload.aud !== audience)) {
			return { valid: false } as never;
		}
		return { valid: true, payload } as never;
	}) as never);
	vi.spyOn(console, "log").mockImplementation(() => {});
	vi.spyOn(console, "warn").mockImplementation(() => {});
	vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const env = () => testEnv({ auth0Audience: AUDIENCE, auth0Issuer: "https://issuer.test/" });

function get(path: string, caller?: string) {
	return worker.fetch(
		new Request(`https://api.test${path}`, { headers: caller ? { Authorization: `Bearer ${caller}` } : {} }),
		env()
	);
}

async function callTool(name: string, args: unknown, caller: string) {
	const resp = await worker.fetch(
		new Request("https://api.test/mcp", {
			method: "POST",
			headers: { "content-type": "application/json", Authorization: `Bearer ${caller}` },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })
		}),
		env()
	);
	return (await resp.json()) as any;
}

const azureCall = () => azure.mock.calls[0] as [URL, RequestInit];

describe("tool: get_elimination_terms", () => {
	it.each(["m2m-read", "person-mcp"])("returns the terms from Azure, forwarding the caller's token (%s)", async (caller) => {
		const body = await callTool("get_elimination_terms", {}, caller);
		expect(body.result.isError).toBe(false);
		expect(JSON.parse(body.result.content[0].text)).toEqual({ terms: ["nasa"] });
		expect(azure).toHaveBeenCalledTimes(1);
		const [url, init] = azureCall();
		expect(String(url)).toBe("https://functions.example/api/elimination-terms");
		expect(init.method).toBe("GET");
		expect(new Headers(init.headers).get("authorization")).toBe(`Bearer ${caller}`);
	});

	it("reports an Azure refusal (before the RPP auth change) as a tool error with its status", async () => {
		azure.mockImplementation(async () => new Response("", { status: 401 }));
		const body = await callTool("get_elimination_terms", {}, "m2m-read");
		expect(body.result.isError).toBe(true);
		expect(body.result.content[0].text).toMatch(/^HTTP 401/);
	});

	it("takes no arguments", () => {
		expect(buildReadToolRequest("get_elimination_terms", { x: 1 }).ok).toBe(false);
	});
});

describe("tool: get_known_terms", () => {
	it.each(["en", "*"])("returns only the known terms of the %s title-casing document", async (language) => {
		const body = await callTool("get_known_terms", { language }, "m2m-read");
		expect(body.result.isError).toBe(false);
		expect(JSON.parse(body.result.content[0].text)).toEqual({
			language: "en",
			knownTerms: RULES.knownTerms,
			isDefault: false
		});
		expect(String(azureCall()[0])).toBe(`https://functions.example/api/title-casing-rules/${language}`);
	});

	it.each([{}, { language: "fr" }, { language: "../x" }, { language: "en", extra: 1 }])(
		"refuses arguments %j without calling Azure",
		async (args) => {
			const body = await callTool("get_known_terms", args, "m2m-read");
			expect(body.result.isError).toBe(true);
			expect(azure).not.toHaveBeenCalled();
		}
	);

	it("never relays the rest of the rules document from an unexpected body", async () => {
		azure.mockImplementation(async () => new Response("<html>secret-subject</html>", { status: 200 }));
		const resp = await get("/mcp-lookups/known-terms/en", "m2m-read");
		expect(resp.status).toBe(502);
		expect(await resp.text()).not.toContain("secret-subject");
	});
});

describe("routes: /mcp-lookups", () => {
	const paths = ["/mcp-lookups/elimination-terms", "/mcp-lookups/known-terms/en"];

	it.each(paths)("%s refuses everyone but the two MCP callers, without calling Azure", async (path) => {
		expect((await get(path)).status).toBe(401);
		expect((await get(path, "m2m-admin")).status).toBe(403);
		expect((await get(path, "person-mcp-curate")).status).toBe(403);
		expect((await get(path, "person-api-admin")).status).toBe(403);
		expect(azure).not.toHaveBeenCalled();
	});

	it.each(paths)("%s answers a person's MCP token and is never cached", async (path) => {
		const resp = await get(path, "person-mcp");
		expect(resp.status).toBe(200);
		expect(resp.headers.get("cache-control")).toBe("no-store");
	});

	it("refuses an unknown known-terms language with 400", async () => {
		expect((await get("/mcp-lookups/known-terms/fr", "m2m-read")).status).toBe(400);
		expect(azure).not.toHaveBeenCalled();
	});

	it("accepts the MCP audience on exactly those paths, not on the admin routes", () => {
		for (const path of paths) expect(isMcpAudiencePath(path)).toBe(true);
		expect(isMcpAudiencePath("/elimination-terms")).toBe(false);
		expect(isMcpAudiencePath("/title-casing-rules/en")).toBe(false);
		expect(isMcpAudiencePath("/mcp-lookups/other")).toBe(false);
	});
});
