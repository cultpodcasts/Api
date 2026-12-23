import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));
vi.mock("@cfworker/jwt", () => ({ parseJwt: vi.fn() }));

import { parseJwt } from "@cfworker/jwt";
import worker from "../src/index";
import { MCP_PERSON_ALLOWED_ROLES, MCP_USE_PERMISSION, mcpAudience, mcpReadRefusal } from "../src/mcpReadAccess";
import { testEnv } from "./support/honoRoute";

/**
 * cultpodcasts/Api#416: connector-style sign-in for POST /mcp. A person's token holding use:mcp may call
 * the read tools; the unchanged M2M read:mcp path still works; protected-resource metadata (RFC 9728) names
 * Auth0; a 401 on /mcp points at it via WWW-Authenticate.
 */

const MCP_AUD = "https://api.cultpodcasts.com/mcp";
const API_AUD = "https://api.cultpodcasts.com/";
// Auth0 issues aud as [audience, userinfo] when openid is requested: the real-world shape.
const PERSON_ADMIN_USE = { sub: "auth0|jon", azp: "claude", aud: [MCP_AUD, "https://auth.example.com/userinfo"], scope: "openid use:mcp admin", permissions: ["use:mcp", "admin"] };
const PERSON_USE_NO_ROLE = { sub: "auth0|jon", azp: "claude", aud: MCP_AUD, scope: "openid use:mcp", permissions: ["use:mcp"] };
const PERSON_ROLE_NO_USE = { sub: "auth0|jon", azp: "claude", aud: MCP_AUD, scope: "openid admin", permissions: ["admin"] };
const PERSON_CURATE_USE = { sub: "auth0|c", azp: "claude", aud: MCP_AUD, scope: "use:mcp curate", permissions: ["use:mcp", "curate"] };
const PERSON_API_TOKEN = { sub: "auth0|jon", azp: "web", aud: API_AUD, scope: "admin curate read:mcp", permissions: ["admin", "curate", "read:mcp"] };
const PERSON_API_AUD_WITH_USE = { sub: "auth0|jon", azp: "web", aud: API_AUD, scope: "admin use:mcp", permissions: ["admin", "use:mcp"] };
const PERSON_SCOPE_ONLY = { sub: "auth0|jon", azp: "claude", aud: MCP_AUD, scope: "openid use:mcp admin" };
const M2M_ON_MCP_AUD = { gty: "client_credentials", sub: "abc@clients", azp: "abc", aud: MCP_AUD, scope: "read:mcp", permissions: ["read:mcp"] };
const M2M_READ = { gty: "client_credentials", sub: "abc@clients", azp: "abc", aud: API_AUD, scope: "read:mcp", permissions: ["read:mcp"] };
const M2M_USE = { gty: "client_credentials", sub: "abc@clients", azp: "abc", aud: API_AUD, scope: "use:mcp admin", permissions: ["use:mcp", "admin"] };

const payloads: Record<string, Record<string, unknown>> = {
	"person-admin-use": PERSON_ADMIN_USE,
	"person-use-no-role": PERSON_USE_NO_ROLE,
	"person-role-no-use": PERSON_ROLE_NO_USE,
	"person-curate-use": PERSON_CURATE_USE,
	"person-api-token": PERSON_API_TOKEN,
	"person-api-aud-with-use": PERSON_API_AUD_WITH_USE,
	"person-scope-only": PERSON_SCOPE_ONLY,
	"m2m-on-mcp-aud": M2M_ON_MCP_AUD,
	"m2m-read": M2M_READ,
	"m2m-use": M2M_USE
};

function mcp(token: string | null) {
	const headers: Record<string, string> = { "content-type": "application/json" };
	if (token) headers.Authorization = `Bearer ${token}`;
	return new Request("https://api.test/mcp", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) });
}

/** What Auth0Middleware hands the route for a token accepted on the MCP audience. */
const marked = (p: Record<string, unknown>) => ({ ...p, mcpAudienceToken: true, mcpPermissions: p.permissions ?? [], permissions: [], scope: "" }) as never;

