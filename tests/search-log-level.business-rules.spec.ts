import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));

import type { Env } from "../src/Env";
import type { ActionContext } from "../src/ActionContext";
import { search } from "../src/search";
import { isRecognisedSearchFilter } from "../src/searchFilterRecognition";
import { searchLogCollector } from "../src/searchLogCollector";
import { parseODataFilter } from "../workers/search/src/odata";
import { testEnv } from "./honoTestApp";

/** The shapes the website sends. */
const siteFilters = [
	"(seriesName eq 'Show')",
	"(podcastName eq 'Show')",
	"(seriesName eq 'Show') and (id eq 'abc')",
	"(seriesName eq 'Show') and id ne 'abc'",
	"(seriesName eq 'Show') and (contentKind eq 'NewsReport' or contentKind eq 'TvShowEpisode')",
	"(contentKind eq 'NewsReport') and (seriesName eq 'Outlet') and (id eq 'abc')",
	"(contentKind eq 'NewsReport') and (seriesName eq 'Outlet') and id ne 'abc'",
	"(contentKind eq 'NewsReport') and (seriesName eq 'Outlet') and (newsShowId ne null)",
	"(contentKind eq 'NewsReport') and (newsShowId eq 'abc')",
	"(search.in(contentKind, 'NewsReport', '£') or (contentKind eq 'Episode' and newsOrganisationId ne null))",
	"(contentKind eq 'Film') and (title eq 'Heaven''s Gate (2000) and/or')",
	"contentKind eq 'Film'",
	"seriesName eq 'Show'",
	"id eq 'abc'",
	"(id eq 'abc')",
	"subjects/any(s: s eq 'Heaven''s Gate') and id ne 'abc'",
	"subjects/any(s: search.in(s, 'A£B', '£')) and (lang eq null or lang eq 'en')",
	"search.in(seriesName, 'A£B', '£') and search.in(contentKind, 'Film£Episode', '£')",
	"search.in(id, 'a,b', ',')",
	"(seriesName eq 'Show') and ((lang eq null or lang eq 'en') or search.in(lang, 'fr,de', ','))"
];

/** The parser's fields, by hand: a new one goes here and in searchFilterRecognition.ts. */
const filterFields = ["seriesName", "podcastName", "newsShowId", "newsShowName", "newsOrganisationId", "newsOrganisationName", "contentKind", "lang", "id", "title"];

const oddFilters = [
	"weird",
	"(seriesName eq 'Show'",
	"seriesName eq 'unterminated",
	"owner eq 'x'",
	"seriesName gt 'x'",
	"seriesName eq 'x' and"
];

const searchHost = "https://search.example/indexes/test/docs/search?api-version=2024-07-01";

afterEach(() => {
	vi.restoreAllMocks();
});

async function post(body: object, d1Status = 200, value: object[] = []) {
	const lines = {
		info: vi.spyOn(console, "info").mockImplementation(() => { }),
		warn: vi.spyOn(console, "warn").mockImplementation(() => { }),
		error: vi.spyOn(console, "error").mockImplementation(() => { })
	};
	const fetcher = {
		fetch: vi.fn(async () => new Response(JSON.stringify({ value }), {
			status: d1Status,
			headers: { "content-type": "application/json" }
		}))
	} as unknown as Fetcher;
	const hono = new Hono<{ Bindings: Env }>();
	hono.post("/search", (c) => search(c as unknown as ActionContext));
	await hono.request("https://api.example/search", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(body)
	}, testEnv({ apihost: searchHost, apikey: "k", searchPrimaryEngine: "d1", SEARCH: fetcher }));
	return lines;
}

