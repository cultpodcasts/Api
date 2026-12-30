import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";

// openapiRoutes pulls in the og-image route; its wasm renderer is not needed here.
vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));
import type { ActionContext } from "../src/ActionContext";
import type { Env } from "../src/Env";
import { getNewsNestedPageDetails, getNewsShowItemPageDetails, getPageDetails } from "../src/getPageDetails";
import { NEWS_SHOW_PAGE_SIZE } from "../src/hubPageDetails";
import { testEnv } from "./honoTestApp";
import { docsSearch } from "../workers/search/src/docs-search";
import { d1, migratedSearchDb, upsertSearchDoc } from "./support/searchD1";

const episodeUuid = "00112233-4455-4677-8899-aabbccddeeff";
const showId = "5f3c1d52-9a41-4c1e-8f0b-2d7e6a9b1c34";

const report = {
	id: episodeUuid,
	title: "Evening bulletin",
	seriesName: "Desk News",
	newsShowId: showId,
	newsShowName: "Evening Brief",
	contentKind: "NewsReport",
	release: "2026-10-01T00:00:00Z",
	youtubeId: "abc123def45"
};

type SearchBody = {
	filter: string;
	search: string;
	select?: string;
	top?: number;
	searchFields?: string;
};

function app() {
	const hono = new Hono<{ Bindings: Env }>();
	hono.get("/pagedetails/:podcastName/:episodeId", (c) => getPageDetails(c as unknown as ActionContext));
	hono.get("/pagedetails/news/:outlet/:second", (c) => getNewsNestedPageDetails(c as unknown as ActionContext));
	hono.get("/pagedetails/news/:outlet/:show/:id", (c) => getNewsShowItemPageDetails(c as unknown as ActionContext));
	return hono;
}

function d1Env(respond: (body: SearchBody) => Response, overrides: Partial<Env> = {}) {
	const bodies: SearchBody[] = [];
	const urls: string[] = [];
	const search = {
		fetch: async (url: string, init: RequestInit) => {
			const body = JSON.parse(String(init.body)) as SearchBody;
			bodies.push(body);
			urls.push(url);
			return respond(body);
		}
	} as unknown as Fetcher;
	const azure = vi.fn(async () => new Response("{}", { status: 500 }));
	vi.stubGlobal("fetch", azure);
	const env = testEnv({
		apihost: "https://search.example/indexes/test/docs/search",
		apikey: "test-search-key",
		searchPrimaryEngine: "d1",
		SEARCH: search,
		shortner: {
			getWithMetadata: async () => ({ value: null, metadata: null }),
			put: async () => {}
		} as unknown as KVNamespace,
		...overrides
	});
	return { env, bodies, urls, azure };
}

function searchJson(value: Record<string, unknown>[], count = value.length): Response {
	return Response.json({ "@odata.count": count, value });
}

