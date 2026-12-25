import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";

// openapiRoutes pulls in the og-image route; its wasm renderer is not needed here.
vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));
import type { Env } from "../src/Env";
import { GuidService } from "../src/guid-service";
import type { ActionContext } from "../src/ActionContext";
import { getNewsNestedPageDetails, getNewsShowItemPageDetails, getPageDetails } from "../src/getPageDetails";
import {
	catalogueHubPageDetailsTarget,
	hubPageDetailsFilters,
	isCatalogueIdSegment,
	newsShowHubFilter,
	newsShowNameSlug,
	newsShowSlug
} from "../src/hubPageDetails";
import { testEnv } from "./honoTestApp";
import { GetNewsNestedPageDetailsRoute, GetNewsShowItemPageDetailsRoute, GetPageDetailsRoute } from "../src/openapiRoutes";
import { newsNestedPageDetailsParam, newsShowItemPageDetailsParam, pageDetailsParam } from "../src/openapiRouteFactory";

const searchHost = "https://search.example/indexes/test/docs/search";
const episodeUuid = "00112233-4455-4677-8899-aabbccddeeff";

function app() {
	const hono = new Hono<{ Bindings: Env }>();
	hono.get("/pagedetails/:podcastName/:episodeId", (c) => getPageDetails(c as unknown as ActionContext));
	hono.get("/pagedetails/news/:outlet/:second", (c) => getNewsNestedPageDetails(c as unknown as ActionContext));
	hono.get("/pagedetails/news/:outlet/:show/:id", (c) => getNewsShowItemPageDetails(c as unknown as ActionContext));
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

type CatalogueShow = { id: string; name: string; org: string; reports: number };
type CatalogueReport = { id: string; org: string; show?: { id: string; name: string }; title: string };

const shows: Record<string, CatalogueShow> = {
	panorama: { id: "11111111-1111-4111-8111-111111111111", name: "Panorama", org: "BBC News", reports: 24 },
	currentAffair: {
		id: "22222222-2222-4222-8222-222222222222",
		name: "A Current Affair",
		org: "9 News Australia",
		reports: 34
	},
	nightline: { id: "33333333-3333-4333-8333-333333333333", name: "Nightline", org: "ABC News", reports: 12 },
	twentyTwenty: { id: "44444444-4444-4444-8444-444444444444", name: "20/20", org: "ABC News", reports: 9 },
	fortyEight: { id: "55555555-5555-4555-8555-555555555555", name: "48 Hours", org: "CBS News", reports: 18 }
};
const catalogue = Object.values(shows);
const deskOrgReports = 70;

/** The organisation a lookup / hub / item filter names (`seriesName` or `podcastName` equals). */
function filterOrganisation(filter: string): string | undefined {
	return /\((?:seriesName|podcastName) eq '((?:[^']|'')*)'\)/.exec(filter)?.[1]?.replaceAll("''", "'");
}

