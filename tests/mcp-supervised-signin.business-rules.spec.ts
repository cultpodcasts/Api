import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));
vi.mock("@cfworker/jwt", () => ({ parseJwt: vi.fn() }));

import { parseJwt } from "@cfworker/jwt";
import worker from "../src/index";
import { MCP_DISCOVERY_TOOLS } from "../src/mcpDiscoveryTools";
import { MCP_PROPOSAL_TOOLS } from "../src/mcpProposalTools";
import { MCP_READ_TOOLS } from "../src/mcpReadTools";
import {
	isSupervisedDiscoveryRequest,
	isSupervisedReadRequest,
	markMcpDiscoveryRequest,
	markMcpSupervisedReadRequest
} from "../src/mcpSupervisedSignIn";
import { MCP_WRITE_TOOLS } from "../src/mcpWriteTools";
import { registerOpenApiRoutes } from "../src/registerOpenApiRoutes";
import { testEnv } from "./support/honoRoute";

/** cultpodcasts/Api#547, #569, #570: a supervised curator's own MCP sign-in reaches the three discovery tools, the three proposal tools, four read tools and nothing else. */

const API_AUD = "https://api.cultpodcasts.com/";
const MCP_AUD = "https://api.cultpodcasts.com/mcp";
const ID = "1a000000-0000-4000-8000-000000000001";
const CARD = "2b000000-0000-4000-8000-000000000001";
const DISCOVERY = ["discovery_room", "discovery_submissions", "discovery_submit"];
const EPISODE_READ = "get_podcast_episode";
const READS = ["lookup_episode_by_service_id", "search_docs", EPISODE_READ, "list_subjects"];
const PROPOSALS = ["get_episode_edit_fields", "proposal_submit", "proposals_list"];
const OFFERED = [...READS, ...DISCOVERY, ...PROPOSALS];
const EVERY_TOOL = [...MCP_READ_TOOLS, ...MCP_WRITE_TOOLS, ...MCP_DISCOVERY_TOOLS, ...MCP_PROPOSAL_TOOLS].map((t) => t.name);

const person = (permissions: string[], aud = MCP_AUD) => ({ sub: "auth0|agent", azp: "connector", aud, permissions, scope: permissions.join(" ") });
const SUPERVISED = person(["use:mcp", "curate", "curate:supervised"]);

const submit = { reportIds: [ID], resultIds: [CARD], idempotencyKey: "run-1" };

type Sent = { path: string; method: string; authorization: string | null };
let sent: Sent[];
let audited: unknown[][];

/** As the real check does: a token is valid only for its own audience. */
function signedIn(payload: { aud: string }) {
	vi.mocked(parseJwt).mockImplementation(async (_token, _issuer, audience) =>
		(payload.aud === audience ? { valid: true, payload } : { valid: false }) as never);
}

function env() {
	const db = {
		prepare: () => ({
			bind: (...values: unknown[]) => ({
				run: async () => {
					audited.push(values);
					return { meta: { changes: 1 } };
				}
			})
		})
	} as unknown as D1Database;
	const durable = { idFromName: () => "room", get: () => ({ fetch: async () => new Response("{}") }) };
	return testEnv({ auth0Audience: API_AUD, mcpAuditDB: db, DISCOVERY_CURATION_DURABLE_OBJECT: durable as never });
}

function request(method: string, path: string, body?: unknown, token = true) {
	return new Request(`https://api.test${path}`, {
		method,
		headers: { "content-type": "application/json", ...(token ? { Authorization: "Bearer token" } : {}) },
		body: method === "GET" || method === "HEAD" ? undefined : JSON.stringify(body ?? {})
	});
}

async function mcp(method: string, params?: unknown) {
	const response = await worker.fetch(request("POST", "/mcp", { jsonrpc: "2.0", id: 1, method, params }), env());
	return { status: response.status, body: (await response.json()) as any };
}

const tool = (name: string, args: unknown = {}) => mcp("tools/call", { name, arguments: args });

