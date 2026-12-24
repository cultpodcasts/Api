import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));
vi.mock("@cfworker/jwt", () => ({ parseJwt: vi.fn() }));

import { parseJwt } from "@cfworker/jwt";
import worker from "../src/index";
import { buildReadToolRequest, MCP_READ_TOOLS } from "../src/mcpReadTools";
import { searchCountsResponseSchema, searchDocsQueryResponseSchema } from "../src/openapiSchemas";
import searchWorker from "../workers/search/src/index";
import {
	prepareDocsQuery,
	QUERY_DOCS_DEFAULT_LIMIT,
	QUERY_DOCS_FILTERS,
	QUERY_DOCS_ITEM_KEYS,
	QUERY_DOCS_MAX_LIMIT,
	QUERY_DOCS_MAX_MATCH_LENGTH,
	QUERY_DOCS_MAX_RESPONSE_BYTES,
	QUERY_DOCS_ORDERS
} from "../workers/search/src/query-docs";
import { testEnv } from "./support/honoRoute";
import { d1, migratedSearchDb, upsertSearchDoc } from "./support/searchD1";

/**
 * cultpodcasts/Api#442: the `search_docs` and `get_counts` MCP read tools. The MCP endpoint is driven end to
 * end: api Worker -> `/search/lookup/*` -> the real search Worker over node:sqlite with the real migrations.
 */

const M2M_READ = { gty: "client_credentials", sub: "abc@clients", azp: "abc", scope: "read:mcp", permissions: ["read:mcp"] };
const M2M_NO_SCOPE = { gty: "client_credentials", sub: "abc@clients", azp: "abc", scope: "", permissions: [] };

let db: DatabaseSync;

beforeEach(() => {
	db = migratedSearchDb();
	vi.mocked(parseJwt).mockReset();
	vi.mocked(parseJwt).mockImplementation(async (token: string) => {
		const caller = token.replace("Bearer ", "");
		if (caller === "read") return { valid: true, payload: M2M_READ } as never;
		if (caller === "noscope") return { valid: true, payload: M2M_NO_SCOPE } as never;
		return { valid: false } as never;
	});
	vi.spyOn(console, "log").mockImplementation(() => {});
	vi.spyOn(console, "info").mockImplementation(() => {});
	vi.spyOn(console, "warn").mockImplementation(() => {});
	vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
	vi.restoreAllMocks();
});

function env() {
	const fetch = vi.fn(async (input: unknown) =>
		searchWorker.fetch(new Request(String(input)), { SEARCH_DB: d1(db), searchEnvironment: "local" } as never)
	);
	return { env: testEnv({ SEARCH: { fetch } as unknown as Fetcher }), fetch };
}

async function callTool(name: string, args: unknown, e = env().env): Promise<{ isError: boolean; text: string }> {
	const resp = await worker.fetch(
		new Request("https://api.test/mcp", {
			method: "POST",
			headers: { "content-type": "application/json", Authorization: "Bearer read" },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } })
		}),
		e
	);
	const body = (await resp.json()) as any;
	return { isError: body.result.isError, text: body.result.content[0].text };
}

async function search(args: unknown) {
	const result = await callTool("search_docs", args);
	expect(result.isError, result.text).toBe(false);
	return JSON.parse(result.text) as { items: Record<string, unknown>[]; count: number; hasMore: boolean; truncated: boolean };
}

const ids = (r: { items: Record<string, unknown>[] }) => r.items.map((i) => i.id);

function seed(): void {
	upsertSearchDoc(db, { id: "ep-old", title: "Wellspring begins", series_name: "Café Crime", series_name_norm: "cafe crime", release: "2026-01-01T00:00:00Z", spotify_id: "sp-old", description: "hidden from the list", publisher_search_terms: "secretterm" });
	upsertSearchDoc(db, { id: "ep-new", title: "Other story", series_name: "Café Crime", series_name_norm: "cafe crime", release: "2026-06-01T00:00:00Z", apple_id: "ap-new", podcast_apple_id: "pa-1", youtube_id: "yt-new", lang: "fr" });
	upsertSearchDoc(db, { id: "film-1", kind: "Film", title: "Wellspring the film", release: "2026-03-01T00:00:00Z" });
	upsertSearchDoc(db, { id: "report-1", kind: "NewsReport", title: "Report", release: "2026-04-01T00:00:00Z", news_show_id: "show-1", news_show_name: "Nightline" });
}