describe("page lookups when search is served from D1", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("reads an item page from D1 and never asks Azure", async () => {
		const { env, bodies, urls, azure } = d1Env(() => searchJson([report]));
		const resp = await app().request(`/pagedetails/Desk%20News/${episodeUuid}`, {}, env);
		expect(resp.status).toBe(200);
		expect((await resp.json()) as object).toMatchObject({ title: "Evening bulletin | Desk News" });
		expect(bodies.map((b) => b.filter)).toEqual([`(seriesName eq 'Desk News') and (id eq '${episodeUuid}')`]);
		expect(urls).toEqual(["https://search/indexes/test/docs/search"]);
		expect(azure).not.toHaveBeenCalled();
	});

	it("reads an outlet hub from D1 and never asks Azure", async () => {
		const { env, bodies, azure } = d1Env(() => searchJson([report], 7));
		const resp = await app().request("/pagedetails/news/Desk%20News", {}, env);
		expect(resp.status).toBe(200);
		expect((await resp.json()) as object).toMatchObject({
			description: "Desk News has 7 reports found by CultPodcasts.com"
		});
		expect(bodies).toHaveLength(1);
		expect(azure).not.toHaveBeenCalled();
	});

	it("uses the preview D1 index when searchD1Index is preview", async () => {
		const preview = vi.fn(async () => searchJson([report], 1));
		const { env, bodies } = d1Env(() => searchJson([]), {
			searchD1Index: "preview",
			SEARCH_PREVIEW: { fetch: preview } as unknown as Fetcher
		});
		const resp = await app().request("/pagedetails/tv/Nightly", {}, env);
		expect(resp.status).toBe(200);
		expect(preview).toHaveBeenCalledTimes(1);
		expect(bodies).toEqual([]);
	});

	it("retries a failing D1 query once, then answers Search-api error without the podcastName fallback or Azure", async () => {
		for (const path of ["/pagedetails/tv/Nightly", `/pagedetails/Desk%20News/${episodeUuid}`, "/pagedetails/news/Desk%20News/evening_brief"]) {
			const { env, bodies, azure } = d1Env(() => new Response("{}", { status: 503 }));
			const resp = await app().request(path, {}, env);
			expect(resp.status).toBe(400);
			expect(bodies).toHaveLength(2);
			expect(bodies.every((b) => !b.filter.includes("podcastName"))).toBe(true);
			expect(azure).not.toHaveBeenCalled();
		}
	});

	it("does not retry a D1 client error", async () => {
		const { env, bodies } = d1Env(() => new Response("{}", { status: 400 }));
		const resp = await app().request("/pagedetails/tv/Nightly", {}, env);
		expect(resp.status).toBe(400);
		expect(await resp.text()).toBe("Search-api error");
		expect(bodies).toHaveLength(1);
	});

	it("resolves a show by slug from the outlet's show reports, without a full-text query", async () => {
		const { env, bodies } = d1Env((body) => (body.select ? searchJson([report]) : searchJson([report], 3)));
		const resp = await app().request("/pagedetails/news/Desk%20News/evening_brief", {}, env);
		expect(resp.status).toBe(200);
		expect((await resp.json()) as object).toMatchObject({ title: "Evening Brief" });
		expect(bodies[0]).toMatchObject({
			search: "",
			filter: "(contentKind eq 'NewsReport') and (newsShowId ne null) and (seriesName eq 'Desk News')",
			select: "newsShowId,newsShowName",
			top: NEWS_SHOW_PAGE_SIZE
		});
		expect(bodies[0].searchFields).toBeUndefined();
		expect(bodies[1].filter).toBe(`(newsShowId eq '${showId}') and (contentKind eq 'NewsReport')`);
	});

	it("finds a show behind a full page of more than 96 shows, within the Worker's D1 parameter limit", async () => {
		const db = migratedSearchDb();
		const add = (n: number, show: number, name: string, release: string) =>
			upsertSearchDoc(db, {
				id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
				kind: "NewsReport",
				title: `report ${n}`,
				series_name: "Desk News",
				news_show_id: `10000000-0000-4000-8000-${String(show).padStart(12, "0")}`,
				news_show_name: name,
				release
			});
		for (let n = 0; n < NEWS_SHOW_PAGE_SIZE; n++) {
			add(n, n % 120, `Show ${n % 120}`, "2026-10-01T00:00:00Z");
		}
		add(NEWS_SHOW_PAGE_SIZE, 500, "Evening Brief", "2020-01-01T00:00:00Z");
		const searchDb = { SEARCH_DB: d1(db), searchEnvironment: "local" };
		const worker = {
			fetch: (url: string, init: RequestInit) => docsSearch(new Request(url, init), searchDb)
		} as unknown as Fetcher;
		const { env } = d1Env(() => searchJson([]), { SEARCH: worker });
		const resp = await app().request("/pagedetails/news/Desk%20News/evening_brief", {}, env);
		expect(resp.status).toBe(200);
		expect((await resp.json()) as object).toMatchObject({
			title: "Evening Brief",
			description: "Evening Brief has 1 report found by CultPodcasts.com"
		});
	});

	it("sends D1 the page's request id and logs the D1 error detail", async () => {
		const requestIds: (string | null)[] = [];
		const logged = vi.spyOn(console, "error").mockImplementation(() => {});
		const failing = {
			fetch: async (_url: string, init: RequestInit) => {
				requestIds.push(new Headers(init.headers).get("x-request-id"));
				return Response.json({ error: { code: "ServiceUnavailable", message: "D1 is overloaded" } }, { status: 503 });
			}
		} as unknown as Fetcher;
		const { env } = d1Env(() => searchJson([]), { SEARCH: failing });
		for (const path of ["/pagedetails/tv/Nightly", `/pagedetails/Desk%20News/${episodeUuid}`, "/pagedetails/news/Desk%20News/evening_brief"]) {
			requestIds.length = 0;
			logged.mockClear();
			await app().request(path, { headers: { "cf-ray": "ray-1" } }, env);
			expect(requestIds).toEqual(["ray-1", "ray-1"]);
			expect(JSON.stringify(logged.mock.calls)).toContain("status 503: ServiceUnavailable: D1 is overloaded");
		}
	});

	it("serves a show item page only under its own show", async () => {
		const { env } = d1Env(() => searchJson([report]));
		const own = await app().request(`/pagedetails/news/Desk%20News/evening_brief/${episodeUuid}`, {}, env);
		expect(own.status).toBe(200);
		const other = await app().request(`/pagedetails/news/Desk%20News/panorama/${episodeUuid}`, {}, env);
		expect(other.status).toBe(400);
		expect(await other.text()).toBe("No item found");
	});
});