beforeEach(() => {
	sent = [];
	audited = [];
	vi.mocked(parseJwt).mockReset();
	vi.stubGlobal("fetch", vi.fn(async (url: unknown, init?: RequestInit) => {
		const { pathname } = new URL(String(url));
		sent.push({ path: pathname, method: init?.method ?? "GET", authorization: new Headers(init?.headers).get("Authorization") });
		const post = init?.method === "POST";
		return new Response(JSON.stringify(post ? { submissionId: ID } : { ids: [ID], results: [], submissions: [], reports: [] }), {
			status: post ? 202 : 200
		});
	}));
	vi.spyOn(console, "log").mockImplementation(() => {});
	vi.spyOn(console, "warn").mockImplementation(() => {});
	vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("a supervised sign-in reaches the discovery and proposal tools and four read tools", () => {
	beforeEach(() => signedIn(SUPERVISED));

	it("is offered those ten tools only", async () => {
		const { status, body } = await mcp("tools/list");

		expect(status).toBe(200);
		expect(body.result.tools.map((t: { name: string }) => t.name)).toEqual(OFFERED);
	});

	it.each(EVERY_TOOL.filter((n) => !OFFERED.includes(n)))("cannot call %s", async (name) => {
		const { body } = await tool(name, { id: ID });

		expect(body.error.message).toBe(`Unknown tool: ${name}`);
		expect(sent).toEqual([]);
		expect(audited).toEqual([]);
	});

	it.each([
		["discovery_room", {}, ["GET /discovery-curation"]],
		["discovery_submissions", {}, ["GET /discovery-submissions"]],
		["discovery_submissions", { id: ID }, [`GET /discovery-submissions/${ID}`]],
		["discovery_submit", submit, ["POST /discovery-curation"]]
	])("runs %s %j, sending Azure its own token for that call alone, and records it", async (name, args, calls) => {
		const { body } = await tool(name, args);

		expect(body.result.isError).toBeFalsy();
		expect(sent.map((s) => `${s.method} ${s.path.replace(/^\/api/, "").replace("DiscoveryCuration", "discovery-curation").replace("DiscoverySubmissions", "discovery-submissions")}`)).toEqual(calls);
		expect(sent.every((s) => s.authorization === "Bearer token")).toBe(true);
		expect(audited.flat()).toContain("auth0|agent");
		expect(audited.flat()).toContain(name);
	});
});

describe("that sign-in reads one episode from the search index (#569)", () => {
	const EPISODE = { id: CARD, contentKind: "Episode", episodeTitle: "Title" };
	let searched: string[];

	function searchEnv(document: object = EPISODE) {
		const SEARCH = {
			fetch: async (url: string, init?: RequestInit) => {
				searched.push(`${init?.method ?? "GET"} ${new URL(url).pathname}${new URL(url).search}`);
				return new Response(JSON.stringify(document), { status: 200 });
			}
		} as unknown as Fetcher;
		return { ...env(), SEARCH };
	}

	const read = async (document?: object) => {
		const response = await worker.fetch(request("POST", "/mcp", {
			jsonrpc: "2.0", id: 1, method: "tools/call",
			params: { name: EPISODE_READ, arguments: { podcast: "A Show", episodeId: CARD } }
		}), searchEnv(document));
		return (await response.json()) as any;
	};

	beforeEach(() => {
		searched = [];
		signedIn(SUPERVISED);
	});

	it("answers the search document, records the call and calls no backend", async () => {
		const body = await read();

		expect(body.result.isError).toBeFalsy();
		expect(JSON.stringify(body.result)).toContain("Title");
		expect(searched).toEqual([`GET /docs/${CARD}?series=A%20Show`]);
		expect(sent).toEqual([]);
		expect(audited.flat()).toContain(EPISODE_READ);
		expect(audited.flat()).toContain("auth0|agent");
	});

	it.each(["Film", "NewsReport", "TvShowEpisode"])("answers nothing for a %s id", async (contentKind) => {
		const body = await read({ id: CARD, contentKind, episodeTitle: "Other" });

		expect(body.result.isError).toBe(true);
		expect(JSON.stringify(body.result)).not.toContain("Other");
	});

	it.each([
		`/search/docs/${CARD}`,
		`/search/docs/${CARD}?series=A%20Show`,
		"/search/docs",
		"/search/counts",
		`/search/lookup/episode/spotify/${ID}`
	])("is refused GET %s from outside", async (path) => {
		const response = await worker.fetch(request("GET", path), searchEnv());

		expect(response.ok).toBe(false);
		expect(searched).toEqual([]);
	});

	it("counts only the tool's own GET of one document", () => {
		const get = (path: string, method = "GET") => request(method, path);
		expect(isSupervisedReadRequest(get(`/search/docs/${CARD}`), `/search/docs/${CARD}`)).toBe(false);
		for (const path of [`/search/docs/${CARD}`, "/search/lookup/docs", "/search/lookup/episode/youtube/abc", "/mcp-lookups/subjects"]) {
			expect(isSupervisedReadRequest(markMcpSupervisedReadRequest(get(path)), path)).toBe(true);
			expect(isSupervisedReadRequest(markMcpSupervisedReadRequest(get(path, "POST")), path)).toBe(false);
		}
		for (const path of [
			"/search/docs",
			`/search/docs/${CARD}/x`,
			"/search/lookup/counts",
			"/search/counts",
			"/mcp-audit/recent",
			"/mcp-lookups/elimination-terms",
			`/mcp-lookups/film/${ID}`,
			"/subjects",
			`/episode/${ID}`
		]) {
			expect(isSupervisedReadRequest(markMcpSupervisedReadRequest(get(path)), path)).toBe(false);
		}
	});

	it("is not admitted without curate:supervised", async () => {
		signedIn(person(["use:mcp", "curate"]));

		const response = await worker.fetch(request("POST", "/mcp", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: EPISODE_READ, arguments: {} } }), searchEnv());

		expect(response.status).toBe(403);
		expect(searched).toEqual([]);
	});
});