describe("search_docs", () => {
	it("lists newest first with no arguments, returning only the allow-listed keys", async () => {
		seed();
		const result = await search({});
		expect(ids(result)).toEqual(["ep-new", "report-1", "film-1", "ep-old"]);
		expect(result).toMatchObject({ count: 4, hasMore: false, truncated: false });
		for (const item of result.items) expect(Object.keys(item)).toEqual([...QUERY_DOCS_ITEM_KEYS]);
		expect(JSON.stringify(result)).not.toContain("secretterm");
		expect(JSON.stringify(result)).not.toContain("hidden from the list");
		expect(searchDocsQueryResponseSchema.parse(result)).toEqual(result);
	});

	it.each([
		[{ id: "film-1" }, ["film-1"]],
		[{ kind: "Episode" }, ["ep-new", "ep-old"]],
		[{ series: "CAFE CRIME" }, ["ep-new", "ep-old"]],
		[{ spotifyId: "sp-old" }, ["ep-old"]],
		[{ appleId: "ap-new" }, ["ep-new"]],
		[{ youtubeId: "yt-new" }, ["ep-new"]],
		[{ podcastAppleId: "pa-1" }, ["ep-new"]],
		[{ newsShowId: "show-1" }, ["report-1"]],
		[{ lang: "fr" }, ["ep-new"]],
		[{ lang: "en" }, ["report-1", "film-1", "ep-old"]],
		[{ releaseFrom: "2026-03-01", releaseBefore: "2026-06-01T00:00:00Z" }, ["report-1", "film-1"]],
		[{ kind: "Episode", series: "Café Crime", releaseBefore: "2026-02-01" }, ["ep-old"]]
	])("filters by %o", async (filters, expected) => {
		seed();
		expect(ids(await search({ filters }))).toEqual(expected);
	});

	it("full-text matches, combines with filters and orders by relevance or release", async () => {
		seed();
		expect(ids(await search({ match: "wellspring" })).sort()).toEqual(["ep-old", "film-1"]);
		expect(ids(await search({ match: "wellspring", filters: { kind: "Film" } }))).toEqual(["film-1"]);
		expect(ids(await search({ match: "wellspring", order: "release_asc" }))).toEqual(["ep-old", "film-1"]);
		expect(ids(await search({ match: "wellspring", order: "release_desc" }))).toEqual(["film-1", "ep-old"]);
		expect(ids(await search({ order: "release_asc" }))).toEqual(["ep-old", "film-1", "report-1", "ep-new"]);
	});

	it("treats FTS syntax and SQL in match and filter values as plain text", async () => {
		seed();
		expect((await search({ match: "wellspring) OR title:* NEAR(" })).items.length).toBeGreaterThan(0);
		expect((await search({ filters: { series: "x' OR 1=1 --" } })).items).toEqual([]);
		expect((await search({ match: "the of and" })).items).toEqual([]);
		expect((db.prepare("SELECT count(*) AS n FROM search_docs").get() as { n: number }).n).toBe(4);
	});

	it("defaults to 20 rows, allows up to 50 and says when there are more", async () => {
		for (let i = 0; i < 60; i++) upsertSearchDoc(db, { id: `ep-${String(i).padStart(2, "0")}` });
		const byDefault = await search({});
		expect([byDefault.count, byDefault.hasMore]).toEqual([QUERY_DOCS_DEFAULT_LIMIT, true]);
		const max = await search({ limit: QUERY_DOCS_MAX_LIMIT });
		expect([max.count, max.hasMore]).toEqual([50, true]);
		expect((await search({ limit: 3 })).count).toBe(3);
	});

	it.each(["release_desc", "release_asc"])("pages %s through documents that share a release", async (order) => {
		for (const id of ["c", "a", "e", "b", "d"]) upsertSearchDoc(db, { id: `ep-${id}`, release: "2026-05-01T00:00:00Z" });
		upsertSearchDoc(db, { id: "ep-before", release: "2026-04-01T00:00:00Z" });
		upsertSearchDoc(db, { id: "ep-after", release: "2026-06-01T00:00:00Z" });
		const whole = ids(await search({ order }));

		const paged: unknown[] = [];
		let cursor: string | null | undefined;
		do {
			const page = (await search({ order, limit: 2, ...(cursor ? { cursor } : {}) })) as Awaited<ReturnType<typeof search>> & { nextCursor: string | null };
			paged.push(...ids(page));
			cursor = page.nextCursor;
		} while (cursor && paged.length <= whole.length);

		expect(whole).toHaveLength(7);
		expect(paged).toEqual(whole);
	});

	it.each([
		["release_desc", "release<?"],
		["release_asc", "release>?"]
	])("seeks to the cursor in %s", (order, range) => {
		const query = prepareDocsQuery(new URLSearchParams({ order, cursor: "2026-05-01T00:00:00Z|ep-c" }));

		const plan = db.prepare(`EXPLAIN QUERY PLAN ${query.sql}`).all(...(query.binds as string[])) as { detail: string }[];

		expect(plan.map((step) => step.detail).join("; ")).toContain(`SEARCH d USING INDEX idx_search_docs_release (${range})`);
	});

	it("gives no cursor in relevance order and refuses one", async () => {
		seed();
		expect(await search({ match: "wellspring", limit: 1 })).toMatchObject({ hasMore: true, nextCursor: null });
		const refused = await callTool("search_docs", { match: "wellspring", cursor: "2026-01-01T00:00:00Z|ep-old" });
		expect(refused.text.startsWith("HTTP 400")).toBe(true);
	});

	it.each(["no-separator", "|id", "2026-01-01T00:00:00Z|"])("refuses the cursor %s", async (cursor) => {
		const result = await callTool("search_docs", { cursor });
		expect(result.text.startsWith("HTTP 400")).toBe(true);
	});

	it("caps the response at 256 KiB, dropping rows from the end and saying so", async () => {
		for (let i = 0; i < 10; i++) upsertSearchDoc(db, { id: `ep-${i}`, title: "é".repeat(30_000) });
		const result = await callTool("search_docs", { limit: 50 });
		expect(result.isError).toBe(false);
		expect(new TextEncoder().encode(result.text).length).toBeLessThanOrEqual(QUERY_DOCS_MAX_RESPONSE_BYTES);
		const body = JSON.parse(result.text);
		expect(body.truncated).toBe(true);
		expect(body.hasMore).toBe(true);
		expect(body.count).toBe(body.items.length);
		expect(body.items.length).toBeGreaterThan(0);
		expect(body.items.length).toBeLessThan(10);
	});

	it.each([
		[{ sql: "SELECT 1" }],
		[{ limit: 51 }],
		[{ limit: 0 }],
		[{ limit: 1.5 }],
		[{ limit: "10" }],
		[{ order: "title" }],
		[{ order: "relevance" }],
		[{ filters: [] }],
		[{ filters: { description: "x" } }],
		[{ filters: { publisher_search_terms: "x" } }],
		[{ filters: { kind: 1 } }],
		[{ filters: { kind: "  " } }],
		[{ match: 5 }],
		[{ match: "  " }],
		[{ match: "x".repeat(QUERY_DOCS_MAX_MATCH_LENGTH + 1) }]
	])("refuses %o before calling search", async (args) => {
		const e = env();
		const result = await callTool("search_docs", args, e.env);
		expect(result.isError).toBe(true);
		expect(e.fetch).not.toHaveBeenCalled();
	});

	it.each([
		[{ filters: { kind: "TvShow" } }],
		[{ filters: { releaseFrom: "yesterday" } }],
		[{ filters: { releaseBefore: "2026-13-45" } }],
		[{ match: "()" }]
	])("reports the search Worker's 400 for %o", async (args) => {
		const result = await callTool("search_docs", args);
		expect(result.isError).toBe(true);
		expect(result.text.startsWith("HTTP 400")).toBe(true);
	});
});