/** Roughly how `en.lucene` indexes a name: lower-cased words, `'s` dropped, `Don't` kept as `don't`. */
function indexedTerms(name: string): string[] {
	return name
		.toLowerCase()
		.split(/[^\p{L}\p{N}']+/u)
		.map((term) => term.replace(/'s$/, "").replace(/^'+|'+$/g, ""))
		.filter((term) => term.length > 0);
}

type CatalogueOptions = {
	shows?: CatalogueShow[];
	reports?: CatalogueReport[];
	/** True when the live index has no `seriesName` field: every `seriesName` filter is refused with a 400. */
	legacyIndex?: boolean;
	/** Status of the full-text show lookup instead of the catalogue answer. */
	lookupStatus?: number;
};

/** Search stub backed by a tiny catalogue: the show lookup (full text, organisation scoped), the hubs and the item lookup. */
function stubCatalogue(options: CatalogueOptions = {}) {
	const available = options.shows ?? catalogue;
	const reports = options.reports ?? [];
	return stubSearch((body) => {
		if (options.legacyIndex && body.filter.includes("seriesName")) {
			return new Response("{}", { status: 400 });
		}
		const organisation = filterOrganisation(body.filter);
		if (body.search !== "") {
			if (options.lookupStatus) {
				return new Response("{}", { status: options.lookupStatus });
			}
			const queryTerms = body.search!.toLowerCase().split(/\s+/);
			const hits = available.filter(
				(show) => show.org === organisation && indexedTerms(show.name).some((term) => queryTerms.includes(term))
			);
			return searchJson(hits.map((show) => ({ newsShowId: show.id, newsShowName: show.name })));
		}
		const hubShowId = /^\(newsShowId eq '([^']*)'\)/.exec(body.filter)?.[1];
		if (hubShowId) {
			const show = available.find((candidate) => candidate.id === hubShowId);
			return show
				? searchJson([{ ...showReport, seriesName: show.org, newsShowId: show.id, newsShowName: show.name }], show.reports)
				: searchJson([], 0);
		}
		const itemId = /\(id eq '([^']*)'\)/.exec(body.filter)?.[1];
		if (itemId) {
			const report = reports.find((candidate) => candidate.id === itemId && candidate.org === organisation);
			return searchJson(
				report
					? [
							{
								id: report.id,
								title: report.title,
								seriesName: report.org,
								contentKind: "NewsReport",
								release: "2026-10-01T00:00:00Z",
								...(report.show ? { newsShowId: report.show.id, newsShowName: report.show.name } : {})
							}
						]
					: []
			);
		}
		return organisation && catalogue.some((show) => show.org === organisation)
			? searchJson([latestReport], deskOrgReports)
			: searchJson([], 0);
	});
}

const nested = (outlet: string, show: string) =>
	`/pagedetails/news/${encodeURIComponent(outlet)}/${encodeURIComponent(show)}`;

describe("GET /pagedetails/news/{outlet}/{show} (nested NewsShow hub, RPP #1652)", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it.each(Object.values(shows))("serves the $name hub under $org from newsShowId, titled with the show", async (show) => {
		const { bodies } = stubCatalogue();
		const resp = await app().request(nested(show.org, show.name), {}, env());
		expect(resp.status).toBe(200);
		const details = (await resp.json()) as Record<string, string>;
		expect(details.title).toBe(show.name);
		expect(details.description).toBe(`${show.name} has ${show.reports} reports found by CultPodcasts.com`);
		expect(new URL(details.image).searchParams.get("t")).toBe(show.name);
		expect(showLookups(bodies)).toHaveLength(1);
		expect(showLookups(bodies)[0]).toMatchObject({
			searchFields: "newsShowName",
			searchMode: "any",
			select: "newsShowId,newsShowName"
		});
		expect(filterOrganisation(showLookups(bodies)[0].filter)).toBe(show.org);
		expect(hubQueries(bodies)).toHaveLength(1);
		expect(hubQueries(bodies)[0]).toMatchObject({
			filter: `(newsShowId eq '${show.id}') and (contentKind eq 'NewsReport')`,
			orderby: "release desc",
			top: 1,
			count: true
		});
		expect(hubQueries(bodies)[0].filter).not.toContain("seriesName");
	});

	it("resolves a show by case-insensitive name and by its hyphen / underscore slug within the outlet", async () => {
		for (const segment of ["a current affair", "A_Current_Affair", "a-current-affair", "a_current_affair"]) {
			const { bodies } = stubCatalogue();
			const resp = await app().request(nested("9 News Australia", segment), {}, env());
			expect(resp.status, segment).toBe(200);
			expect(hubQueries(bodies)[0].filter, segment).toBe(
				`(newsShowId eq '${shows.currentAffair.id}') and (contentKind eq 'NewsReport')`
			);
			vi.unstubAllGlobals();
		}
	});

	it("does not leak a show of another organisation: the slug under the wrong outlet is not found", async () => {
		const { bodies } = stubCatalogue();
		const resp = await app().request(nested("CBS News", "Panorama"), {}, env());
		expect(resp.status).toBe(400);
		expect(await resp.text()).toBe("No item found");
		expect(filterOrganisation(showLookups(bodies)[0].filter)).toBe("CBS News");
		expect(hubQueries(bodies)).toEqual([]);
	});

	it("is not found, and not the organisation hub, for an unknown show under a known outlet", async () => {
		const { bodies } = stubCatalogue();
		const resp = await app().request(nested("BBC News", "Newsnight"), {}, env());
		expect(resp.status).toBe(400);
		expect(await resp.text()).toBe("No item found");
		expect(hubQueries(bodies)).toEqual([]);
	});

	it("is not found for a show under an unknown outlet", async () => {
		stubCatalogue();
		const resp = await app().request(nested("Nobody News", "Panorama"), {}, env());
		expect(resp.status).toBe(400);
		expect(await resp.text()).toBe("No item found");
	});

	it("does not guess when two different shows of the outlet share the slug", async () => {
		const brief = { id: showId, name: "Evening Brief", org: "Desk News", reports: 3 };
		const bang = { id: "a1b2c3d4-0000-4000-8000-00000000abcd", name: "Evening Brief!", org: "Desk News", reports: 4 };
		const { bodies } = stubCatalogue({ shows: [brief, bang] });
		const bySlug = await app().request(nested("Desk News", "evening_brief"), {}, env());
		expect(bySlug.status).toBe(400);
		expect(await bySlug.text()).toBe("No item found");
		expect(hubQueries(bodies)).toEqual([]);
		vi.unstubAllGlobals();

		// The exact name still wins over the slug sibling.
		const exact = stubCatalogue({ shows: [brief, bang] });
		const byName = await app().request(nested("Desk News", "Evening Brief"), {}, env());
		expect(byName.status).toBe(200);
		expect(hubQueries(exact.bodies)[0].filter).toBe(`(newsShowId eq '${showId}') and (contentKind eq 'NewsReport')`);
	});

	it("falls back to podcastName for the outlet when the live index has no seriesName", async () => {
		const { bodies } = stubCatalogue({ legacyIndex: true });
		const resp = await app().request(nested("ABC News", "Nightline"), {}, env());
		expect(resp.status).toBe(200);
		expect(showLookups(bodies).map((b) => b.filter.includes("podcastName"))).toEqual([false, true]);
		expect(hubQueries(bodies)[0].filter).toBe(
			`(newsShowId eq '${shows.nightline.id}') and (contentKind eq 'NewsReport')`
		);
	});

	it("answers Search-api error when the show lookup fails upstream, never the organisation hub", async () => {
		const { bodies } = stubCatalogue({ lookupStatus: 503 });
		const resp = await app().request(nested("BBC News", "Panorama"), {}, env());
		expect(resp.status).toBe(400);
		expect(await resp.text()).toBe("Search-api error");
		expect(hubQueries(bodies)).toEqual([]);
	});

	it("returns No item found for a resolved show whose hub query is empty", async () => {
		stubSearch((body) =>
			body.search !== ""
				? searchJson([{ newsShowId: shows.panorama.id, newsShowName: "Panorama" }])
				: searchJson([], 0)
		);
		const resp = await app().request(nested("BBC News", "Panorama"), {}, env());
		expect(resp.status).toBe(400);
		expect(await resp.text()).toBe("No item found");
	});

	it("escapes an apostrophe in the outlet and accepts the website's pre-encoded one", async () => {
		const outlet = "Jon's Desk";
		const { bodies } = stubSearch((body) =>
			body.search !== "" ? searchJson([{ newsShowId: showId, newsShowName: "Evening Brief" }]) : searchJson([showReport], 2)
		);
		const preEncoded = encodeURIComponent(outlet.replaceAll("'", "%27"));
		const resp = await app().request(`/pagedetails/news/${preEncoded}/Evening%20Brief`, {}, env());
		expect(resp.status).toBe(200);
		expect(showLookups(bodies)[0].filter).toContain("(seriesName eq 'Jon''s Desk')");
	});
});

describe("flat GET /pagedetails/news/{name} no longer resolves a show (RPP #1652)", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("treats a show name on its own as an organisation: no show lookup, no newsShowId hub", async () => {
		const { bodies } = stubCatalogue();
		const resp = await app().request("/pagedetails/news/Panorama", {}, env());
		expect(resp.status).toBe(400);
		expect(await resp.text()).toBe("No item found");
		expect(showLookups(bodies)).toEqual([]);
		expect(bodies.map((b) => b.filter)).toEqual(["(seriesName eq 'Panorama') and (contentKind eq 'NewsReport')"]);
	});

	it("still serves a news organisation hub from seriesName without looking up shows", async () => {
		const { bodies } = stubCatalogue();
		const resp = await app().request("/pagedetails/news/BBC%20News", {}, env());
		expect(resp.status).toBe(200);
		const details = (await resp.json()) as Record<string, string>;
		expect(details.title).toBe("BBC News");
		expect(details.description).toBe(`BBC News has ${deskOrgReports} reports found by CultPodcasts.com`);
		expect(showLookups(bodies)).toEqual([]);
		expect(bodies.map((b) => b.filter)).toEqual(["(seriesName eq 'BBC News') and (contentKind eq 'NewsReport')"]);
	});

	it("serves an organisation that shares a show's name from seriesName: the org hub is no longer shadowed", async () => {
		const { bodies } = stubSearch(() => searchJson([latestReport], 40));
		const resp = await app().request("/pagedetails/news/Desk%20News", {}, env());
		expect(resp.status).toBe(200);
		expect(showLookups(bodies)).toEqual([]);
		expect(bodies[0].filter).toBe("(seriesName eq 'Desk News') and (contentKind eq 'NewsReport')");
	});
});

