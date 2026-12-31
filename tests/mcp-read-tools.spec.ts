import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));
vi.mock("@cfworker/jwt", () => ({ parseJwt: vi.fn() }));

import { parseJwt } from "@cfworker/jwt";
import worker from "../src/index";
import { buildReadToolRequest, callMcpReadTool, MCP_READ_TOOLS } from "../src/mcpReadTools";
import { searchLookupConflictSchema } from "../src/openapiSchemas";
import { testEnv } from "./support/honoRoute";

/**
 * cultpodcasts/Api#359: the read-only MCP endpoint (POST /mcp), its three tools and the two
 * read:mcp search routes they use. Tokens are simulated by parseJwt's result: a client_credentials
 * token with read:mcp, a person's token with read:mcp, a client without it, and no token.
 */

const EPISODE = "5b1f2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const FILM = "6c2e3d4f-5a6b-4c7d-9e8f-0a1b2c3d4e5f";
const M2M_READ = { gty: "client_credentials", sub: "abc@clients", azp: "abc", scope: "read:mcp", permissions: ["read:mcp"] };
const M2M_NO_SCOPE = { gty: "client_credentials", sub: "abc@clients", azp: "abc", scope: "write:search-index", permissions: [] };
const PERSON_READ = { sub: "auth0|person", azp: "web", scope: "read:mcp", permissions: ["read:mcp"] };

type Caller = "m2m-read" | "m2m-scope-only" | "person-read" | "m2m-no-scope" | "m2m-admin-curate" | "person-curate" | "invalid";

function bearer(caller: Caller): string {
	return `Bearer ${caller}`;
}

const payloadFor: Record<Exclude<Caller, "invalid">, Record<string, unknown>> = {
	"m2m-read": M2M_READ,
	"m2m-scope-only": { gty: "client_credentials", sub: "abc@clients", azp: "abc", scope: "read:mcp" },
	"person-read": PERSON_READ,
	"m2m-no-scope": M2M_NO_SCOPE,
	"m2m-admin-curate": { gty: "client_credentials", sub: "xyz@clients", azp: "xyz", scope: "admin curate", permissions: ["admin", "curate"] },
	"person-curate": { sub: "auth0|curator", azp: "web", scope: "admin curate", permissions: ["admin", "curate"] }
};

function searchBinding(responder: (url: string) => Response) {
	const fetch = vi.fn(async (input: unknown) => responder(String(input)));
	return { fetch };
}

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function env(search: ReturnType<typeof searchBinding>) {
	return testEnv({ SEARCH: search as unknown as Fetcher });
}

function mcp(body: unknown, token?: string | null) {
	const headers: Record<string, string> = { "content-type": "application/json" };
	if (token) headers.Authorization = token;
	return new Request("https://api.test/mcp", { method: "POST", headers, body: JSON.stringify(body) });
}

function rpc(method: string, params: unknown = {}, id: number | string = 1) {
	return { jsonrpc: "2.0", id, method, params };
}

function callTool(name: string, args: unknown) {
	return rpc("tools/call", { name, arguments: args });
}

