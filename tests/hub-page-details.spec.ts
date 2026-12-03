import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";

// openapiRoutes pulls in the og-image route; its wasm renderer is not needed here.
vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));
import type { Env } from "../src/Env";
import type { ActionContext } from "../src/ActionContext";
import { getPageDetails } from "../src/getPageDetails";
import {
	catalogueHubPageDetailsTarget,
	hubPageDetailsFilters,
	newsShowHubFilter,
	newsShowNameSlug,
	newsShowSlug
} from "../src/hubPageDetails";
import { testEnv } from "./honoTestApp";
import { GetPageDetailsRoute } from "../src/openapiRoutes";
import { pageDetailsParam } from "../src/openapiRouteFactory";

const searchHost = "https://search.example/indexes/test/docs/search";
const episodeUuid = "00112233-4455-4677-8899-aabbccddeeff";

function app() {
	const hono = new Hono<{ Bindings: Env }>();
	hono.get("/pagedetails/:podcastName/:episodeId", (c) => getPageDetails(c as unknown as ActionContext));
	return hono;
}

function env(kvPuts: string[] = []): Env {
	return testEnv({
		apihost: searchHost,
		apikey: "test-search-key",
		shortner: {
			getWithMetadata: async () => ({ value: null, metadata: null }),
			put: async (key: string) => {
				kvPuts.push(key);
			}
		} as unknown as KVNamespace
	} as Partial<Env>);
}

type SearchBody = {
	filter: string;
	search?: string;
	searchFields?: string;
	searchMode?: string;
	select?: string;
	top?: number;
	count?: boolean;
	orderby?: string;
};

/** The hub query itself (empty `search`); a NewsShow lookup is the full-text query before it. */
const hubQueries = (bodies: SearchBody[]) => bodies.filter((b) => b.search === "");
const showLookups = (bodies: SearchBody[]) => bodies.filter((b) => b.search !== "");

function stubSearch(respond: (body: SearchBody) => Response) {
	const bodies: SearchBody[] = [];
	const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
		const body = JSON.parse(String(init?.body)) as SearchBody;
		bodies.push(body);
		return respond(body);
	});
	vi.stubGlobal("fetch", fetchMock);
	return { bodies, fetchMock };
}

function searchJson(value: Record<string, unknown>[], count = value.length): Response {
	return new Response(JSON.stringify({ "@odata.count": count, value }), {
		status: 200,
		headers: { "content-type": "application/json" }
	});
}

const latestReport = {
	id: episodeUuid,
	title: "Evening bulletin",
	seriesName: "Desk News",
	contentKind: "NewsReport",
	release: "2026-10-01T00:00:00Z",
	youtubeId: "abc123def45"
};

