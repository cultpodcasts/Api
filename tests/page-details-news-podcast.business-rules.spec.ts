import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";

// openapiRoutes pulls in the og-image route; its wasm renderer is not needed here.
vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));
import type { ActionContext } from "../src/ActionContext";
import type { Env } from "../src/Env";
import { getNewsNestedPageDetails, getNewsShowItemPageDetails, getPageDetails } from "../src/getPageDetails";
import { GuidService } from "../src/guid-service";
import { testEnv } from "./honoTestApp";

const episodeId = "00112233-4455-4677-8899-aabbccddeeff";
const showId = "5f3c1d52-9a41-4c1e-8f0b-2d7e6a9b1c34";

const episode = {
	id: episodeId,
	title: "Inside the story",
	seriesName: "In The News",
	newsOrganisationName: "Desk News",
	contentKind: "Episode",
	release: "2026-10-03T00:00:00Z"
};

const report = {
	id: "11112222-3333-4444-8555-666677778888",
	title: "Evening bulletin",
	seriesName: "Desk News",
	newsShowId: showId,
	newsShowName: "In The News",
	contentKind: "NewsReport",
	release: "2026-10-01T00:00:00Z"
};

type Index = { shows?: boolean; reports?: number; episodes?: number; podcastStatus?: number; found?: object };

/** Answers each page query from what the index is said to hold. */
function indexEnv(index: Index, overrides: Partial<Env> = {}) {
	const filters: string[] = [];
	const links: string[] = [];
	const answer = (count: number, value: object) =>
		Response.json({ "@odata.count": count, value: count > 0 ? [value] : [] });
	const search = {
		fetch: async (_url: string, init: RequestInit) => {
			const body = JSON.parse(String(init.body)) as { filter: string; select?: string };
			filters.push(body.filter);
			if (body.filter.includes("newsOrganisationName")) {
				return index.podcastStatus
					? new Response("{}", { status: index.podcastStatus })
					: answer(index.episodes ?? 0, episode);
			}
			if (body.filter.includes("(id eq ")) {
				const underPodcast = body.filter.includes("(seriesName eq 'In The News')");
				const hit = underPodcast ? index.found : index.shows ? report : undefined;
				return answer(hit ? 1 : 0, hit ?? {});
			}
			if (body.select) {
				return answer(index.shows ? 1 : 0, report);
			}
			return answer(index.reports ?? 0, report);
		}
	} as unknown as Fetcher;
	const env = testEnv({
		apihost: "https://search.example/indexes/test/docs/search",
		apikey: "test-search-key",
		searchPrimaryEngine: "d1",
		SEARCH: search,
		shortner: {
			getWithMetadata: async () => ({ value: null, metadata: null }),
			put: async (_key: string, value: string) => {
				links.push(value);
			}
		} as unknown as KVNamespace,
		...overrides
	});
	return { env, filters, links };
}

function get(path: string, env: Env) {
	const hono = new Hono<{ Bindings: Env }>();
	hono.get("/pagedetails/:podcastName/:episodeId", (c) => getPageDetails(c as unknown as ActionContext));
	hono.get("/pagedetails/news/:outlet/:second", (c) => getNewsNestedPageDetails(c as unknown as ActionContext));
	hono.get("/pagedetails/news/:outlet/:show/:id", (c) => getNewsShowItemPageDetails(c as unknown as ActionContext));
	return hono.request(path, {}, env);
}

const hubPath = "/pagedetails/news/Desk%20News/In%20The%20News";
const itemPath = (id: string) => `${hubPath}/${id}`;