describe("search log level (cultpodcasts/Api#599)", () => {
	it.each(siteFilters)("Business rule: a filter the site sends is recognised: %s", (filter) => {
		expect(() => parseODataFilter(filter)).not.toThrow();
		expect(isRecognisedSearchFilter(filter)).toBe(true);
	});

	it.each(filterFields)("Business rule: a filter on %s is recognised", (field) => {
		for (const filter of [`${field} eq 'x'`, `${field} ne 'x'`, `search.in(${field}, 'x', '£')`]) {
			expect(() => parseODataFilter(filter)).not.toThrow();
			expect(isRecognisedSearchFilter(filter)).toBe(true);
		}
	});

	it.each(oddFilters)("Business rule: a filter of another shape is not recognised: %s", (filter) => {
		expect(isRecognisedSearchFilter(filter)).toBe(false);
	});

	it("Business rule: an over-long filter shape is not matched", () => {
		expect(isRecognisedSearchFilter(Array(100).fill("id ne 'x'").join(" and "))).toBe(false);
	});

	it("Business rule: a successful search with a site filter is logged at info", async () => {
		const lines = await post({ search: "", filter: "(seriesName eq 'Show') and (contentKind eq 'Episode')" });

		expect(lines.error).not.toHaveBeenCalled();
		expect(lines.warn).not.toHaveBeenCalled();
		expect(lines.info.mock.calls[0][0]).toMatchObject({ message: "search podcast Show 0" });
		expect(lines.info.mock.calls[0][0]).not.toHaveProperty("errors");
	});

	it.each([
		[{ filter: "owner eq 'x'" }, "search unrecognised_filter"],
		[{}, "search missing_search"]
	])("Business rule: an odd search that succeeds is a warning, not an error: %j", async (body, message) => {
		const lines = await post(body);

		expect(lines.error).not.toHaveBeenCalled();
		expect(lines.warn).toHaveBeenCalledOnce();
		expect(lines.warn.mock.calls[0][0]).toMatchObject({ message, results: 0 });
		expect(lines.warn.mock.calls[0][0]).not.toHaveProperty("errors");
	});

	it.each([
		["(id eq 'abc') and owner eq 'x'", "search shortnerFallback abc unrecognised_filter"],
		["(seriesName eq 'Show' and owner eq 'x') and (id eq 'abc')", "search episode abc unrecognised_filter"]
	])("Business rule: an odd one-result episode search is still a warning: %s", async (filter, message) => {
		const lines = await post({ filter }, 200, [{ podcastName: "Show", episodeTitle: "Title" }]);

		expect(lines.error).not.toHaveBeenCalled();
		expect(lines.info).not.toHaveBeenCalled();
		expect(lines.warn).toHaveBeenCalledOnce();
		expect(lines.warn.mock.calls[0][0]).toMatchObject({ message, searchResult: { episodeTitle: "Title" } });
	});

	it("Business rule: a search that fails is logged at error, with the filter flag in errors", async () => {
		const lines = await post({ filter: "owner eq 'x'" }, 400);

		expect(lines.error).toHaveBeenCalledOnce();
		expect(lines.error.mock.calls[0][0]).toMatchObject({
			errors: { searchStatus: 400, unrecognisedSearchFilter: true }
		});
	});

	it.each([
		["(seriesName eq 'Show') and (id eq 'abc')", { mode: "episode", episodeId: "abc" }],
		["(contentKind eq 'NewsReport') and (seriesName eq 'Outlet') and (id eq 'abc')", { mode: "episode", episodeId: "abc" }],
		["(contentKind eq 'NewsReport') and (seriesName eq 'Outlet') and (newsShowId ne null)", { mode: "podcast", podcastName: "Outlet" }],
		["(seriesName eq 'Show') and id ne 'abc'", { mode: "podcast", podcastName: "Show" }],
		["(contentKind eq 'NewsReport') and (newsShowId eq 'abc')", { mode: "podcast" }]
	])("Business rule: the log says which page sent %s", (filter, query) => {
		const collector = new searchLogCollector();

		collector.collectSearchRequest({ filter });

		expect(collector.toSearchLog().query).toMatchObject(query);
	});
});