describe("GET /pagedetails/news|tv/{name}", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("returns hub details for a news outlet from its newest report and count", async () => {
		const kvPuts: string[] = [];
		const { bodies } = stubSearch(() => searchJson([latestReport], 42));
		const resp = await app().request(`/pagedetails/news/${encodeURIComponent("Desk News")}`, {}, env(kvPuts));
		expect(resp.status).toBe(200);
		const details = (await resp.json()) as Record<string, string>;
		expect(details.title).toBe("Desk News");
		expect(details.description).toBe("Desk News has 42 reports found by CultPodcasts.com");
		expect(details.image).toContain("/og-image?");
		expect(new URL(details.image).searchParams.get("t")).toBe("Desk News");
		expect(details.imageAspect).toBe("wide");
		expect(hubQueries(bodies)).toHaveLength(1);
		expect(hubQueries(bodies)[0]).toMatchObject({
			filter: "(seriesName eq 'Desk News') and (contentKind eq 'NewsReport')",
			orderby: "release desc",
			top: 1,
			count: true
		});
		expect(kvPuts).toEqual([]);
	});

	it("uses TvShowEpisode and the singular noun for a TV show with one episode", async () => {
		const { bodies } = stubSearch(() => searchJson([{ id: episodeUuid, title: "Pilot", contentKind: "TvShowEpisode" }], 1));
		const resp = await app().request("/pagedetails/tv/Nightly", {}, env());
		expect(resp.status).toBe(200);
		const details = (await resp.json()) as Record<string, string | undefined>;
		expect(details).toEqual({ title: "Nightly", description: "Nightly has 1 episode found by CultPodcasts.com" });
		expect(bodies).toHaveLength(1);
		expect(bodies[0].filter).toBe("(seriesName eq 'Nightly') and (contentKind eq 'TvShowEpisode')");
	});

	it("falls back to podcastName when the seriesName query fails", async () => {
		const { bodies } = stubSearch((body) =>
			body.filter.startsWith("(seriesName") ? new Response("{}", { status: 400 }) : searchJson([latestReport], 3)
		);
		const resp = await app().request("/pagedetails/news/Desk%20News", {}, env());
		expect(resp.status).toBe(200);
		expect(hubQueries(bodies).map((b) => b.filter)).toEqual([
			"(seriesName eq 'Desk News') and (contentKind eq 'NewsReport')",
			"(podcastName eq 'Desk News') and (contentKind eq 'NewsReport')"
		]);
	});

	it("keeps 400 No item found for an empty hub and 400 for a search error", async () => {
		stubSearch(() => searchJson([], 0));
		const empty = await app().request("/pagedetails/news/Nobody", {}, env());
		expect(empty.status).toBe(400);
		expect(await empty.text()).toBe("No item found");

		stubSearch(() => new Response("down", { status: 503 }));
		const failed = await app().request("/pagedetails/tv/Nightly", {}, env());
		expect(failed.status).toBe(400);
		expect(await failed.text()).toBe("Search-api error");
	});

	it("escapes quotes in the name and accepts the website's pre-encoded apostrophe", async () => {
		const { bodies } = stubSearch(() => searchJson([latestReport], 2));
		const preEncoded = encodeURIComponent("Jon%27s Desk");
		const resp = await app().request(`/pagedetails/news/${preEncoded}`, {}, env());
		expect(resp.status).toBe(200);
		expect(hubQueries(bodies)[0].filter).toBe("(seriesName eq 'Jon''s Desk') and (contentKind eq 'NewsReport')");
	});

	it("leaves a podcast called news with an episode id on the episode path", async () => {
		const { bodies } = stubSearch(() => searchJson([]));
		const resp = await app().request(`/pagedetails/news/${episodeUuid}`, {}, env());
		expect(resp.status).toBe(400);
		expect(bodies[0].filter).toBe(`(seriesName eq 'news') and (id eq '${episodeUuid}')`);
	});
});

const showId = "5f3c1d52-9a41-4c1e-8f0b-2d7e6a9b1c34";
const otherShowId = "a1b2c3d4-0000-4000-8000-00000000abcd";
const showReport = {
	id: episodeUuid,
	title: "Evening bulletin",
	seriesName: "Desk News",
	newsShowId: showId,
	newsShowName: "Evening Brief",
	contentKind: "NewsReport",
	release: "2026-10-01T00:00:00Z",
	youtubeId: "abc123def45"
};

/** Search stub: the full-text show lookup returns `lookupHits`; a hub query returns the show hub or the org hub. */
function stubShowSearch(lookupHits: Record<string, unknown>[], showCount = 7, orgCount = 40) {
	return stubSearch((body) => {
		if (body.search !== "") {
			return searchJson(lookupHits);
		}
		return body.filter.startsWith("(newsShowId")
			? searchJson([showReport], showCount)
			: searchJson([latestReport], orgCount);
	});
}