describe("news podcast pages under a news organisation (ADR 0008)", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("serves a news podcast hub at the organisation's show address", async () => {
		const { env, filters } = indexEnv({ episodes: 4 });
		const resp = await get(hubPath, env);
		expect(resp.status).toBe(200);
		expect(await resp.json()).toMatchObject({
			title: "In The News",
			description: "In The News has 4 episodes found by CultPodcasts.com"
		});
		expect(filters.at(-1)).toBe(
			"(seriesName eq 'In The News') and (newsOrganisationName eq 'Desk News') and (contentKind eq 'Episode')"
		);
	});

	it("gives a show and a podcast sharing a name one page counting both", async () => {
		const { env } = indexEnv({ shows: true, reports: 2, episodes: 1 });
		const resp = await get(hubPath, env);
		expect(await resp.json()).toMatchObject({
			title: "In The News",
			description: "In The News has 2 reports and 1 episode found by CultPodcasts.com"
		});
	});

	it("leaves a show page as it was when the organisation has no podcast of the name", async () => {
		const { env } = indexEnv({ shows: true, reports: 2 });
		const resp = await get(hubPath, env);
		expect(await resp.json()).toMatchObject({ description: "In The News has 2 reports found by CultPodcasts.com" });
	});

	it("behaves as before on a search index that does not know the organisation field", async () => {
		const show = indexEnv({ shows: true, reports: 2, podcastStatus: 400 });
		expect((await get(hubPath, show.env)).status).toBe(200);
		const unknown = indexEnv({ podcastStatus: 400 });
		const resp = await get(hubPath, unknown.env);
		expect(resp.status).toBe(400);
		expect(await resp.text()).toBe("No item found");
	});

	it("reports a failed podcast lookup as a search error, not a missing page", async () => {
		const { env } = indexEnv({ podcastStatus: 503 });
		const resp = await get(hubPath, env);
		expect(resp.status).toBe(400);
		expect(await resp.text()).not.toBe("No item found");
	});

	it("never asks Azure for news podcasts", async () => {
		const azureFilters: string[] = [];
		vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
			azureFilters.push((JSON.parse(String(init.body)) as { filter: string }).filter);
			return Response.json({ "@odata.count": 0, value: [] });
		});
		const { env, filters } = indexEnv({ episodes: 4 }, { searchPrimaryEngine: "azure" });
		for (const path of [hubPath, itemPath(episodeId), "/pagedetails/news/Desk%20News"]) {
			expect((await get(path, env)).status).toBe(400);
		}
		expect(filters).toEqual([]);
		expect(azureFilters.some((f) => f.includes("newsOrganisationName"))).toBe(false);
	});

	it("gives an organisation with only podcasts a hub", async () => {
		const { env } = indexEnv({ episodes: 3 });
		const resp = await get("/pagedetails/news/Desk%20News", env);
		expect(await resp.json()).toMatchObject({
			title: "Desk News",
			description: "Desk News has 3 episodes found by CultPodcasts.com"
		});
	});

	it.each([
		["GUID", episodeId],
		["short id", new GuidService().toBase64(episodeId)]
	])("serves a news podcast episode by %s under its organisation", async (_, id) => {
		const { env, links } = indexEnv({ found: episode });
		const resp = await get(itemPath(id), env);
		expect(resp.status).toBe(200);
		expect(await resp.json()).toMatchObject({ title: "Inside the story | In The News" });
		expect(links).toEqual([`In%20The%20News/${episodeId}`]);
	});

	it.each([
		["another organisation's podcast", { ...episode, newsOrganisationName: "Other News" }],
		["a standalone podcast", { ...episode, newsOrganisationName: undefined }]
	])("does not serve an episode of %s under the organisation", async (_, found) => {
		const { env, links } = indexEnv({ found });
		const resp = await get(itemPath(episodeId), env);
		expect(resp.status).toBe(400);
		expect(await resp.text()).toBe("No item found");
		expect(links).toEqual([]);
	});

	it("does not look for a podcast episode under a report's short id", async () => {
		const { env, filters } = indexEnv({ shows: true });
		const id = new GuidService().toCatalogueShortId(report.id, "NewsReport");
		expect((await get(itemPath(id), env)).status).toBe(200);
		expect(filters.every((f) => f.includes("(seriesName eq 'Desk News')"))).toBe(true);
	});
});
