import { afterEach, describe, expect, it, vi } from "vitest";
import type { ActionContext } from "../src/ActionContext";
import { hubPageDetailsFilters, newsShowHubFilter, resolveNewsShow } from "../src/hubPageDetails";
import { playableLookupFilters } from "../src/playableSearchFields";
import { testEnv } from "./support/honoRoute";

/** cultpodcasts/Api#469: the exact filter text sent to search, for every filter built from values. */

/** [value as received, value as it must appear inside an OData string literal] */
const names: [string, string][] = [
	["Desk News", "Desk News"],
	["O'Hara", "O''Hara"],
	["Show (UK)", "Show (UK)"],
	["') or (id ne '", "'') or (id ne ''"],
	["''", "''''"],
	["Ünï & 100% / \\ $1", "Ünï & 100% / \\ $1"]
];
const ids: [string, string][] = [
	["00112233-4455-4677-8899-aabbccddeeff", "00112233-4455-4677-8899-aabbccddeeff"],
	["MyIRAFVEd0aImaq7zN3u-w", "MyIRAFVEd0aImaq7zN3u-w"],
	["a'b", "a''b"]
];

describe("OData filters", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it.each(names)("playable lookup: name %s", (name, literal) => {
		for (const [id, idLiteral] of ids) {
			expect(playableLookupFilters(name, id)).toEqual([
				`(seriesName eq '${literal}') and (id eq '${idLiteral}')`,
				`(podcastName eq '${literal}') and (id eq '${idLiteral}')`
			]);
		}
	});

	it.each(names)("hub page: name %s", (name, literal) => {
		expect(hubPageDetailsFilters("news", name)).toEqual([
			`(seriesName eq '${literal}') and (contentKind eq 'NewsReport')`,
			`(podcastName eq '${literal}') and (contentKind eq 'NewsReport')`
		]);
		expect(hubPageDetailsFilters("tv", name)).toEqual([
			`(seriesName eq '${literal}') and (contentKind eq 'TvShowEpisode')`,
			`(podcastName eq '${literal}') and (contentKind eq 'TvShowEpisode')`
		]);
	});

	it.each(names)("news show hub: id %s", (id, literal) => {
		expect(newsShowHubFilter(id)).toBe(`(newsShowId eq '${literal}') and (contentKind eq 'NewsReport')`);
	});

	it.each(names)("news show lookup: organisation %s, on each organisation field", async (organisation, literal) => {
		const filters: string[] = [];
		vi.stubGlobal("fetch", vi.fn(async (_url: unknown, init?: RequestInit) => {
			const filter = (JSON.parse(String(init?.body)) as { filter: string }).filter;
			filters.push(filter);
			return filter.includes("seriesName")
				? new Response("{}", { status: 400 })
				: new Response(JSON.stringify({ value: [] }), { status: 200 });
		}));
		const c = { env: testEnv({ apihost: "https://search.example", apikey: "test-search-key" }) } as unknown as ActionContext;

		await resolveNewsShow(c, "Panorama", organisation);

		expect(filters).toEqual(
			["seriesName", "podcastName"].map(
				(field) => `(contentKind eq 'NewsReport') and (newsShowId ne null) and (${field} eq '${literal}')`
			)
		);
	});
});