describe("GET /pagedetails/news/{outlet}/{second}: show hub vs desk item (RPP #1652)", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	const deskReport = (id: string): CatalogueReport => ({ id, org: "BBC News", title: "Desk bulletin" });

	it("treats a UUID second segment as a desk item of the outlet, not a show", async () => {
		const kvPuts: string[] = [];
		const { bodies } = stubCatalogue({ reports: [deskReport(episodeUuid)] });
		const resp = await app().request(nested("BBC News", episodeUuid), {}, env(kvPuts));
		expect(resp.status).toBe(200);
		const details = (await resp.json()) as Record<string, string>;
		expect(details.title).toBe("Desk bulletin | BBC News");
		expect(bodies.map((b) => b.filter)).toEqual([`(seriesName eq 'BBC News') and (id eq '${episodeUuid}')`]);
		expect(showLookups(bodies)).toEqual([]);
		expect(kvPuts).toHaveLength(1);
	});

	it("treats a catalogue short id second segment as a desk item too", async () => {
		const shortId = "MyIRAFVEd0aImaq7zN3u-w"; // GuidService.toBase64(guid)
		const guid = "00112233-4455-4677-8899-aabbccddeeff";
		expect(isCatalogueIdSegment(shortId)).toBe(true);
		const { bodies } = stubCatalogue({ reports: [deskReport(guid)] });
		const resp = await app().request(nested("BBC News", shortId), {}, env());
		expect(resp.status).toBe(200);
		expect(bodies[0].filter).toBe(`(seriesName eq 'BBC News') and (id eq '${guid}')`);
		expect(isCatalogueIdSegment(guid)).toBe(true);
	});

	it("treats a name second segment as a show hub, not a desk item", async () => {
		const { bodies } = stubCatalogue();
		const resp = await app().request(nested("BBC News", "Panorama"), {}, env());
		expect(resp.status).toBe(200);
		expect(showLookups(bodies)).toHaveLength(1);
		expect(bodies.some((b) => b.filter.includes("(id eq"))).toBe(false);
	});

	it("keeps the plain /pagedetails/{outlet}/{id} desk item path working", async () => {
		const { bodies } = stubCatalogue({ reports: [deskReport(episodeUuid)] });
		const resp = await app().request(`/pagedetails/BBC%20News/${episodeUuid}`, {}, env());
		expect(resp.status).toBe(200);
		expect(bodies[0].filter).toBe(`(seriesName eq 'BBC News') and (id eq '${episodeUuid}')`);
	});

	it("answers No item found for a desk item that does not exist", async () => {
		stubCatalogue();
		const resp = await app().request(nested("BBC News", episodeUuid), {}, env());
		expect(resp.status).toBe(400);
		expect(await resp.text()).toBe("No item found");
	});

	it("classifies the second segment with the id rule: ids are items, names and near-ids are shows", () => {
		expect(isCatalogueIdSegment(episodeUuid)).toBe(true);
		expect(isCatalogueIdSegment("Panorama")).toBe(false);
		expect(isCatalogueIdSegment("48 Hours")).toBe(false);
		expect(isCatalogueIdSegment("a_current_affair")).toBe(false);
	});
});

