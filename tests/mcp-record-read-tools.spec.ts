import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));
vi.mock("@cfworker/jwt", () => ({ parseJwt: vi.fn() }));

import { parseJwt } from "@cfworker/jwt";
import worker from "../src/index";
import { isMcpAudiencePath } from "../src/mcpReadAccess";
import { testEnv } from "./honoTestApp";

/** cultpodcasts/Api#498 (slice of #412, D3): the news show, film and TV show read tools. */

const AUDIENCE = "https://api.test";

const payloads: Record<string, Record<string, unknown>> = {
	"m2m-read": { gty: "client_credentials", sub: "abc@clients", azp: "abc", scope: "read:mcp", permissions: ["read:mcp"] },
	"m2m-curate": { gty: "client_credentials", sub: "xyz@clients", azp: "xyz", scope: "curate", permissions: ["curate"] },
	"person-mcp": { sub: "auth0|jon", azp: "connector", aud: `${AUDIENCE}/mcp`, permissions: ["use:mcp", "admin"] },
	"person-mcp-curate": { sub: "auth0|cur", azp: "connector", aud: `${AUDIENCE}/mcp`, permissions: ["use:mcp", "curate"] }
};

const RECORD = { id: "6c2e3d4f-5a6b-4c7d-9e8f-0a1b2c3d4e5f", name: "Synthetic Name" };
const TOOLS = [["get_newsshow", "newsshow"], ["get_film", "film"], ["get_tv_show", "tvshow"]] as const;

let azure: ReturnType<typeof vi.fn>;
let upstream: () => Response;

beforeEach(() => {
	upstream = () => new Response(JSON.stringify(RECORD), { headers: { "content-type": "application/json" } });
	azure = vi.fn(async () => upstream());
	vi.stubGlobal("fetch", azure);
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

describe.each(TOOLS)("%s", (tool, path) => {
	it.each(["m2m-read", "person-mcp"])("returns Azure's record to %s, asking with that token", async (caller) => {
		const reply = await callTool(tool, { id: "Synthetic Name & Co" }, caller);

		expect(reply.result.isError).toBe(false);
		expect(JSON.parse(reply.result.content[0].text)).toEqual(RECORD);
		expect(azure).toHaveBeenCalledOnce();
		const [url, init] = azure.mock.calls[0] as unknown as [URL, RequestInit];
		expect(new URL(String(url)).pathname).toBe(`/api/${path}/Synthetic%20Name%20%26%20Co`);
		expect(init.method).toBe("GET");
		expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${caller}`);
	});

	it.each([403, 404])("relays Azure's %i", async (status) => {
		upstream = () => new Response("", { status });

		const reply = await callTool(tool, { id: RECORD.id }, "m2m-read");

		expect(reply.result.isError).toBe(true);
		expect(reply.result.content[0].text).toContain(`HTTP ${status}`);
	});

	it("never relays an Azure error body", async () => {
		upstream = () => new Response("stack trace AccountKey=abc", { status: 500 });

		const reply = await callTool(tool, { id: RECORD.id }, "m2m-read");

		expect(reply.result.isError).toBe(true);
		expect(reply.result.content[0].text).not.toContain("stack trace");
	});

	it.each([[{}], [{ id: " " }], [{ id: ".." }], [{ id: "." }], [{ id: RECORD.id, extra: 1 }]])(
		"refuses %o without calling Azure",
		async (args) => {
			const reply = await callTool(tool, args, "m2m-read");

			expect(reply.result.isError).toBe(true);
			expect(azure).not.toHaveBeenCalled();
		});

	it.each(["m2m-curate", "person-mcp-curate"])("is closed to %s on its route", async (caller) => {
		const resp = await worker.fetch(
			new Request(`https://api.test/mcp-lookups/${path}/${RECORD.id}`, { headers: { Authorization: `Bearer ${caller}` } }),
			env()
		);

		expect(resp.status).toBe(403);
		expect(azure).not.toHaveBeenCalled();
	});
});

describe("MCP audience", () => {
	it("is accepted on the three record routes and nothing under them", () => {
		for (const [, path] of TOOLS) {
			expect(isMcpAudiencePath(`/mcp-lookups/${path}/x`)).toBe(true);
			expect(isMcpAudiencePath(`/mcp-lookups/${path}/x/y`)).toBe(false);
			expect(isMcpAudiencePath(`/${path}/x`)).toBe(false);
		}
	});
});