describe("get_counts", () => {
	it("counts documents by kind with a zero for an empty kind", async () => {
		seed();
		const result = await callTool("get_counts", {});
		expect(result.isError).toBe(false);
		const body = JSON.parse(result.text);
		expect(body).toEqual({ total: 4, byKind: { Episode: 2, TvShowEpisode: 0, Film: 1, NewsReport: 1 } });
		expect(searchCountsResponseSchema.parse(body)).toEqual(body);
	});

	it("takes no arguments", async () => {
		const e = env();
		expect((await callTool("get_counts", { kind: "Film" }, e.env)).isError).toBe(true);
		expect(e.fetch).not.toHaveBeenCalled();
	});
});

describe("search Worker query routes", () => {
	const searchEnv = () => ({ SEARCH_DB: d1(db), searchEnvironment: "local" }) as never;

	it.each(["sql=1", "kind=Film&kind=Episode", "limit=51", "limit=abc", "order=title", "toString=1"])(
		"refuses /query/docs?%s with 400",
		async (query) => {
			const resp = await searchWorker.fetch(new Request(`https://search/query/docs?${query}`), searchEnv());
			expect(resp.status).toBe(400);
		}
	);

	it.each(["/query/docs", "/query/counts"])("answers %s with GET only", async (path) => {
		const resp = await searchWorker.fetch(new Request(`https://search${path}`, { method: "POST" }), searchEnv());
		expect(resp.status).toBe(405);
	});

	it.each(["/query/docs", "/query/counts"])("answers %s with 503 when D1 fails", async (path) => {
		const broken = { withSession: () => ({ prepare: () => { throw new Error("D1_ERROR"); } }) };
		const resp = await searchWorker.fetch(new Request(`https://search${path}`), { SEARCH_DB: broken } as never);
		expect(resp.status).toBe(503);
	});
});