describe("that sign-in searches the catalogue, looks up a service id and lists subjects (#570)", () => {
	const SUBJECTS = [{ name: "Scientology" }, { name: "NXIVM" }];
	let searched: string[];
	let read: string[];

	function readEnv() {
		const SEARCH = {
			fetch: async (url: string, init?: RequestInit) => {
				searched.push(`${init?.method ?? "GET"} ${new URL(url).pathname}${new URL(url).search}`);
				return new Response(JSON.stringify({ items: [{ id: CARD, title: "Found" }] }), { status: 200 });
			}
		} as unknown as Fetcher;
		const Content = {
			get: async (key: string) => {
				read.push(key);
				return { body: new Response(JSON.stringify(SUBJECTS)).body, httpEtag: '"1"' };
			}
		} as unknown as R2Bucket;
		return { ...env(), SEARCH, Content };
	}

	const call = async (name: string, args: unknown) => {
		const response = await worker.fetch(request("POST", "/mcp", {
			jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args }
		}), readEnv());
		return (await response.json()) as any;
	};

	beforeEach(() => {
		searched = [];
		read = [];
		signedIn(SUPERVISED);
	});

	it.each([
		["search_docs", { match: "cult", limit: 5 }, "GET /query/docs?match=cult&limit=5"],
		["lookup_episode_by_service_id", { service: "youtube", id: "abc_-1" }, "GET /lookup/episode/youtube/abc_-1"],
		["lookup_episode_by_service_id", { service: "spotify", id: "a/b" }, "GET /lookup/episode/spotify/a%2Fb"]
	])("answers %s %j from the search index, records it and calls no backend", async (name, args, asked) => {
		const body = await call(name, args);

		expect(body.result.isError).toBeFalsy();
		expect(body.result.content[0].text).toContain("Found");
		expect(searched).toEqual([asked]);
		expect(read).toEqual([]);
		expect(sent).toEqual([]);
		expect(audited.flat()).toContain(name);
		expect(audited.flat()).toContain("auth0|agent");
	});

	it("lists subjects from the published subjects object, records it and calls no backend", async () => {
		const body = await call("list_subjects", {});

		expect(body.result.isError).toBeFalsy();
		expect(JSON.parse(body.result.content[0].text)).toEqual(SUBJECTS);
		expect(read).toEqual(["subjects"]);
		expect(searched).toEqual([]);
		expect(sent).toEqual([]);
		expect(audited.flat()).toContain("list_subjects");
	});

	it.each([
		"/search/lookup/docs",
		"/search/lookup/episode/youtube/abc",
		"/search/lookup/counts",
		"/mcp-lookups/subjects",
		"/subjects"
	])("is refused GET %s from outside, reading nothing", async (path) => {
		const response = await worker.fetch(request("GET", path), readEnv());

		expect([401, 403]).toContain(response.status);
		expect(searched).toEqual([]);
		expect(read).toEqual([]);
	});
});