beforeEach(() => {
	vi.mocked(parseJwt).mockReset();
	vi.mocked(parseJwt).mockImplementation(async (token: string) => {
		const caller = token.replace("Bearer ", "") as Caller;
		if (caller === "invalid" || !(caller in payloadFor)) {
			return { valid: false } as never;
		}
		return { valid: true, payload: payloadFor[caller as Exclude<Caller, "invalid">] } as never;
	});
	vi.spyOn(console, "log").mockImplementation(() => {});
	vi.spyOn(console, "warn").mockImplementation(() => {});
	vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("POST /mcp authentication", () => {
	it("refuses a missing token with 401 and calls nothing", async () => {
		const search = searchBinding(() => jsonResponse({}));
		const resp = await worker.fetch(mcp(rpc("tools/list"), null), env(search));
		expect(resp.status).toBe(401);
		expect(search.fetch).not.toHaveBeenCalled();
	});

	it("refuses an invalid token with 401", async () => {
		const search = searchBinding(() => jsonResponse({}));
		const resp = await worker.fetch(mcp(rpc("tools/list"), bearer("invalid")), env(search));
		expect(resp.status).toBe(401);
	});

	it("refuses a person's token with read:mcp with 403: only the M2M client may call it", async () => {
		const search = searchBinding(() => jsonResponse({}));
		const resp = await worker.fetch(mcp(rpc("tools/list"), bearer("person-read")), env(search));
		expect(resp.status).toBe(403);
		expect(search.fetch).not.toHaveBeenCalled();
	});

	it("refuses an M2M token without read:mcp with 403", async () => {
		const search = searchBinding(() => jsonResponse({}));
		const resp = await worker.fetch(mcp(rpc("tools/list"), bearer("m2m-no-scope")), env(search));
		expect(resp.status).toBe(403);
		expect(search.fetch).not.toHaveBeenCalled();
	});
});

describe("POST /mcp protocol", () => {
	it("answers initialize with the server info and the tools capability", async () => {
		const resp = await worker.fetch(mcp(rpc("initialize", { protocolVersion: "2025-06-18" }), bearer("m2m-read")), env(searchBinding(() => jsonResponse({}))));
		const body = (await resp.json()) as any;
		expect(resp.status).toBe(200);
		expect(body.result.serverInfo.name).toBe("cultpodcasts-api");
		expect(body.result.capabilities).toEqual({ tools: {} });
	});

	it("lists exactly the twelve read tools, the thirteen write tools, the three discovery tools and the three proposal tools", async () => {
		const resp = await worker.fetch(mcp(rpc("tools/list"), bearer("m2m-read")), env(searchBinding(() => jsonResponse({}))));
		const body = (await resp.json()) as any;
		expect(body.result.tools.map((t: { name: string }) => t.name)).toEqual([
			"lookup_episode_by_service_id",
			"get_catalogue_item",
			"search_docs",
			"get_counts",
			"audit_recent",
			"get_podcast_episode",
			"get_elimination_terms",
			"get_known_terms",
			"list_subjects",
			"get_newsshow",
			"get_film",
			"get_tv_show",
			"newsreport_move",
			"newsshow_patch",
			"podcast_kind_transfer",
			"episode_attach_youtube_alternate",
			"episode_move_to_film",
			"newsreport_move_to_film",
			"elimination_term_add",
			"elimination_term_remove",
			"known_term_set",
			"known_term_remove",
			"newsreport_clear",
			"episode_move_to_news",
			"newsshow_create",
			"discovery_room",
			"discovery_submissions",
			"discovery_submit",
			"get_episode_edit_fields",
			"proposal_submit",
			"proposals_list"
		]);
		expect(MCP_READ_TOOLS).toHaveLength(12);
	});

	it("accepts a notification with 202 and no body", async () => {
		const resp = await worker.fetch(mcp({ jsonrpc: "2.0", method: "notifications/initialized" }, bearer("m2m-read")), env(searchBinding(() => jsonResponse({}))));
		expect(resp.status).toBe(202);
	});

	it("answers an unknown method, an unknown tool and a batch with JSON-RPC errors", async () => {
		const e = env(searchBinding(() => jsonResponse({})));
		const unknownMethod = (await (await worker.fetch(mcp(rpc("resources/list"), bearer("m2m-read")), e)).json()) as any;
		expect(unknownMethod.error.code).toBe(-32601);
		const unknownTool = (await (await worker.fetch(mcp(callTool("delete_everything", {}), bearer("m2m-read")), e)).json()) as any;
		expect(unknownTool.error.code).toBe(-32602);
		const batch = (await (await worker.fetch(mcp([rpc("ping")], bearer("m2m-read")), e)).json()) as any;
		expect(batch.error.code).toBe(-32600);
	});

	it("answers GET /mcp with 405 and Allow: POST (no SSE stream is offered)", async () => {
		const req = new Request("https://api.test/mcp", { method: "GET", headers: { Authorization: bearer("m2m-read") } });
		const resp = await worker.fetch(req, env(searchBinding(() => jsonResponse({}))));
		expect(resp.status).toBe(405);
		expect(resp.headers.get("Allow")).toBe("POST");
	});

	it("refuses a body declared larger than the submit cap of 256 KiB with 413 before parsing it", async () => {
		const search = searchBinding(() => jsonResponse({}));
		const req = new Request("https://api.test/mcp", {
			method: "POST",
			headers: { "content-type": "application/json", Authorization: bearer("m2m-read"), "content-length": String(256 * 1024 + 1) },
			body: JSON.stringify(rpc("tools/list"))
		});
		const resp = await worker.fetch(req, env(search));
		expect(resp.status).toBe(413);
		expect(search.fetch).not.toHaveBeenCalled();
	});

	it.each([
		[64 * 1024, 200],
		[64 * 1024 + 1, 413]
	])("answers a streamed body of %i bytes and no Content-Length with %i", async (size, status) => {
		const json = JSON.stringify(rpc("ping"));
		const bytes = new TextEncoder().encode(json.padEnd(size, " "));
		const stream = new ReadableStream<Uint8Array>({
			start(controller) {
				for (let at = 0; at < bytes.length; at += 4096) controller.enqueue(bytes.slice(at, at + 4096));
				controller.close();
			}
		});
		const req = new Request("https://api.test/mcp", {
			method: "POST",
			headers: { "content-type": "application/json", Authorization: bearer("m2m-read") },
			body: stream,
			duplex: "half"
		} as RequestInit);
		expect(req.headers.get("content-length")).toBeNull();

		const resp = await worker.fetch(req, env(searchBinding(() => jsonResponse({}))));

		expect(resp.status).toBe(status);
	});

	it("answers a body that is not JSON with 400 and a parse error", async () => {
		const req = new Request("https://api.test/mcp", {
			method: "POST",
			headers: { "content-type": "application/json", Authorization: bearer("m2m-read") },
			body: "{not json"
		});
		const resp = await worker.fetch(req, env(searchBinding(() => jsonResponse({}))));
		expect(resp.status).toBe(400);
		expect(((await resp.json()) as any).error.code).toBe(-32700);
	});
});

describe("tool: lookup_episode_by_service_id", () => {
	it("returns the episode id and podcast Apple id for a found Spotify id, forwarding the caller's bearer", async () => {
		const search = searchBinding(() => jsonResponse({ id: EPISODE, kind: "Episode", podcastAppleId: "123456" }));
		const resp = await worker.fetch(mcp(callTool("lookup_episode_by_service_id", { service: "spotify", id: "sp 1" }), bearer("m2m-read")), env(search));
		const body = (await resp.json()) as any;
		expect(body.result.isError).toBe(false);
		expect(JSON.parse(body.result.content[0].text)).toEqual({ id: EPISODE, kind: "Episode", podcastAppleId: "123456" });
		expect(String(search.fetch.mock.calls[0][0])).toBe("https://search/lookup/episode/spotify/sp%201");
	});

	it("reports a throwing dispatch as an isError tool result, not a generic 500", async () => {
		const result = await callMcpReadTool("lookup_episode_by_service_id", { service: "spotify", id: "x" }, async () => {
			throw new Error("service binding down");
		});
		expect(result).toEqual({ content: [{ type: "text", text: "HTTP 502: tool dispatch failed" }], isError: true });
	});

	it("reports 404 as a tool error when no episode has the id", async () => {
		const search = searchBinding(() => jsonResponse({ error: { code: "NotFound", message: "none" } }, 404));
		const body = (await (await worker.fetch(mcp(callTool("lookup_episode_by_service_id", { service: "youtube", id: "x" }), bearer("m2m-read")), env(search))).json()) as any;
		expect(body.result.isError).toBe(true);
		expect(body.result.content[0].text.startsWith("HTTP 404")).toBe(true);
	});

	it("refuses a bad service or an empty id without calling search", async () => {
		const search = searchBinding(() => jsonResponse({}));
		const e = env(search);
		const badService = (await (await worker.fetch(mcp(callTool("lookup_episode_by_service_id", { service: "bbc", id: "x" }), bearer("m2m-read")), e)).json()) as any;
		const emptyId = (await (await worker.fetch(mcp(callTool("lookup_episode_by_service_id", { service: "apple", id: "  " }), bearer("m2m-read")), e)).json()) as any;
		expect(badService.result.isError).toBe(true);
		expect(emptyId.result.isError).toBe(true);
		expect(search.fetch).not.toHaveBeenCalled();
	});
});

describe("tool: get_catalogue_item", () => {
	it("returns a film by id when the search document is a Film", async () => {
		const search = searchBinding(() => jsonResponse({ id: FILM, contentKind: "Film", title: "Synthetic Film" }));
		const body = (await (await worker.fetch(mcp(callTool("get_catalogue_item", { kind: "film", id: FILM }), bearer("m2m-read")), env(search))).json()) as any;
		expect(body.result.isError).toBe(false);
		expect(JSON.parse(body.result.content[0].text).title).toBe("Synthetic Film");
		expect(String(search.fetch.mock.calls[0][0])).toBe(`https://search/docs/${FILM}`);
	});

	it("reports a film id that is really a different kind as not found", async () => {
		const search = searchBinding(() => jsonResponse({ id: FILM, contentKind: "Episode" }));
		const body = (await (await worker.fetch(mcp(callTool("get_catalogue_item", { kind: "film", id: FILM }), bearer("m2m-read")), env(search))).json()) as any;
		expect(body.result.isError).toBe(true);
		expect(body.result.content[0].text).toBe("HTTP 404: no Film with that id");
	});

	it("returns a news report by id and reports an unknown id as a tool error", async () => {
		const found = searchBinding(() => jsonResponse({ id: FILM, contentKind: "NewsReport" }));
		const ok = (await (await worker.fetch(mcp(callTool("get_catalogue_item", { kind: "newsreport", id: FILM }), bearer("m2m-read")), env(found))).json()) as any;
		expect(ok.result.isError).toBe(false);
		const missing = searchBinding(() => jsonResponse({ error: { code: "NotFound", message: "none" } }, 404));
		const err = (await (await worker.fetch(mcp(callTool("get_catalogue_item", { kind: "newsreport", id: FILM }), bearer("m2m-read")), env(missing))).json()) as any;
		expect(err.result.isError).toBe(true);
		expect(err.result.content[0].text.startsWith("HTTP 404")).toBe(true);
	});

	it("refuses a TV show (not in the search index) and a missing id, without calling search", async () => {
		const search = searchBinding(() => jsonResponse({}));
		const e = env(search);
		const tv = (await (await worker.fetch(mcp(callTool("get_catalogue_item", { kind: "tvshow", id: FILM }), bearer("m2m-read")), e)).json()) as any;
		const noId = (await (await worker.fetch(mcp(callTool("get_catalogue_item", { kind: "film" }), bearer("m2m-read")), e)).json()) as any;
		expect(tv.result.isError).toBe(true);
		expect(noId.result.isError).toBe(true);
		expect(search.fetch).not.toHaveBeenCalled();
	});
});

describe("tool: get_podcast_episode", () => {
	it("returns the episode when its series name matches the podcast", async () => {
		const search = searchBinding(() => jsonResponse({ id: EPISODE, contentKind: "Episode", title: "Ep" }));
		const body = (await (await worker.fetch(mcp(callTool("get_podcast_episode", { podcast: "Synthetic Show", episodeId: EPISODE }), bearer("m2m-read")), env(search))).json()) as any;
		expect(body.result.isError).toBe(false);
		expect(String(search.fetch.mock.calls[0][0])).toBe(`https://search/docs/${EPISODE}?series=Synthetic%20Show`);
	});

	it("reports an episode under another podcast as not found", async () => {
		const search = searchBinding(() => jsonResponse({ error: { code: "NotFound", message: "none" } }, 404));
		const body = (await (await worker.fetch(mcp(callTool("get_podcast_episode", { podcast: "Other", episodeId: EPISODE }), bearer("m2m-read")), env(search))).json()) as any;
		expect(body.result.isError).toBe(true);
		expect(body.result.content[0].text.startsWith("HTTP 404")).toBe(true);
	});

	it("refuses a missing podcast or episode id without calling search", async () => {
		const search = searchBinding(() => jsonResponse({}));
		const body = (await (await worker.fetch(mcp(callTool("get_podcast_episode", { episodeId: EPISODE }), bearer("m2m-read")), env(search))).json()) as any;
		expect(body.result.isError).toBe(true);
		expect(search.fetch).not.toHaveBeenCalled();
	});
});

describe("read:mcp search routes (the tools' backend)", () => {
	it("GET /search/lookup/episode/{service}/{id}: refuses a missing token (401), a person (403) and a client without the scope (403); relays for read:mcp", async () => {
		const search = searchBinding(() => jsonResponse({ id: EPISODE, kind: "Episode", podcastAppleId: null }));
		const get = (token?: string) => worker.fetch(new Request("https://api.test/search/lookup/episode/apple/ap1", { headers: token ? { Authorization: token } : {} }), env(search));
		expect((await get()).status).toBe(401);
		expect((await get(bearer("person-read"))).status).toBe(403);
		expect((await get(bearer("m2m-no-scope"))).status).toBe(403);
		expect(search.fetch).not.toHaveBeenCalled();
		const ok = await get(bearer("m2m-read"));
		expect(ok.status).toBe(200);
		expect(await ok.json()).toEqual({ id: EPISODE, kind: "Episode", podcastAppleId: null });
	});

	it("GET /search/docs/{id}: same gate, forwards series, and relays a 404 unchanged", async () => {
		const search = searchBinding(() => jsonResponse({ error: { code: "NotFound", message: "none" } }, 404));
		const req = new Request(`https://api.test/search/docs/${EPISODE}?series=Synthetic%20Show`, { headers: { Authorization: bearer("m2m-read") } });
		const resp = await worker.fetch(req, env(search));
		expect(resp.status).toBe(404);
		expect(String(search.fetch.mock.calls[0][0])).toBe(`https://search/docs/${EPISODE}?series=Synthetic%20Show`);
	});

	it("answers 503 when the search binding is not configured", async () => {
		const resp = await worker.fetch(
			new Request("https://api.test/search/docs/x", { headers: { Authorization: bearer("m2m-read") } }),
			testEnv({ SEARCH: undefined })
		);
		expect(resp.status).toBe(503);
	});
});

describe("buildReadToolRequest", () => {
	it("maps each tool to its D1-backed route and encodes every id", () => {
		expect(buildReadToolRequest("lookup_episode_by_service_id", { service: "youtube", id: "a/b" })).toEqual({
			ok: true,
			path: "/search/lookup/episode/youtube/a%2Fb"
		});
		expect(buildReadToolRequest("get_catalogue_item", { kind: "film", id: FILM })).toEqual({
			ok: true,
			path: `/search/docs/${FILM}`,
			expectKind: "Film"
		});
		expect(buildReadToolRequest("get_podcast_episode", { podcast: "A B", episodeId: EPISODE })).toEqual({
			ok: true,
			path: `/search/docs/${EPISODE}?series=A%20B`,
			expectKind: "Episode"
		});
	});

	it("rejects non-object arguments", () => {
		expect(buildReadToolRequest("get_catalogue_item", "film").ok).toBe(false);
		expect(buildReadToolRequest("get_catalogue_item", [] as unknown).ok).toBe(false);
	});
});

describe("admin and curate tokens without read:mcp are refused everywhere", () => {
	it.each(["m2m-admin-curate", "person-curate"] as const)("refuses %s on POST /mcp with 403 and calls nothing", async (caller) => {
		const search = searchBinding(() => jsonResponse({}));
		const resp = await worker.fetch(mcp(rpc("tools/call", { name: "get_catalogue_item", arguments: { kind: "film", id: EPISODE } }), bearer(caller)), env(search));
		expect(resp.status).toBe(403);
		expect(search.fetch).not.toHaveBeenCalled();
	});

	it.each(["m2m-admin-curate", "person-curate"] as const)("refuses %s on GET /search/lookup/episode and GET /search/docs with 403", async (caller) => {
		const search = searchBinding(() => jsonResponse({}));
		const e = env(search);
		const lookup = await worker.fetch(new Request("https://api.test/search/lookup/episode/spotify/sp1", { headers: { Authorization: bearer(caller) } }), e);
		const doc = await worker.fetch(new Request(`https://api.test/search/docs/${EPISODE}`, { headers: { Authorization: bearer(caller) } }), e);
		expect(lookup.status).toBe(403);
		expect(doc.status).toBe(403);
		expect(search.fetch).not.toHaveBeenCalled();
	});
});

describe("catalogue kinds, 409 contract and scope-only tokens", () => {
	it("advertises exactly film and newsreport as the catalogue kinds in tools/list", async () => {
		const resp = await worker.fetch(mcp(rpc("tools/list"), bearer("m2m-read")), env(searchBinding(() => jsonResponse({}))));
		const body = (await resp.json()) as any;
		const catalogue = body.result.tools.find((t: { name: string }) => t.name === "get_catalogue_item");
		expect(catalogue.inputSchema.properties.kind.enum).toEqual(["film", "newsreport"]);
	});

	it("returns a 409 body that matches searchLookupConflictSchema, with the ids array", async () => {
		const conflict = { error: { code: "Ambiguous", message: "More than one document has youtube id dup." }, ids: ["ep-a", "ep-b"] };
		const search = searchBinding(() => jsonResponse(conflict, 409));
		const resp = await worker.fetch(new Request("https://api.test/search/lookup/episode/youtube/dup", { headers: { Authorization: bearer("m2m-read") } }), env(search));
		expect(resp.status).toBe(409);
		const body = await resp.json();
		expect(searchLookupConflictSchema.parse(body)).toEqual(conflict);
		expect((body as { ids: string[] }).ids).toEqual(["ep-a", "ep-b"]);
	});

	it("accepts an M2M token that carries read:mcp only in its scope string, on /mcp and on the read routes", async () => {
		const search = searchBinding(() => jsonResponse({ id: EPISODE, kind: "Episode", podcastAppleId: null }));
		const e = env(search);
		const list = (await (await worker.fetch(mcp(rpc("tools/list"), bearer("m2m-scope-only")), e)).json()) as any;
		expect(list.result.tools).toHaveLength(31);
		const route = await worker.fetch(new Request("https://api.test/search/lookup/episode/apple/ap1", { headers: { Authorization: bearer("m2m-scope-only") } }), e);
		expect(route.status).toBe(200);
	});

	it("refuses an admin or curate token without read:mcp, even when those permissions are in the scope string", async () => {
		const search = searchBinding(() => jsonResponse({}));
		const e = env(search);
		const admin = await worker.fetch(mcp(rpc("tools/list"), bearer("m2m-admin-curate")), e);
		const curator = await worker.fetch(mcp(rpc("tools/list"), bearer("person-curate")), e);
		expect(admin.status).toBe(403);
		expect(curator.status).toBe(403);
		expect(search.fetch).not.toHaveBeenCalled();
	});
});

describe("tool: list_subjects and its route (cultpodcasts/Api#570)", () => {
	const SUBJECTS = [{ name: "Scientology", aliases: ["CoS"], associatedSubjects: ["Narconon"], subjectType: "Canonical" }];

	function subjectsEnv(get: () => Promise<unknown>) {
		return { ...env(searchBinding(() => jsonResponse({}))), Content: { get } as unknown as R2Bucket };
	}

	const published = async () => ({ body: new Response(JSON.stringify(SUBJECTS)).body, httpEtag: '"1"' });

	const route = (caller: Caller, get: () => Promise<unknown> = published) => worker.fetch(
		new Request("https://api.test/mcp-lookups/subjects", { headers: { Authorization: bearer(caller) } }),
		subjectsEnv(get)
	);

	it("relays the published object unchanged, further fields included, to the M2M client", async () => {
		const resp = await worker.fetch(mcp(callTool("list_subjects", {}), bearer("m2m-read")), subjectsEnv(published));
		const body = (await resp.json()) as any;

		expect(body.result.isError).toBe(false);
		expect(JSON.parse(body.result.content[0].text)).toEqual(SUBJECTS);
	});

	it("takes no arguments", () => {
		expect(buildReadToolRequest("list_subjects", { name: "x" })).toEqual({ ok: false, message: "list_subjects takes no arguments." });
	});

	it.each(["m2m-no-scope", "person-read", "person-curate", "m2m-admin-curate"] as Caller[])(
		"refuses %s with 403, as the other MCP read routes do",
		async (caller) => {
			const get = vi.fn(published);

			const resp = await route(caller, get);

			expect(resp.status).toBe(403);
			expect(get).not.toHaveBeenCalled();
		}
	);

	it("answers 404 when no list is published", async () => {
		expect((await route("m2m-read", async () => null)).status).toBe(404);
	});

	it("answers 503 when the list cannot be read", async () => {
		const resp = await route("m2m-read", async () => {
			throw new Error("r2 down");
		});

		expect(resp.status).toBe(503);
		expect(await resp.text()).not.toContain("r2 down");
	});
});