describe("api routes behind the tools", () => {
	it.each(["/search/lookup/docs", "/search/lookup/counts"])("%s needs read:mcp", async (path) => {
		const e = env();
		const get = (token?: string) =>
			worker.fetch(new Request(`https://api.test${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} }), e.env);
		expect((await get()).status).toBe(401);
		expect((await get("noscope")).status).toBe(403);
		expect(e.fetch).not.toHaveBeenCalled();
		const ok = await get("read");
		expect(ok.status).toBe(200);
		expect(ok.headers.get("cache-control")).toBe("no-store");
	});
});

describe("tool definitions", () => {
	it("advertise the same filter, order and limit allow-lists as the search Worker", () => {
		const tool = MCP_READ_TOOLS.find((t) => t.name === "search_docs")!;
		const properties = tool.inputSchema.properties as any;
		expect(Object.keys(properties)).toEqual(["filters", "match", "order", "limit", "cursor"]);
		expect(Object.keys(properties.filters.properties)).toEqual([...QUERY_DOCS_FILTERS]);
		expect(properties.filters.additionalProperties).toBe(false);
		expect(properties.order.enum).toEqual([...QUERY_DOCS_ORDERS]);
		expect(properties.limit).toMatchObject({ type: "integer", minimum: 1, maximum: QUERY_DOCS_MAX_LIMIT });
		expect(MCP_READ_TOOLS.find((t) => t.name === "get_counts")!.inputSchema.properties).toEqual({});
	});

	it("maps to the lookup routes with every value encoded", () => {
		expect(buildReadToolRequest("get_counts", {})).toEqual({ ok: true, path: "/search/lookup/counts" });
		expect(buildReadToolRequest("search_docs", {})).toEqual({ ok: true, path: "/search/lookup/docs" });
		expect(buildReadToolRequest("search_docs", { match: "a&b=c", filters: { series: "A B" }, limit: 5 })).toEqual({
			ok: true,
			path: "/search/lookup/docs?series=A+B&match=a%26b%3Dc&limit=5"
		});
	});
});