describe("that sign-in reaches no other route", () => {
	type Route = { method: string; path: string; requiresAuth: boolean };
	const routes: Route[] = [];
	const recorder = new Proxy({}, {
		get: (_target, method: string) => (path: string, route: { requiresAuth?: boolean }) =>
			void routes.push({ method: method.toUpperCase(), path: path.replace(":action", "start").replace(/:\w+/g, ID), requiresAuth: route?.requiresAuth === true })
	});
	registerOpenApiRoutes(recorder as never);
	const guarded = routes.filter((r) => r.requiresAuth && r.method !== "OPTIONS");

	it("covers the Worker's signed-in routes, the discovery ones among them", () => {
		expect(guarded.length).toBeGreaterThan(80);
		for (const path of ["/discovery-curation", "/discovery-curation/session", "/discovery-submissions", `/discovery-submissions/${ID}`]) {
			expect(guarded.map((r) => r.path)).toContain(path);
		}
	});

	it.each([...guarded, { method: "GET", path: "/docs" }, { method: "GET", path: "/openapi.json" }])(
		"$method $path gives it nothing when called directly",
		async ({ method, path }) => {
			signedIn(SUPERVISED);

			const response = await worker.fetch(request(method, path), env());
			const toAzure = sent.length;
			const anonymous = await worker.fetch(request(method, path, undefined, false), env());

			// Refused, or (the public URL submit and the docs sign-in redirect) exactly what no token gets.
			expect([401, 403, anonymous.status]).toContain(response.status);
			expect(response.ok).toBe(false);
			expect(toAzure).toBe(0);
		}
	);

	it("cannot attach a submitted URL to anything", async () => {
		signedIn(SUPERVISED);

		const response = await worker.fetch(request("POST", "/submit", { url: "https://example.com/x", podcastId: ID }), env());

		expect(response.status).toBe(401);
		expect(sent).toEqual([]);
	});

	it("is refused with 401 on the discovery routes themselves", async () => {
		signedIn(SUPERVISED);

		for (const [method, path] of [["GET", "/discovery-curation"], ["POST", "/discovery-curation"], ["GET", "/discovery-curation/session"], ["GET", "/discovery-submissions"]]) {
			expect((await worker.fetch(request(method, path), env())).status).toBe(401);
		}
		expect(sent).toEqual([]);
	});

	it("only the tools' own calls count, not the same call from outside", () => {
		const call = (method: string, path: string) => request(method, path);
		expect(isSupervisedDiscoveryRequest(call("POST", "/discovery-curation"), "/discovery-curation")).toBe(false);
		expect(isSupervisedDiscoveryRequest(markMcpDiscoveryRequest(call("POST", "/discovery-curation")), "/discovery-curation")).toBe(true);
		for (const [method, path] of [
			["POST", "/discovery-curation/session/vote"],
			["POST", `/discovery-submissions/${ID}/apply`],
			["PUT", `/discovery-submissions/${ID}`],
			["DELETE", "/discovery-curation"],
			["GET", "/discovery-curation/holds"]
		]) {
			expect(isSupervisedDiscoveryRequest(markMcpDiscoveryRequest(call(method, path)), path)).toBe(false);
		}
	});
});

describe("who counts as a supervised sign-in", () => {
	it.each([
		["without use:mcp", person(["curate", "curate:supervised"])],
		["without curate", person(["use:mcp", "curate:supervised"])],
		["a plain curator", person(["use:mcp", "curate"])],
		["on an ordinary Api token", person(["use:mcp", "curate", "curate:supervised"], API_AUD)],
		["with permissions only in scope", { ...person([]), permissions: undefined, scope: "use:mcp curate curate:supervised" } as never]
	])("refuses /mcp %s", async (_case, payload) => {
		signedIn(payload);

		const { status } = await mcp("tools/list");

		expect(status).toBe(403);
	});

	it("leaves an admin sign-in as before, even one that is also supervised: every tool listed, the discovery ones refused", async () => {
		signedIn(person(["use:mcp", "admin", "curate", "curate:supervised"]));

		const listed = await mcp("tools/list");
		const room = await tool("discovery_room");

		expect(listed.body.result.tools.map((t: { name: string }) => t.name)).toEqual(EVERY_TOOL);
		expect(room.body.result.isError).toBe(true);
		expect(sent).toEqual([]);
	});
});