/** Roughly how `en.lucene` indexes a name: lower-cased words, `'s` dropped, `Don't` kept as `don't`. */
function indexedTerms(name: string): string[] {
	return name
		.toLowerCase()
		.split(/[^\p{L}\p{N}']+/u)
		.map((term) => term.replace(/'s$/, "").replace(/^'+|'+$/g, ""))
		.filter((term) => term.length > 0);
}

/** Search stub backed by a tiny index: the lookup honours `searchMode` (`all` / `any`) over the shows' indexed terms. */
function stubIndexedShows(shows: { id: string; name: string }[]) {
	return stubSearch((body) => {
		if (body.search === "") {
			return body.filter.startsWith("(newsShowId")
				? searchJson([showReport], 7)
				: searchJson([latestReport], 40);
		}
		const queryTerms = body.search!.toLowerCase().split(/\s+/);
		const hits = shows.filter((show) => {
			const terms = indexedTerms(show.name);
			const found = (term: string) => terms.includes(term);
			return body.searchMode === "all" ? queryTerms.every(found) : queryTerms.some(found);
		});
		return searchJson(hits.map((show) => ({ newsShowId: show.id, newsShowName: show.name })));
	});
}

describe("GET /pagedetails/news/{show} (NewsShow hub)", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("resolves a show slug first and filters its hub on newsShowId, not seriesName", async () => {
		const { bodies } = stubShowSearch([
			{ newsShowId: showId, newsShowName: "Evening Brief" },
			{ newsShowId: showId, newsShowName: "Evening Brief" }
		]);
		const resp = await app().request("/pagedetails/news/evening_brief", {}, env());
		expect(resp.status).toBe(200);
		const details = (await resp.json()) as Record<string, string>;
		expect(details.title).toBe("Evening Brief");
		expect(details.description).toBe("Evening Brief has 7 reports found by CultPodcasts.com");
		expect(new URL(details.image).searchParams.get("t")).toBe("Evening Brief");
		expect(bodies[0]).toMatchObject({
			search: "evening brief",
			searchFields: "newsShowName",
			searchMode: "any",
			select: "newsShowId,newsShowName",
			filter: "(contentKind eq 'NewsReport') and (newsShowId ne null)"
		});
		expect(hubQueries(bodies)).toHaveLength(1);
		expect(hubQueries(bodies)[0]).toMatchObject({
			filter: `(newsShowId eq '${showId}') and (contentKind eq 'NewsReport')`,
			orderby: "release desc",
			top: 1,
			count: true
		});
		expect(hubQueries(bodies)[0].filter).not.toContain("seriesName");
		expect(hubQueries(bodies)[0].filter).not.toContain("podcastName");
	});

	it("resolves a hyphenated slug and a plain show name to the same show", async () => {
		for (const segment of ["evening-brief", "Evening%20Brief"]) {
			const { bodies } = stubShowSearch([{ newsShowId: showId, newsShowName: "Evening Brief" }]);
			const resp = await app().request(`/pagedetails/news/${segment}`, {}, env());
			expect(resp.status).toBe(200);
			expect(hubQueries(bodies)[0].filter).toBe(`(newsShowId eq '${showId}') and (contentKind eq 'NewsReport')`);
			vi.unstubAllGlobals();
		}
	});

	it("keeps the org hub (seriesName, then podcastName) when the segment matches no show slug", async () => {
		const { bodies } = stubShowSearch([{ newsShowId: showId, newsShowName: "Evening Brief Extra" }]);
		const resp = await app().request("/pagedetails/news/Desk%20News", {}, env());
		expect(resp.status).toBe(200);
		expect(showLookups(bodies)).toHaveLength(1);
		expect(hubQueries(bodies).map((b) => b.filter)).toEqual([
			"(seriesName eq 'Desk News') and (contentKind eq 'NewsReport')"
		]);
		expect(((await resp.json()) as Record<string, string>).description).toBe(
			"Desk News has 40 reports found by CultPodcasts.com"
		);
	});

	it("falls back to the org hub when two differently named shows share the slug instead of guessing", async () => {
		// `Evening Brief` and `Evening Brief!` both slug to evening_brief (RPP stores the second as evening_brief_2).
		const { bodies } = stubShowSearch([
			{ newsShowId: showId, newsShowName: "Evening Brief" },
			{ newsShowId: otherShowId, newsShowName: "Evening Brief!" }
		]);
		const resp = await app().request("/pagedetails/news/evening_brief", {}, env());
		expect(resp.status).toBe(200);
		expect(hubQueries(bodies).map((b) => b.filter)).toEqual([
			"(seriesName eq 'evening_brief') and (contentKind eq 'NewsReport')"
		]);
	});

	it("prefers the exact name match over a different show that shares its slug", async () => {
		const { bodies } = stubShowSearch([
			{ newsShowId: otherShowId, newsShowName: "Evening Brief!" },
			{ newsShowId: showId, newsShowName: "Evening Brief" }
		]);
		const resp = await app().request("/pagedetails/news/evening%20brief", {}, env());
		expect(resp.status).toBe(200);
		expect(hubQueries(bodies)[0].filter).toBe(`(newsShowId eq '${showId}') and (contentKind eq 'NewsReport')`);
	});

	it("resolves a possessive show name by name and by slug although the index drops the 's", async () => {
		const todayShow = "11111111-2222-4333-8444-555555555555";
		for (const segment of [encodeURIComponent("Today's Briefing"), "todays_briefing"]) {
			const { bodies } = stubIndexedShows([{ id: todayShow, name: "Today's Briefing" }]);
			const resp = await app().request(`/pagedetails/news/${segment}`, {}, env());
			expect(resp.status, segment).toBe(200);
			expect(hubQueries(bodies)[0].filter, segment).toBe(
				`(newsShowId eq '${todayShow}') and (contentKind eq 'NewsReport')`
			);
			vi.unstubAllGlobals();
		}
	});

	it("resolves an apostrophe name by its slug and keeps the apostrophe in the name query", async () => {
		const panicShow = "22222222-3333-4444-8555-666666666666";
		const first = stubIndexedShows([{ id: panicShow, name: "Don't Panic" }]);
		const byName = await app().request(`/pagedetails/news/${encodeURIComponent("Don't Panic")}`, {}, env());
		expect(byName.status).toBe(200);
		expect(showLookups(first.bodies)[0].search).toBe("Don't Panic");
		vi.unstubAllGlobals();

		const second = stubIndexedShows([{ id: panicShow, name: "Don't Panic" }]);
		const bySlug = await app().request("/pagedetails/news/dont_panic", {}, env());
		expect(bySlug.status).toBe(200);
		expect(hubQueries(second.bodies)[0].filter).toBe(
			`(newsShowId eq '${panicShow}') and (contentKind eq 'NewsReport')`
		);
	});

	it("resolves an accented show name by its accent-stripped slug", async () => {
		const cafeShow = "33333333-4444-4555-8666-777777777777";
		const { bodies } = stubIndexedShows([{ id: cafeShow, name: "Caf\u00E9 Society" }]);
		const resp = await app().request("/pagedetails/news/caf_society", {}, env());
		expect(resp.status).toBe(200);
		expect(hubQueries(bodies)[0].filter).toBe(`(newsShowId eq '${cafeShow}') and (contentKind eq 'NewsReport')`);
	});

	it("resolves a non-Latin show by its name although its slug is an id slug", async () => {
		const name = "\u65B0\u805E";
		const { bodies } = stubShowSearch([{ newsShowId: showId, newsShowName: name }]);
		const resp = await app().request(`/pagedetails/news/${encodeURIComponent(name)}`, {}, env());
		expect(resp.status).toBe(200);
		const details = (await resp.json()) as Record<string, string>;
		expect(details.title).toBe(name);
		expect(hubQueries(bodies)).toHaveLength(1);
		expect(hubQueries(bodies)[0].filter).toBe(`(newsShowId eq '${showId}') and (contentKind eq 'NewsReport')`);
	});

	it("matches a show name ignoring case", async () => {
		const { bodies } = stubShowSearch([{ newsShowId: showId, newsShowName: "\u00C9v\u00E9nement Soir" }]);
		const resp = await app().request(`/pagedetails/news/${encodeURIComponent("\u00E9V\u00C9NEMENT soir")}`, {}, env());
		expect(resp.status).toBe(200);
		expect(hubQueries(bodies)[0].filter).toBe(`(newsShowId eq '${showId}') and (contentKind eq 'NewsReport')`);
	});

	it("lets a show win over a news organisation that shares its name", async () => {
		// Desk News is both an organisation (seriesName on every report) and a show; RPP keys them per kind.
		const { bodies } = stubShowSearch([{ newsShowId: showId, newsShowName: "Desk News" }]);
		const resp = await app().request("/pagedetails/news/Desk%20News", {}, env());
		expect(resp.status).toBe(200);
		expect(hubQueries(bodies).map((b) => b.filter)).toEqual([
			`(newsShowId eq '${showId}') and (contentKind eq 'NewsReport')`
		]);
		expect(((await resp.json()) as Record<string, string>).description).toBe(
			"Desk News has 7 reports found by CultPodcasts.com"
		);
	});

	it("keeps serving the org hub when the show lookup fails upstream", async () => {
		const { bodies } = stubSearch((body) =>
			body.search !== "" ? new Response("{}", { status: 400 }) : searchJson([latestReport], 5)
		);
		const resp = await app().request("/pagedetails/news/Desk%20News", {}, env());
		expect(resp.status).toBe(200);
		expect(hubQueries(bodies)[0].filter).toBe("(seriesName eq 'Desk News') and (contentKind eq 'NewsReport')");
	});

	it("returns 400 No item found for a resolved show whose hub query is empty", async () => {
		stubSearch((body) =>
			body.search !== "" ? searchJson([{ newsShowId: showId, newsShowName: "Evening Brief" }]) : searchJson([], 0)
		);
		const resp = await app().request("/pagedetails/news/evening_brief", {}, env());
		expect(resp.status).toBe(400);
		expect(await resp.text()).toBe("No item found");
	});

	it("never looks up a show for a TV hub", async () => {
		const { bodies } = stubShowSearch([{ newsShowId: showId, newsShowName: "Evening Brief" }]);
		const resp = await app().request("/pagedetails/tv/evening_brief", {}, env());
		expect(resp.status).toBe(200);
		expect(showLookups(bodies)).toEqual([]);
		expect(bodies[0].filter).toBe("(seriesName eq 'evening_brief') and (contentKind eq 'TvShowEpisode')");
	});

	it("keeps a show slug that is not an id on the hub path and an id-like second segment on the episode path", () => {
		expect(catalogueHubPageDetailsTarget("news", "evening_brief")).toEqual({ hub: "news", name: "evening_brief" });
		expect(catalogueHubPageDetailsTarget("news", "panorama")).toEqual({ hub: "news", name: "panorama" });
		expect(catalogueHubPageDetailsTarget("news", episodeUuid)).toBeNull();
		expect(catalogueHubPageDetailsTarget("news", "ABEiM0RVRneImaq7zN3u_w")).toBeNull();
	});
});

describe("news show slugs", () => {
	it("matches RPP FileKeyFactory.GetFileKey for ordinary names", () => {
		expect(newsShowNameSlug("Evening Brief")).toBe("evening_brief");
		expect(newsShowNameSlug("Dateline: London!")).toBe("dateline_london");
		expect(newsShowNameSlug("Don't Panic")).toBe("dont_panic");
		expect(newsShowNameSlug("Two  Spaces")).toBe("twospaces");
	});

	it("falls back to an id slug when the name gives no usable slug", () => {
		expect(newsShowSlug("Evening Brief", showId)).toBe("evening_brief");
		expect(newsShowSlug("\u65B0\u805E", showId)).toBe("id_5f3c1d529a41");
	});

	it("builds the show hub filter with the id escaped", () => {
		expect(newsShowHubFilter(showId)).toBe(`(newsShowId eq '${showId}') and (contentKind eq 'NewsReport')`);
		expect(newsShowHubFilter("a'b")).toBe("(newsShowId eq 'a''b') and (contentKind eq 'NewsReport')");
	});
});

describe("catalogueHubPageDetailsTarget", () => {
	it("only treats news/tv with a non-id name as a hub", () => {
		expect(catalogueHubPageDetailsTarget("news", "NBC News")).toEqual({ hub: "news", name: "NBC News" });
		expect(catalogueHubPageDetailsTarget("tv", " Nightly ")).toEqual({ hub: "tv", name: "Nightly" });
		expect(catalogueHubPageDetailsTarget("film", "Movie")).toBeNull();
		expect(catalogueHubPageDetailsTarget("Desk", "NBC News")).toBeNull();
		expect(catalogueHubPageDetailsTarget("news", episodeUuid)).toBeNull();
		expect(catalogueHubPageDetailsTarget("news", "ABEiM0RVRneImaq7zN3u_w")).toBeNull();
		expect(catalogueHubPageDetailsTarget("news", "  ")).toBeNull();
		expect(catalogueHubPageDetailsTarget("news", "%E0%A4%A")).toEqual({ hub: "news", name: "%E0%A4%A" });
	});

	it("builds kind filters with seriesName then podcastName", () => {
		expect(hubPageDetailsFilters("tv", "O'Neil")).toEqual([
			"(seriesName eq 'O''Neil') and (contentKind eq 'TvShowEpisode')",
			"(podcastName eq 'O''Neil') and (contentKind eq 'TvShowEpisode')"
		]);
	});
});

describe("GET /pagedetails OpenAPI", () => {
	const schema = (GetPageDetailsRoute as unknown as { openApiSchema: any }).openApiSchema;

	it("documents the hub meaning of the path segments", () => {
		expect(schema.request.params).toBe(pageDetailsParam);
		expect(pageDetailsParam.shape.podcastName.description).toContain("`news` / `tv`");
		expect(pageDetailsParam.shape.episodeId.description).toContain("outlet / show name");
	});

	it("documents the news show meaning of the second segment and that a show wins over an organisation", () => {
		const description = pageDetailsParam.shape.episodeId.description ?? "";
		expect(description).toContain("news show name or slug");
		expect(description).toContain("A news show wins over a news organisation");
		expect(schema.description).toContain("newsShowId");
		expect(schema.description).toContain("A news show wins over a news organisation");
	});

	it("documents the plain-text 400 next to the 200", () => {
		expect(schema.responses[200].content["application/json"]).toBeDefined();
		expect(schema.responses[400].content["text/plain"]).toBeDefined();
		expect(schema.responses[400].description).toContain("No item found");
	});
});
