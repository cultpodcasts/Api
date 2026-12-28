import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));
vi.mock("@cfworker/jwt", () => ({ parseJwt: vi.fn() }));

import { parseJwt } from "@cfworker/jwt";
import worker from "../src/index";
import { testEnv } from "./support/honoRoute";

/** Callers on a restricted network are served the MCP route and its protected-resource metadata alone. */

// Numbers reserved for documentation (RFC 5398): no real network.
const LISTED = 64500;
const ALSO_LISTED = 64501;
const OTHER = 64502;
const SECRET = ` ${LISTED}, ${ALSO_LISTED} `;

let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
	vi.mocked(parseJwt).mockReset();
	vi.mocked(parseJwt).mockResolvedValue({ valid: false } as never);
	warn = vi.spyOn(console, "warn").mockImplementation(() => {});
	vi.spyOn(console, "log").mockImplementation(() => {});
	vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

async function send(path: string, options: { asn?: number; secret?: string; method?: string } = {}) {
	const request = new Request(`https://api.test${path}`, { method: options.method ?? "GET" });
	if (options.asn !== undefined) {
		Object.defineProperty(request, "cf", { value: { asn: options.asn } });
	}
	return worker.fetch(request, testEnv({ RESTRICTED_NETWORK_ASNS: options.secret }));
}

const refusals = () => warn.mock.calls.filter((call) => call[0] === "restricted network: request refused");

describe("a listed network", () => {
	it.each([
		[LISTED, "/.well-known/oauth-protected-resource"],
		[LISTED, "/.well-known/oauth-protected-resource/mcp"],
		[ALSO_LISTED, "/.well-known/oauth-protected-resource"],
		[ALSO_LISTED, "/.well-known/oauth-protected-resource/mcp"]
	])("is served the protected-resource metadata (%i %s)", async (asn, path) => {
		const response = await send(path, { asn, secret: SECRET });

		expect(response.status).toBe(200);
		expect(await response.json()).toHaveProperty("authorization_servers");
		expect(refusals()).toEqual([]);
	});

	it("meets the usual sign-in check on /mcp", async () => {
		const response = await send("/mcp", { asn: LISTED, secret: SECRET, method: "POST" });

		expect(response.status).toBe(401);
		expect(response.headers.get("WWW-Authenticate")).toContain("/.well-known/oauth-protected-resource/mcp");
		expect(refusals()).toEqual([]);
	});

	it("can still use a tool on /mcp, whose own calls to the Worker's routes are not refused", async () => {
		const permissions = ["read:mcp", "curate", "curate:supervised"];
		const payload = { gty: "client_credentials", sub: "client@clients", azp: "client", scope: permissions.join(" "), permissions };
		vi.mocked(parseJwt).mockResolvedValue({ valid: true, payload } as never);
		vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ ids: [], results: [], hiddenCount: 0, awaitingReview: [] }))));
		const request = new Request("https://api.test/mcp", {
			method: "POST",
			headers: { "content-type": "application/json", Authorization: "Bearer token" },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "discovery_room", arguments: {} } })
		});
		Object.defineProperty(request, "cf", { value: { asn: LISTED } });
		const session = { idFromName: () => "room", get: () => ({ fetch: async () => new Response("{}") }) };
		const env = testEnv({
			RESTRICTED_NETWORK_ASNS: SECRET,
			DISCOVERY_CURATION_DURABLE_OBJECT: session as never,
			mcpAuditDB: { prepare: () => ({ bind: () => ({ run: async () => ({ meta: { changes: 1 } }) }) }) } as never
		});

		const reply = (await (await worker.fetch(request, env)).json()) as any;

		expect(reply.result.isError).toBe(false);
		expect(refusals()).toEqual([]);
	});

	it.each([
		"/.well-known/oauth-authorization-server",
		"/.well-known/oauth-authorization-server/mcp",
		"/.well-known/oauth-protected-resource/other",
		"/.well-known/openid-configuration",
		"/mcp/.well-known/openid-configuration"
	])("gets a plain 404 for the probe %s", async (path) => {
		const response = await send(path, { asn: LISTED, secret: SECRET });

		expect(response.status).toBe(404);
		expect(await response.text()).toBe("Not Found");
		expect(refusals()).toEqual([["restricted network: request refused", { method: "GET", path, asn: LISTED }]]);
	});

	it.each([
		["GET", "/"],
		["POST", "/search"],
		["GET", "/homepage"],
		["GET", "/docs"],
		["GET", "/openapi.json"],
		["OPTIONS", "/search"],
		["GET", "/mcp/"],
		["GET", "/mcpx"],
		["GET", "/.well-known/security.txt"]
	])("is refused %s %s", async (method, path) => {
		const response = await send(path, { method, asn: LISTED, secret: SECRET });

		expect(response.status).toBe(403);
		expect(refusals()).toEqual([["restricted network: request refused", { method, path, asn: LISTED }]]);
	});

	it("is logged by path, without the query", async () => {
		await send("/search?q=anything", { asn: LISTED, secret: SECRET });

		expect(refusals()[0][1]).toEqual({ method: "GET", path: "/search", asn: LISTED });
	});
});

describe("everyone else", () => {
	it.each([
		["a network that is not listed", { asn: OTHER, secret: SECRET }],
		["no secret", { asn: LISTED }],
		["an empty secret", { asn: LISTED, secret: "" }],
		["a secret with no number in it", { asn: LISTED, secret: " , " }],
		["a request with no network number", { secret: SECRET }]
	])("is unaffected: %s", async (_case, options) => {
		const response = await send("/.well-known/openid-configuration", options);

		// The route does not exist, so this is the router's own 404 and nothing is logged as refused.
		expect(await response.text()).not.toBe("Not Found");
		expect(response.status).toBe(404);
		expect(refusals()).toEqual([]);
	});
});