beforeEach(() => {
	vi.mocked(parseJwt).mockReset();
	vi.mocked(parseJwt).mockImplementation(async (token: string, _issuer: unknown, audience: string) => {
		const payload = payloads[token];
		if (!payload) return { valid: false } as never;
		// Like the real parseJwt: the token's aud must equal the audience asked for.
		const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
		return (aud.includes(audience) ? { valid: true, payload: structuredClone(payload) } : { valid: false }) as never;
	});
	vi.spyOn(console, "log").mockImplementation(() => {});
	vi.spyOn(console, "warn").mockImplementation(() => {});
	vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("POST /mcp person tokens (Api#416): MCP audience AND use:mcp AND an allowed API role", () => {
	it("allows a person's MCP-audience token with use:mcp and an allowed role (admin)", async () => {
		const resp = await worker.fetch(mcp("person-admin-use"), testEnv());
		expect(resp.status).toBe(200);
		expect(((await resp.json()) as any).result.tools.length).toBeGreaterThan(0);
	});

	it("refuses a person with use:mcp but without an allowed API role", async () => {
		expect((await worker.fetch(mcp("person-use-no-role"), testEnv())).status).toBe(403);
	});

	it("refuses a person with the API role but without use:mcp", async () => {
		expect((await worker.fetch(mcp("person-role-no-use"), testEnv())).status).toBe(403);
	});

	it("refuses an ordinary API token (Api audience, admin/curate/read:mcp): it is not valid for the MCP audience and cannot be replayed", async () => {
		expect((await worker.fetch(mcp("person-api-token"), testEnv())).status).toBe(403);
		// Even if it somehow carried use:mcp, the audience is the Api, not the MCP resource.
		expect((await worker.fetch(mcp("person-api-aud-with-use"), testEnv())).status).toBe(403);
	});

	it("keeps the M2M read:mcp path unchanged, and does not let an M2M token in on use:mcp (+admin) alone", async () => {
		expect((await worker.fetch(mcp("m2m-read"), testEnv())).status).toBe(200);
		expect((await worker.fetch(mcp("m2m-use"), testEnv())).status).toBe(403);
	});

	it("an MCP-audience token is accepted only on the MCP paths, never on another route", async () => {
		const resp = await worker.fetch(new Request("https://api.test/search/docs/x", { headers: { Authorization: "Bearer person-admin-use" } }), testEnv({ SEARCH: { fetch: vi.fn(async () => new Response("{}", { status: 200 })) } as unknown as Fetcher }));
		expect(resp.status).toBe(200);
		const other = await worker.fetch(new Request("https://api.test/search/admin/docs/inventory", { headers: { Authorization: "Bearer person-admin-use" } }), testEnv());
		expect([401, 403]).toContain(other.status);
		// Only the MCP paths fall back to the MCP audience; the other route asked for the Api audience alone.
		const callsBefore = vi.mocked(parseJwt).mock.calls.length;
		expect(callsBefore).toBeGreaterThan(0);
		vi.mocked(parseJwt).mockClear();
		await worker.fetch(new Request("https://api.test/search/admin/docs/inventory", { headers: { Authorization: "Bearer person-admin-use" } }), testEnv());
		const calls = vi.mocked(parseJwt).mock.calls;
		expect(calls.length).toBeGreaterThan(0);
		expect(calls.every((c) => c[2] === API_AUD)).toBe(true); // the MCP audience is never even requested here
		// And a token accepted on the MCP audience shows no permissions to any other check.
		expect(calls.some((c) => c[2] === MCP_AUD)).toBe(false);
	});

	it("the allowed-role set is one documented constant: widening it to curate admits a curate person, nothing else changes", () => {
		expect(MCP_USE_PERMISSION).toBe("use:mcp");
		expect([...MCP_PERSON_ALLOWED_ROLES]).toEqual(["admin"]);
		expect(mcpReadRefusal(marked(PERSON_CURATE_USE))?.status).toBe(403);
		const original = [...MCP_PERSON_ALLOWED_ROLES];
		(MCP_PERSON_ALLOWED_ROLES as string[]).push("curate");
		try {
			expect(mcpReadRefusal(marked(PERSON_CURATE_USE))).toBeNull();
			expect(mcpReadRefusal(marked(PERSON_ROLE_NO_USE))?.status).toBe(403);
		} finally {
			(MCP_PERSON_ALLOWED_ROLES as string[]).splice(0, MCP_PERSON_ALLOWED_ROLES.length, ...original);
		}
	});

	it("a person token with use:mcp and admin in `scope` only (no permissions array) is refused: the role half fails closed", async () => {
		expect((await worker.fetch(mcp("person-scope-only"), testEnv())).status).toBe(403);
	});

	it("an M2M token on the MCP audience is refused: it never reaches the person path and the M2M path needs read:mcp from the Api audience", async () => {
		expect((await worker.fetch(mcp("m2m-on-mcp-aud"), testEnv())).status).toBe(403);
	});

	it("accepts an MCP token on /mcp/ (trailing slash) as on /mcp, and on a direct GET /search/lookup/episode/...", async () => {
		const { isMcpAudiencePath } = await import("../src/mcpReadAccess");
		expect(isMcpAudiencePath("/mcp/")).toBe(true);
		expect(isMcpAudiencePath("/mcp?x=1")).toBe(true);
		expect(isMcpAudiencePath("/mcpx")).toBe(false);
		const search = { fetch: vi.fn(async () => new Response(JSON.stringify({ id: "e1" }), { status: 200 })) } as unknown as Fetcher;
		const direct = (token: string) => worker.fetch(new Request("https://api.test/search/lookup/episode/spotify/abc", { headers: { Authorization: `Bearer ${token}` } }), testEnv({ SEARCH: search }));
		expect((await direct("person-admin-use")).status).toBe(200);
		expect((await direct("person-use-no-role")).status).toBe(403);
		expect((await direct("person-api-token")).status).toBe(403);
	});

	it("derives the MCP audience from the Api audience unless auth0McpAudience is set", () => {
		expect(mcpAudience({ auth0Audience: "https://api.cultpodcasts.com/" })).toBe(MCP_AUD);
		expect(mcpAudience({ auth0Audience: "https://api.cultpodcasts.com" })).toBe(MCP_AUD);
		expect(mcpAudience({ auth0Audience: "https://api.cultpodcasts.com/", auth0McpAudience: "https://mcp.example/" })).toBe("https://mcp.example/");
	});
});

describe("401 on /mcp points at the protected-resource metadata (RFC 9728 s5.1)", () => {
	it("a missing token carries WWW-Authenticate Bearer resource_metadata", async () => {
		const resp = await worker.fetch(mcp(null), testEnv());
		expect(resp.status).toBe(401);
		expect(resp.headers.get("WWW-Authenticate")).toBe('Bearer resource_metadata="https://api.cultpodcasts.com/.well-known/oauth-protected-resource/mcp"');
	});

	it("an invalid token carries it too, and a 403 does not", async () => {
		const bad = await worker.fetch(mcp("invalid"), testEnv());
		expect(bad.status).toBe(401);
		expect(bad.headers.get("WWW-Authenticate")).toBe('Bearer error="invalid_token", resource_metadata="https://api.cultpodcasts.com/.well-known/oauth-protected-resource/mcp"');
		const forbidden = await worker.fetch(mcp("person-use-no-role"), testEnv());
		expect(forbidden.headers.get("WWW-Authenticate")).toBeNull();
	});
});

describe("GET /.well-known/oauth-protected-resource", () => {
	for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) {
		it(`${path} names the MCP resource (<api origin>/mcp) as the resource and Auth0 as the authorization server, unauthenticated`, async () => {
			const resp = await worker.fetch(new Request(`https://api.test${path}`), testEnv());
			expect(resp.status).toBe(200);
			expect(resp.headers.get("content-type")).toContain("application/json");
			expect(await resp.json()).toEqual({
				resource: MCP_AUD,
				authorization_servers: ["https://auth.example.com/"],
				scopes_supported: ["use:mcp", "admin"],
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

	it("a person with use:mcp and admin runs a read-only tool through the same gate", async () => {
		const s = search();
		const resp = await worker.fetch(call("person-admin-use"), testEnv({ SEARCH: s as unknown as Fetcher }));
		expect(resp.status).toBe(200);
		const body = (await resp.json()) as any;
		expect(body.result.isError).toBeFalsy();
		expect(s.fetch).toHaveBeenCalledTimes(1);
	});

	it("a person without an allowed role is refused on tools/call and nothing is read", async () => {
		const s = search();
		const resp = await worker.fetch(call("person-use-no-role"), testEnv({ SEARCH: s as unknown as Fetcher }));
		expect(resp.status).toBe(403);
		expect(s.fetch).not.toHaveBeenCalled();
	});
});

describe("person tokens meet the /mcp Origin refusal and rate limit (Api#364)", () => {
	const limiter = (success: boolean) => ({ limit: vi.fn(async (_options: { key: string }) => ({ success })) });
	const env = (rate: ReturnType<typeof limiter>) => testEnv({ MCP_RATE_LIMITER: rate as never });

	it("refuses a connector sign-in that sends an Origin header, even with a qualifying person token", async () => {
		const request = mcp("person-admin-use");
		request.headers.set("Origin", "https://claude.ai");
		const rate = limiter(true);
		expect((await worker.fetch(request, env(rate))).status).toBe(403);
		expect(rate.limit).not.toHaveBeenCalled();
	});

	it("rate limits a qualifying person on the connector client's counter", async () => {
		const rate = limiter(false);
		const resp = await worker.fetch(mcp("person-admin-use"), env(rate));
		expect(resp.status).toBe(429);
		expect(resp.headers.get("Retry-After")).toBe("60");
		expect(rate.limit).toHaveBeenCalledWith({ key: "mcp:claude" });
	});
});

describe("metadata authorization server matches the Auth0 issuer exactly", () => {
	it("keeps exactly one trailing slash (Auth0's openid-configuration issuer ends with a slash) whether or not the config has it", async () => {
		const { mcpProtectedResourceMetadata } = await import("../src/mcpProtectedResource");
		expect(mcpProtectedResourceMetadata("https://t.auth0.com/", "a").authorization_servers).toEqual(["https://t.auth0.com/"]);
		expect(mcpProtectedResourceMetadata("https://t.auth0.com", "a").authorization_servers).toEqual(["https://t.auth0.com/"]);
	});
});