describe("GET /pagedetails/news/{outlet}/{show}/{id} (nested show item, RPP #1652)", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	const panorama = { id: shows.panorama.id, name: "Panorama" };
	const item = (overrides: Partial<CatalogueReport> = {}): CatalogueReport => ({
		id: episodeUuid,
		org: "BBC News",
		show: panorama,
		title: "Inside the inquiry",
		...overrides
	});
	const itemPath = (outlet: string, show: string, id = episodeUuid) =>
		`/pagedetails/news/${encodeURIComponent(outlet)}/${encodeURIComponent(show)}/${id}`;

	it("serves a report under its own outlet and show, by show name or slug", async () => {
		for (const show of ["Panorama", "panorama"]) {
			const kvPuts: string[] = [];
			const { bodies } = stubCatalogue({ reports: [item()] });
			const resp = await app().request(itemPath("BBC News", show), {}, env(kvPuts));
			expect(resp.status, show).toBe(200);
			const details = (await resp.json()) as Record<string, string>;
			expect(details.title).toBe("Inside the inquiry | BBC News");
			// One item lookup under the outlet: the same search backs the show check and the page details.
			expect(bodies.map((b) => b.filter)).toEqual([`(seriesName eq 'BBC News') and (id eq '${episodeUuid}')`]);
			expect(kvPuts).toHaveLength(1);
			vi.unstubAllGlobals();
		}
	});

	it("serves reports of the other shows under their own outlets", async () => {
		for (const show of [shows.currentAffair, shows.nightline, shows.twentyTwenty, shows.fortyEight]) {
			stubCatalogue({ reports: [item({ org: show.org, show: { id: show.id, name: show.name } })] });
			const resp = await app().request(itemPath(show.org, show.name), {}, env());
			expect(resp.status, show.name).toBe(200);
			vi.unstubAllGlobals();
		}
	});

	it("answers No item found when the report belongs to a different show of the same outlet", async () => {
		const kvPuts: string[] = [];
		stubCatalogue({ reports: [item({ show: { id: shows.nightline.id, name: "Nightline" }, org: "ABC News" })] });
		const resp = await app().request(itemPath("ABC News", "20/20"), {}, env(kvPuts));
		expect(resp.status).toBe(400);
		expect(await resp.text()).toBe("No item found");
		expect(kvPuts).toEqual([]);
	});

	it("answers No item found for a desk report (no show) under a show path", async () => {
		stubCatalogue({ reports: [item({ show: undefined })] });
		const resp = await app().request(itemPath("BBC News", "Panorama"), {}, env());
		expect(resp.status).toBe(400);
		expect(await resp.text()).toBe("No item found");
	});

	it("answers No item found when the report sits under another outlet", async () => {
		stubCatalogue({ reports: [item()] });
		const resp = await app().request(itemPath("CBS News", "Panorama"), {}, env());
		expect(resp.status).toBe(400);
		expect(await resp.text()).toBe("No item found");
	});

	it("answers No item found when the id is not an episode id", async () => {
		const { bodies } = stubCatalogue({ reports: [item()] });
		const resp = await app().request(itemPath("BBC News", "Panorama", "not-an-id"), {}, env());
		expect(resp.status).toBe(400);
		expect(await resp.text()).toBe("No item found");
		expect(bodies).toEqual([]);
	});

	it("does not let a cached KV record bypass the show check", async () => {
		const puts: string[] = [];
		stubCatalogue({ reports: [item({ show: { id: shows.nightline.id, name: "Nightline" } })] });
		const kvEnv = testEnv({
			apihost: searchHost,
			apikey: "test-search-key",
			shortner: {
				getWithMetadata: async () => ({
					value: "BBC%20News/id",
					metadata: { episodeTitle: "Cached title", releaseDate: "01/10/2026" }
				}),
				put: async (key: string) => {
					puts.push(key);
				}
			} as unknown as KVNamespace
		} as Partial<Env>);
		const mismatch = await app().request(itemPath("BBC News", "Panorama"), {}, kvEnv);
		expect(mismatch.status).toBe(400);
		expect(await mismatch.text()).toBe("No item found");
		const match = await app().request(itemPath("BBC News", "Nightline"), {}, kvEnv);
		expect(match.status).toBe(200);
		expect(((await match.json()) as Record<string, string>).title).toBe("Cached title | BBC News");
		expect(puts).toEqual([]);
	});

	it("answers Search-api error when the item lookup fails upstream", async () => {
		stubSearch(() => new Response("down", { status: 503 }));
		const resp = await app().request(itemPath("BBC News", "Panorama"), {}, env());
		expect(resp.status).toBe(400);
		expect(await resp.text()).toBe("Search-api error");
	});
});

