import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));
vi.mock("@cfworker/jwt", () => ({ parseJwt: vi.fn() }));

import { parseJwt } from "@cfworker/jwt";
import worker from "../src/index";
import { MCP_USE_PERMISSION, mcpReadRefusal } from "../src/mcpReadAccess";
import { testEnv } from "./support/honoRoute";

/**
 * cultpodcasts/Api#416: connector-style sign-in for POST /mcp. A person's token holding use:mcp may call
 * the read tools; the unchanged M2M read:mcp path still works; protected-resource metadata (RFC 9728) names
 * Auth0; a 401 on /mcp points at it via WWW-Authenticate.
 */

const PERSON_USE = { sub: "auth0|jon", azp: "claude", scope: "openid use:mcp", permissions: ["use:mcp"] };
const PERSON_NONE = { sub: "auth0|jon", azp: "claude", scope: "openid", permissions: [] };
const PERSON_READ_ONLY = { sub: "auth0|jon", azp: "claude", scope: "read:mcp", permissions: ["read:mcp"] };
const PERSON_CURATE = { sub: "auth0|c", azp: "web", scope: "admin curate", permissions: ["admin", "curate"] };
const M2M_READ = { gty: "client_credentials", sub: "abc@clients", azp: "abc", scope: "read:mcp", permissions: ["read:mcp"] };
const M2M_USE = { gty: "client_credentials", sub: "abc@clients", azp: "abc", scope: "use:mcp", permissions: ["use:mcp"] };

const payloads: Record<string, Record<string, unknown>> = {
	"person-use": PERSON_USE,
	"person-none": PERSON_NONE,
	"person-read-only": PERSON_READ_ONLY,
	"person-curate": PERSON_CURATE,
	"m2m-read": M2M_READ,
	"m2m-use": M2M_USE
};

function mcp(token: string | null) {
	const headers: Record<string, string> = { "content-type": "application/json" };
	if (token) headers.Authorization = `Bearer ${token}`;
	return new Request("https://api.test/mcp", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
}

beforeEach(() => {
	vi.mocked(parseJwt).mockReset();
	vi.mocked(parseJwt).mockImplementation(async (token: string) =>
		token in payloads ? ({ valid: true, payload: payloads[token] } as never) : ({ valid: false } as never));
	vi.spyOn(console, "log").mockImplementation(() => {});
	vi.spyOn(console, "warn").mockImplementation(() => {});
	vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("POST /mcp person tokens (Api#416)", () => {
	it("allows a person's token carrying use:mcp", async () => {
		const resp = await worker.fetch(mcp("person-use"), testEnv());
		expect(resp.status).toBe(200);
		expect(((await resp.json()) as any).result.tools.length).toBeGreaterThan(0);
	});

	it("refuses a person's token without use:mcp with 403", async () => {
		const resp = await worker.fetch(mcp("person-none"), testEnv());
		expect(resp.status).toBe(403);
	});

	it("still refuses a person's token that only carries read:mcp (the M2M scope) and one with admin/curate", async () => {
		expect((await worker.fetch(mcp("person-read-only"), testEnv())).status).toBe(403);
		expect((await worker.fetch(mcp("person-curate"), testEnv())).status).toBe(403);
	});

	it("keeps the M2M read:mcp path unchanged, and does not let an M2M token in on use:mcp alone", async () => {
		expect((await worker.fetch(mcp("m2m-read"), testEnv())).status).toBe(200);
		expect((await worker.fetch(mcp("m2m-use"), testEnv())).status).toBe(403);
	});

	it("exposes the permission name", () => {
		expect(MCP_USE_PERMISSION).toBe("use:mcp");
		expect(mcpReadRefusal(PERSON_USE as never)).toBeNull();
	});
});

describe("401 on /mcp points at the protected-resource metadata (RFC 9728 s5.1)", () => {
	it("a missing token carries WWW-Authenticate Bearer resource_metadata", async () => {
		const resp = await worker.fetch(mcp(null), testEnv());
		expect(resp.status).toBe(401);
		expect(resp.headers.get("WWW-Authenticate")).toBe('Bearer resource_metadata="https://api.test/.well-known/oauth-protected-resource/mcp"');
	});

	it("an invalid token carries it too, and a 403 does not", async () => {
		const bad = await worker.fetch(mcp("invalid"), testEnv());
		expect(bad.status).toBe(401);
		expect(bad.headers.get("WWW-Authenticate")).toContain("resource_metadata=");
		const forbidden = await worker.fetch(mcp("person-none"), testEnv());
		expect(forbidden.headers.get("WWW-Authenticate")).toBeNull();
	});
});

describe("GET /.well-known/oauth-protected-resource", () => {
	for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) {
		it(`${path} names the Api audience as the resource and Auth0 as the authorization server, unauthenticated`, async () => {
			const resp = await worker.fetch(new Request(`https://api.test${path}`), testEnv());
			expect(resp.status).toBe(200);
			expect(resp.headers.get("content-type")).toContain("application/json");
			expect(await resp.json()).toEqual({
				resource: "https://api.cultpodcasts.com/",
				authorization_servers: ["https://auth.example.com/"],
				scopes_supported: ["use:mcp"],
				bearer_methods_supported: ["header"],
				resource_name: "Cult Podcasts API (read-only MCP tools)"
			});
		});
	}
});

describe("POST /mcp tools/call with a person's token (Api#416)", () => {
	function call(token: string) {
		return new Request("https://api.test/mcp", {
			method: "POST",
			headers: { "content-type": "application/json", Authorization: `Bearer ${token}` },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "lookup_episode_by_service_id", arguments: { service: "spotify", id: "abc" } } })
		});
	}
	const search = () => ({ fetch: vi.fn(async () => new Response(JSON.stringify({ id: "e1", kind: "episode", podcastAppleId: 1 }), { status: 200, headers: { "content-type": "application/json" } })) });

	it("a person with use:mcp runs a read-only tool through the same gate", async () => {
		const s = search();
		const resp = await worker.fetch(call("person-use"), testEnv({ SEARCH: s as unknown as Fetcher }));
		expect(resp.status).toBe(200);
		const body = (await resp.json()) as any;
		expect(body.result.isError).toBeFalsy();
		expect(s.fetch).toHaveBeenCalledTimes(1);
	});

	it("a person without use:mcp is refused on tools/call and nothing is read", async () => {
		const s = search();
		const resp = await worker.fetch(call("person-none"), testEnv({ SEARCH: s as unknown as Fetcher }));
		expect(resp.status).toBe(403);
		expect(s.fetch).not.toHaveBeenCalled();
	});
});

describe("metadata authorization server matches the Auth0 issuer exactly", () => {
	it("keeps exactly one trailing slash (Auth0's openid-configuration issuer ends with a slash) whether or not the config has it", async () => {
		const { mcpProtectedResourceMetadata } = await import("../src/mcpProtectedResource");
		expect(mcpProtectedResourceMetadata("https://t.auth0.com/", "a").authorization_servers).toEqual(["https://t.auth0.com/"]);
		expect(mcpProtectedResourceMetadata("https://t.auth0.com", "a").authorization_servers).toEqual(["https://t.auth0.com/"]);
	});
});