describe("TV hubs are untouched by the nested news routes", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("serves /pagedetails/tv/{name} from seriesName and TvShowEpisode with no show lookup", async () => {
		const { bodies } = stubSearch(() => searchJson([{ id: episodeUuid, title: "Pilot", contentKind: "TvShowEpisode" }], 24));
		const resp = await app().request("/pagedetails/tv/Panorama", {}, env());
		expect(resp.status).toBe(200);
		expect(((await resp.json()) as Record<string, string>).description).toBe(
			"Panorama has 24 episodes found by CultPodcasts.com"
		);
		expect(bodies.map((b) => b.filter)).toEqual(["(seriesName eq 'Panorama') and (contentKind eq 'TvShowEpisode')"]);
		expect(showLookups(bodies)).toEqual([]);
	});

	it("keeps a news name that is not an id on the hub path and an id-like second segment on the episode path", () => {
		expect(catalogueHubPageDetailsTarget("news", "Panorama")).toEqual({ hub: "news", name: "Panorama" });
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

describe("page details: require a well-formed id", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	const hit = (id = episodeUuid) =>
		searchJson([{ id, title: "Evening bulletin", release: "2026-10-01T00:00:00Z" }]);

	it("looks up a GUID of any version or case, and a catalogue short id", async () => {
		const ids = [
			episodeUuid,
			episodeUuid.toUpperCase(),
			"00112233-4455-0677-0899-aabbccddeeff",
			new GuidService().toBase64(episodeUuid),
			new GuidService().toCatalogueShortId(episodeUuid, "NewsReport")
		];
		for (const id of ids) {
			// A short id is looked up by the GUID it encodes; a GUID is looked up in lower case.
			const lookedUp = id.length === 36 ? id.toLowerCase() : episodeUuid;
			const { bodies } = stubSearch(() => hit(lookedUp));
			const resp = await app().request(`/pagedetails/Show/${id}`, {}, env());
			expect(resp.status, id).toBe(200);
			expect(bodies.map((b) => b.filter)).toEqual([`(seriesName eq 'Show') and (id eq '${lookedUp}')`]);
			vi.unstubAllGlobals();
		}
	});

	const shortIds = () => [
		new GuidService().toBase64(episodeUuid),
		new GuidService().toCatalogueShortId(episodeUuid, "Film"),
		new GuidService().toCatalogueShortId(episodeUuid, "TvShowEpisode"),
		new GuidService().toCatalogueShortId(episodeUuid, "NewsReport")
	];

	/** A KV double that keeps what was stored, so both the key and the link value can be read. */
	function linkStore() {
		const puts: [string, string][] = [];
		const e = env();
		e.shortner = {
			getWithMetadata: async () => ({ value: null, metadata: null }),
			put: async (key: string, value: string) => {
				puts.push([key, value]);
			}
		} as unknown as KVNamespace;
		return { e, puts };
	}

	it("stores the link under the GUID's key, pointing at the GUID, on the plain route", async () => {
		for (const id of [episodeUuid, ...shortIds()]) {
			stubSearch(() => hit());
			const { e, puts } = linkStore();
			const resp = await app().request(`/pagedetails/My%20Show%20(UK)/${id}`, {}, e);
			expect(resp.status, id).toBe(200);
			expect(puts, id).toEqual([
				[new GuidService().toBase64(episodeUuid), `My%20Show%20%28UK%29/${episodeUuid}`]
			]);
			vi.unstubAllGlobals();
		}
	});

	it("resolves a short id on a nested news item route too", async () => {
		const id = new GuidService().toCatalogueShortId(episodeUuid, "NewsReport");
		const { bodies } = stubSearch(() => hit());
		const { e, puts } = linkStore();
		const resp = await app().request(`/pagedetails/news/Outlet/${id}`, {}, e);
		expect(resp.status).toBe(200);
		expect(bodies.map((b) => b.filter)).toEqual([`(seriesName eq 'Outlet') and (id eq '${episodeUuid}')`]);
		expect(puts).toEqual([[new GuidService().toBase64(episodeUuid), `Outlet/${episodeUuid}`]]);
	});

	it("looks up and stores an upper-case requested id in lower case, as live search matches the id", async () => {
		const { bodies } = stubSearch(() => hit(episodeUuid));
		const { e, puts } = linkStore();
		const resp = await app().request(`/pagedetails/Show/${episodeUuid.toUpperCase()}`, {}, e);
		expect(resp.status).toBe(200);
		expect(bodies.map((b) => b.filter)).toEqual([`(seriesName eq 'Show') and (id eq '${episodeUuid}')`]);
		expect(puts).toEqual([[new GuidService().toBase64(episodeUuid), `Show/${episodeUuid}`]]);
	});

	it("stores a link only when the item found has the requested id", async () => {
		for (const foundId of ["ffffffff-4455-4677-8899-aabbccddeeff", undefined]) {
			const kvPuts: string[] = [];
			stubSearch(() => searchJson([{ id: foundId, title: "Evening bulletin" }]));
			const resp = await app().request(`/pagedetails/Show/${episodeUuid}`, {}, env(kvPuts));
			expect(resp.status, String(foundId)).toBe(400);
			expect(kvPuts).toEqual([]);
			vi.unstubAllGlobals();
		}
	});

	it("answers No item found, without a lookup or a stored link, for any other id", async () => {
		const ids = [
			"abc",
			"not-an-id",
			"00112233445546778899aabbccddeeff",
			`${episodeUuid} `,
			`${episodeUuid}x`,
			"O'Hara",
			"ABEiM0RVRneImaq7zN3u_"
		];
		for (const id of ids) {
			const kvPuts: string[] = [];
			const { fetchMock } = stubSearch(() => hit());
			const resp = await app().request(`/pagedetails/Show/${encodeURIComponent(id)}`, {}, env(kvPuts));
			expect(resp.status, id).toBe(400);
			expect(await resp.text()).toBe("No item found");
			expect(fetchMock).not.toHaveBeenCalled();
			expect(kvPuts).toEqual([]);
			vi.unstubAllGlobals();
		}
	});
});

describe("GET /pagedetails OpenAPI", () => {
	const schema = (GetPageDetailsRoute as unknown as { openApiSchema: any }).openApiSchema;

	it("documents the hub meaning of the path segments", () => {
		expect(schema.request.params).toBe(pageDetailsParam);
		expect(pageDetailsParam.shape.podcastName.description).toContain("`news` / `tv`");
		expect(pageDetailsParam.shape.episodeId.description).toContain("outlet / show name");
	});

	it("documents that a flat news name is only an organisation and a show is reached nested under its outlet", () => {
		const description = pageDetailsParam.shape.episodeId.description ?? "";
		expect(description).toContain("always a news organisation");
		expect(description).toContain("/pagedetails/news/{outlet}/{show}");
		expect(schema.description).toContain("no longer resolves");
		expect(schema.description).not.toContain("A news show wins over a news organisation");
	});

	it("documents the nested hub / desk item route and the nested show item route as public", () => {
		const hub = (GetNewsNestedPageDetailsRoute as unknown as { openApiSchema: any }).openApiSchema;
		const showItem = (GetNewsShowItemPageDetailsRoute as unknown as { openApiSchema: any }).openApiSchema;
		expect(hub.request.params).toBe(newsNestedPageDetailsParam);
		expect(hub.description).toContain("never the organisation hub");
		expect(newsNestedPageDetailsParam.shape.second.description).toContain("desk item");
		expect(showItem.request.params).toBe(newsShowItemPageDetailsParam);
		expect(showItem.description).toContain("`No item found`");
		expect(showItem.responses[400].content["text/plain"]).toBeDefined();
	});

	it("documents the plain-text 400 next to the 200", () => {
		expect(schema.responses[200].content["application/json"]).toBeDefined();
		expect(schema.responses[400].content["text/plain"]).toBeDefined();
		expect(schema.responses[400].description).toContain("No item found");
	});
});
