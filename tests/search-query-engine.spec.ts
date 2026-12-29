import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import searchWorker from "../workers/search/src/index";
import {
	LIVE_AZURE_RETRIEVABLE_KEYS,
	parseStringArray,
	splitLines,
	toAzureSearchDocument,
	toAzureSearchEnvelope,
	type AzureSearchDocRow
} from "../workers/search/src/azure-response";
import { parseRequest, prepareSearch } from "../workers/search/src/docs-search";
import {
	badRequest,
	d1Unavailable,
	D1_OVERLOAD_RETRY_AFTER_SECONDS,
	SERVICE_UNAVAILABLE
} from "../workers/search/src/errors";
import { SearchRequestError } from "../workers/search/src/errors";
import { SearchWorkerRoute } from "../workers/search/src/d1-session";
import { parseFacet, parseODataFilter } from "../workers/search/src/odata";
import { MAX_OPERATOR_CHANGES, MAX_QUERY_ATOMS, toMatch } from "../workers/search/src/query";
import { d1, migratedSearchDb, upsertSearchDoc } from "./support/searchD1";

/** SP-1.9 (cultpodcasts/Api#269): the search-demo query engine, moved into workers/search. */

const expr = (q: string, mode: "any" | "all" = "any") => {
	const r = toMatch(q, mode);
	return r.kind === "match" ? r.expr : r.kind;
};

describe("toMatch: Azure simple syntax -> FTS5 MATCH", () => {
	it("ORs bare terms in searchMode any and ANDs them in all", () => {
		expect(expr("scientology cooper")).toBe('"scientology" OR "cooper"');
		expect(expr("scientology cooper", "all")).toBe('"scientology" AND "cooper"');
	});

	it("honours + (AND), | (OR) and - (NOT at a term boundary)", () => {
		expect(expr("scientology +cooper")).toBe('"scientology" AND "cooper"');
		expect(expr("scientology |cooper", "all")).toBe('"scientology" OR "cooper"');
		expect(expr("scientology -hubbard")).toBe('("scientology") NOT "hubbard"');
	});

	it("reads a dash standing alone as punctuation, not as NOT", () => {
		expect(expr("Night Shift - The Lodge")).toBe('"Night" OR "Shift" OR "Lodge"');
		expect(expr("Night Shift - Lodge", "all")).toBe('"Night" AND "Shift" AND "Lodge"');
		expect(expr("lodge -")).toBe('"lodge"');
		expect(expr("- lodge")).toBe('"lodge"');
		// A run of dashes standing alone is punctuation too.
		expect(expr("Night -- Lodge")).toBe('"Night" OR "Lodge"');
		expect(expr("lodge ---")).toBe('"lodge"');
		// Nor is a dash just before a closing bracket.
		expect(expr("(lodge -) night")).toBe('"lodge" OR "night"');
	});

	it("leaves out an atom with no letter or digit, which would match nothing", () => {
		expect(expr("harbour & lanterns", "all")).toBe('"harbour" AND "lanterns"');
		expect(expr('harbour : ":" lanterns')).toBe('"harbour" OR "lanterns"');
		expect(expr("harbour 1973", "all")).toBe('"harbour" AND "1973"');
		expect(expr("&")).toBe("none");
	});

	it("still reads a dash attached to a word or phrase as NOT", () => {
		expect(expr('lodge -"night shift"')).toBe('("lodge") NOT "night shift"');
		expect(expr("lodge - shift -night")).toBe('("lodge" OR "shift") NOT "night"');
	});

	it("drops a leading or solitary negation (nothing to subtract from)", () => {
		expect(expr("-hubbard scientology")).toBe('"scientology"');
		expect(expr("-hubbard")).toBe("none");
	});

	it("keeps phrases (with stopwords) and prefixes", () => {
		expect(expr('"heaven\'s gate"')).toBe('"heaven\'s gate"');
		expect(expr('"the family"')).toBe('"the family"');
		expect(expr("scien*")).toBe('"scien" *');
		expect(expr('"paulette coo"*')).toBe('"paulette coo" *');
	});

	it("treats AND / OR / NOT as plain terms, then drops them as stopwords", () => {
		expect(expr('scientology AND "paulette cooper"')).toBe('"scientology" OR "paulette cooper"');
		expect(expr("cults NOT religion")).toBe('"cults" OR "religion"');
	});

	it("drops bare English stopwords; all-stopword text is 'none', empty text is 'browse'", () => {
		expect(expr("the cult of the lamb")).toBe('"cult" OR "lamb"');
		expect(expr("the and of")).toBe("none");
		expect(expr("")).toBe("browse");
		expect(expr("  ( )  ")).toBe("browse");
	});

	it("splits hyphenated and slashed terms like StandardTokenizer", () => {
		expect(expr("ex-mormon")).toBe('"ex" OR "mormon"');
		expect(expr("multi-level marketing")).toBe('"multi" OR "level" OR "marketing"');
		expect(expr("ac/dc")).toBe('"ac" OR "dc"');
	});

	it("expands possessives to the stripped form (EnglishPossessiveFilter)", () => {
		expect(expr("heaven's")).toBe('("heaven\'s" OR "heaven")');
		expect(expr("heaven’s")).toBe('("heaven’s" OR "heaven")');
	});

	it("keeps same-operator runs flat and parenthesises only where the operator changes", () => {
		expect(expr("a1 b2 +c3 +d4 e5")).toBe('(("a1" OR "b2") AND "c3" AND "d4") OR "e5"');
		expect(expr("a1 b2 -c3 d4")).toBe('("a1" OR "b2") NOT "c3" OR "d4"');
		expect(expr("a1 -b2 -c3", "all")).toBe('(("a1") NOT "b2") NOT "c3"');
		expect(expr("heaven's gate cult")).toBe('("heaven\'s" OR "heaven") OR "gate" OR "cult"');
	});

	it("does not nest deeper as the query gets longer", () => {
		const long = Array.from({ length: 256 }, (_, i) => `w${i}`).join(" ");
		const r = expr(long);
		expect(r).not.toContain("(");
		expect(r.split(" OR ")).toHaveLength(256);
	});

	it("throws SearchRequestError past the term and operator-change caps", () => {
		expect(MAX_QUERY_ATOMS).toBe(256);
		expect(() => toMatch(Array.from({ length: 257 }, (_, i) => `w${i}`).join(" "))).toThrow(SearchRequestError);
		const alternating = Array.from({ length: 40 }, (_, i) => `${i % 2 ? "+" : "|"}w${i}`).join(" ");
		expect(() => toMatch(alternating)).toThrow(/mixes operators/);
		const ok = Array.from({ length: MAX_OPERATOR_CHANGES + 1 }, (_, i) => `${i % 2 ? "+" : "|"}w${i}`).join(" ");
		expect(() => toMatch(ok)).not.toThrow();
	});

	it("quotes every atom so user text cannot inject FTS5 syntax", () => {
		expect(expr("NEAR(foo bar) col:baz")).toBe('"NEAR" OR "foo" OR "bar" OR "col:baz"');
		expect(expr('title:x" OR 1')).toBe('"title:x" OR " OR 1"');
		expect(expr('say "hi ""there"')).toBe('"say" OR "hi " OR "there"');
	});
});

describe("parseODataFilter: website OData subset -> SQL", () => {
	it("maps eq / ne / null onto search_docs columns", () => {
		expect(parseODataFilter("seriesName eq 'Cults'")).toEqual({ sql: "d.series_name = ?", binds: ["Cults"] });
		expect(parseODataFilter("podcastName eq 'Cults'")).toEqual({ sql: "d.series_name = ?", binds: ["Cults"] });
		expect(parseODataFilter("contentKind eq 'Film'")).toEqual({ sql: "d.kind = ?", binds: ["Film"] });
		expect(parseODataFilter("id ne 'abc'")).toEqual({ sql: "(d.id IS NULL OR d.id <> ?)", binds: ["abc"] });
		expect(parseODataFilter("lang eq null")).toEqual({ sql: "d.lang IS NULL", binds: [] });
		expect(parseODataFilter("lang ne null")).toEqual({ sql: "d.lang IS NOT NULL", binds: [] });
	});

	it("treats stored NULL lang as English", () => {
		expect(parseODataFilter("lang eq 'en'")).toEqual({ sql: "(d.lang IS NULL OR d.lang = 'en')", binds: [] });
		expect(parseODataFilter("search.in(lang, 'en,fr')")).toEqual({
			sql: "((d.lang IS NULL OR d.lang = 'en') OR d.lang IN (SELECT value FROM json_each(?)))",
			binds: ['["fr"]']
		});
	});

	it("parses search.in with a custom delimiter and OData quote doubling", () => {
		expect(parseODataFilter("search.in(seriesName, 'Heaven''s Gate£Cults', '£')")).toEqual({
			sql: "d.series_name IN (SELECT value FROM json_each(?))",
			binds: ['["Heaven\'s Gate","Cults"]']
		});
	});

	it("matches nothing for an empty search.in list", () => {
		expect(parseODataFilter("search.in(seriesName, '')").sql).toBe("0 = 1");
		expect(parseODataFilter("subjects/any(s: search.in(s, '', '£'))").sql).toContain("0 = 1");
	});

	it("parses subjects/any with eq and search.in", () => {
		expect(parseODataFilter("subjects/any(s: s eq 'Scientology')")).toEqual({
			sql: "d.rowid IN (SELECT s.rowid_ref FROM doc_subjects s WHERE s.subject = ?)", // pragma: allowlist secret
			binds: ["Scientology"]
		});
		expect(parseODataFilter("subjects/any(x: search.in(x, 'A£B', '£'))")).toEqual({
			sql: "d.rowid IN (SELECT s.rowid_ref FROM doc_subjects s WHERE s.subject IN (SELECT value FROM json_each(?)))", // pragma: allowlist secret
			binds: ['["A","B"]']
		});
	});

	it("binds a search.in list as one JSON parameter however long it is (D1: 100 binds max)", () => {
		const values = Array.from({ length: 500 }, (_, i) => `Series ${i}`);
		expect(parseODataFilter(`search.in(seriesName, '${values.join("£")}', '£')`).binds).toEqual([JSON.stringify(values)]);
		expect(parseODataFilter(`subjects/any(s: search.in(s, '${values.join("£")}', '£'))`).binds).toHaveLength(1);
	});

	it("accepts nesting up to 32 levels", () => {
		expect(parseODataFilter(`${"(".repeat(32)}id eq 'x'${")".repeat(32)}`).binds).toEqual(["x"]);
	});

	it("parses and / or with parentheses", () => {
		expect(parseODataFilter("(contentKind eq 'Film' or contentKind eq 'Episode') and lang eq 'fr'")).toEqual({
			sql: "(d.kind = ? OR d.kind = ?) AND d.lang = ?",
			binds: ["Film", "Episode", "fr"]
		});
	});

	it.each([
		["unknown field", "guests eq 'x'", /unknown field: guests/],
		["unsupported collection", "trailers/any(t: t eq 'x')", /unsupported collection/],
		["unterminated value", "seriesName eq 'x", /unterminated/],
		["trailing input", "seriesName eq 'x' zzz", /trailing input/],
		["missing operator", "seriesName 'x'", /expected eq\/ne/],
		["variable mismatch", "subjects/any(s: t eq 'x')", /variable mismatch/],
		["nesting past 32 levels", `${"(".repeat(33)}id eq 'x'${")".repeat(33)}`, /nested too deeply/],
		["a stack-overflowing run of (", "(".repeat(100000), /nested too deeply/]
	])("throws SearchRequestError on %s", (_label, filter, message) => {
		expect(() => parseODataFilter(filter)).toThrow(SearchRequestError);
		expect(() => parseODataFilter(filter)).toThrow(message);
	});
});

describe("parseFacet", () => {
	it("reads the field and count, capping count at 1000 and defaulting to 10", () => {
		expect(parseFacet("seriesName,count:1000,sort:count")).toEqual({ field: "seriesName", count: 1000 });
		expect(parseFacet("subjects,count:5000")).toEqual({ field: "subjects", count: 1000 });
		expect(parseFacet("lang")).toEqual({ field: "lang", count: 10 });
	});

	it("rejects other fields with SearchRequestError", () => {
		expect(() => parseFacet("description")).toThrow(SearchRequestError);
	});
});

describe("parseRequest", () => {
	it("accepts integer top / skip (numbers or integer strings) and clamps top to 1000 like Azure", () => {
		expect(parseRequest('{"top":"20","skip":"40"}')).toMatchObject({ top: 20, skip: 40 });
		expect(parseRequest('{"top":5000,"skip":100000}')).toMatchObject({ top: 1000, skip: 100000 });
		expect(parseRequest('{"top":0}')).toMatchObject({ top: 0 });
	});

	it.each([
		["not JSON", "{", /not valid JSON/],
		["an array", "[]", /JSON object/],
		["null", "null", /JSON object/],
		["a non-string filter", '{"filter":1}', /filter must be a string/],
		["non-array facets", '{"facets":"lang"}', /facets must be an array/],
		["an infinite skip", '{"skip":1e400}', /skip must be a non-negative integer/],
		["a fractional skip", '{"skip":1.5}', /skip must be a non-negative integer/],
		["a fractional top", '{"top":2.5}', /top must be a non-negative integer/],
		["a negative top", '{"top":-1}', /top must be a non-negative integer/],
		["a non-numeric top", '{"top":"ten"}', /top must be a non-negative integer/],
		["a skip past Azure's 100000", '{"skip":100001}', /skip must be at most 100000/],
		["an oversized search", JSON.stringify({ search: "a".repeat(8 * 1024 + 1) }), /search is too long/],
		["an oversized filter", JSON.stringify({ filter: "x".repeat(32 * 1024 + 1) }), /filter is too long/],
		["an oversized body", JSON.stringify({ queryType: "x".repeat(256 * 1024) }), /body is too large/]
	])("rejects a body that is %s", (_label, raw, message) => {
		expect(() => parseRequest(raw)).toThrow(SearchRequestError);
		expect(() => parseRequest(raw)).toThrow(message);
	});
});

const row = (over: Partial<AzureSearchDocRow> = {}): AzureSearchDocRow => ({
	rowid: 1,
	id: "e1",
	kind: "Film",
	title: "The Source Family",
	series_name: null,
	news_show_id: null,
	news_show_name: null,
	description: "Full description",
	release: "2026-10-01T10:00:00Z",
	duration: "01:38:00",
	spotify_id: null,
	apple_id: null,
	podcast_apple_id: null,
	youtube_id: "yt1",
	bbc: "",
	internet_archive: "",
	svc: "",
	image: null,
	trailers: '["00:02:10|https://www.youtube.com/watch?v=x|Trailer"]',
	youtube_alternates: '["GSIPAfDO_ec|2024-03-01|True Crime Fix"]',
	alternative_titles: "Source Family\nLa famille Source\n",
	imdb_id: "tt2391950",
	tmdb_id: 157851,
	tvdb_id: null,
	series_imdb_id: null,
	series_tmdb_id: null,
	series_tvdb_id: null,
	lang: null,
	...over
});

describe("Azure document shape (SP-0.2) over the SP-1.1 columns", () => {
	it("returns exactly the live Azure retrievable keys, in Azure order, after @search.score", () => {
		const doc = toAzureSearchDocument(row(), 2.5, ["Cults"]);
		// 28 since RPP #1647 (slice 4): newsShowId/newsShowName after seriesName. The RPP deploy
		// note has `CreateSearchIndex --update-existing` adding those fields to the Azure index
		// before the RPP merge, so this is the live Azure retrievable shape at cutover.
		expect(LIVE_AZURE_RETRIEVABLE_KEYS).toHaveLength(28);
		expect(Object.keys(doc)).toEqual(["@search.score", ...LIVE_AZURE_RETRIEVABLE_KEYS]);
		for (const hidden of ["podcastName", "guests", "publisherSearchTerms", "episodeSearchTerms"]) {
			expect(doc).not.toHaveProperty(hidden);
		}
	});

	it("maps identity ids, AKAs and trailers from their columns", () => {
		expect(toAzureSearchDocument(row(), 1, [])).toMatchObject({
			release: "2026-10-01T10:00:00Z",
			alternativeTitles: ["Source Family", "La famille Source"],
			trailers: ["00:02:10|https://www.youtube.com/watch?v=x|Trailer"],
			youTubeAlternates: ["GSIPAfDO_ec|2024-03-01|True Crime Fix"],
			imdbId: "tt2391950",
			tmdbId: 157851,
			tvdbId: null
		});
	});

	it("returns unset collections as null, like Azure", () => {
		expect(splitLines(null)).toBeNull();
		expect(splitLines("\n \n")).toBeNull();
		expect(parseStringArray(null)).toBeNull();
		expect(parseStringArray("[]")).toBeNull();
		expect(parseStringArray("not json")).toBeNull();
		expect(parseStringArray("[1]")).toBeNull();
	});

	it("keeps @odata.context null and adds count / facets only when asked", () => {
		expect(toAzureSearchEnvelope([])).toEqual({ "@odata.context": null, "@search.engine": "d1", value: [] });
		expect(toAzureSearchEnvelope([], { count: 3, facets: { lang: [] } })).toEqual({
			"@odata.context": null,
			"@search.engine": "d1",
			value: [],
			"@odata.count": 3,
			"@search.facets": { lang: [] }
		});
	});
});

// A description longer than Azure's ~100-char index cap, with a term only past the cap.
const LONG_DESCRIPTION = `${"Former members describe life inside the group. ".repeat(4)}Later episodes cover the Xenu tapes.`;

function seed(db: DatabaseSync) {
	upsertSearchDoc(
		db,
		{
			id: "ep-scn-1",
			title: "Inside Scientology",
			series_name: "Cult Stories",
			description: LONG_DESCRIPTION,
			guests: "Leah Remini",
			release: "2026-11-03T08:00:00Z",
			duration: "00:52:00",
			spotify_id: "sp1",
			publisher_search_terms: "hiddenpublisherterm",
			episode_search_terms: "hiddenepisodeterm"
		},
		["Scientology", "Religion"]
	);
	upsertSearchDoc(
		db,
		{
			id: "ep-scn-2",
			title: "Scientology and Paulette Cooper",
			series_name: "Cult Stories",
			description: "The Paulette Cooper story.",
			release: "2026-10-01T08:00:00Z",
			lang: "fr"
		},
		["Scientology"]
	);
	upsertSearchDoc(
		db,
		{
			id: "film-1",
			kind: "Film",
			title: "The Source Family",
			alternative_titles: "Die Source Familie",
			description: "Documentary about Father Yod.",
			release: "2013-05-03T00:00:00Z",
			duration: "01:38:00",
			imdb_id: "tt2391950",
			tmdb_id: 157851,
			trailers: '["00:02:10|https://www.youtube.com/watch?v=x|Trailer"]'
		},
		["The Source Family"]
	);
	upsertSearchDoc(
		db,
		{ id: "news-1", kind: "NewsReport", title: "Cult news roundup", series_name: "News 12", release: "2026-11-10T00:00:00Z" },
		["Religion"]
	);
}

async function post(body: unknown, env = { SEARCH_DB: seeded() }, index = "cultpodcasts") {
	const resp = await searchWorker.fetch(
		new Request(`https://search.internal/indexes/${index}/docs/search?api-version=2024-07-01`, {
			method: "POST",
			headers: { "content-type": "application/json", "api-key": "ignored" },
			body: typeof body === "string" ? body : JSON.stringify(body)
		}),
		env
	);
	return { status: resp.status, headers: resp.headers, body: (await resp.json()) as any };
}

function seeded(): D1Database {
	const db = migratedSearchDb();
	seed(db);
	return d1(db);
}

const ids = (body: any) => (body.value as { id: string }[]).map((d) => d.id);

describe("POST /indexes/{index}/docs/search against the SP-1.1 schema", () => {
	// Silence the per-request "search: d1 read" line (SP-1.2); search-d1-session.spec.ts asserts it.
	let quiet: MockInstance;
	beforeEach(() => {
		quiet = vi.spyOn(console, "log").mockImplementation(() => {});
	});
	afterEach(() => quiet.mockRestore());

	it("searches full descriptions beyond Azure's index cap (SP-0.3 option A)", async () => {
		const { status, body } = await post({ search: "xenu", count: true });
		expect(status).toBe(200);
		expect(ids(body)).toEqual(["ep-scn-1"]);
		expect(body["@odata.count"]).toBe(1);
		expect(body.value[0].description).toBe(LONG_DESCRIPTION);
	});

	it("searches guests but never returns them", async () => {
		const { body } = await post({ search: "remini" });
		expect(ids(body)).toEqual(["ep-scn-1"]);
		expect(body.value[0]).not.toHaveProperty("guests");
	});

	it("searches hidden curator terms but never returns them", async () => {
		expect(ids((await post({ search: "hiddenpublisherterm" })).body)).toEqual(["ep-scn-1"]);
		const { body } = await post({ search: "hiddenepisodeterm" });
		expect(ids(body)).toEqual(["ep-scn-1"]);
		expect(body.value[0]).not.toHaveProperty("publisherSearchTerms");
		expect(body.value[0]).not.toHaveProperty("episodeSearchTerms");
	});

	it("searches film AKAs and returns them with identity ids and trailers", async () => {
		const { body } = await post({ search: "familie" });
		expect(ids(body)).toEqual(["film-1"]);
		expect(body.value[0]).toMatchObject({
			contentKind: "Film",
			alternativeTitles: ["Die Source Familie"],
			imdbId: "tt2391950",
			tmdbId: 157851,
			trailers: ["00:02:10|https://www.youtube.com/watch?v=x|Trailer"],
			subjects: ["The Source Family"]
		});
		expect(Object.keys(body.value[0])).toEqual(["@search.score", ...LIVE_AZURE_RETRIEVABLE_KEYS]);
	});

	it("returns the Azure envelope: @odata.context null, count only when asked, positive scores", async () => {
		const { headers, body } = await post({ search: "scientology" });
		expect(headers.get("cache-control")).toBe("no-store");
		expect(body["@odata.context"]).toBeNull();
		expect(body["@search.engine"]).toBe("d1");
		expect(body).not.toHaveProperty("@odata.count");
		expect(body.value.length).toBe(2);
		for (const d of body.value) expect(d["@search.score"]).toBeGreaterThan(0);
	});

	it("applies searchMode all", async () => {
		expect(ids((await post({ search: "scientology paulette", searchMode: "all" })).body)).toEqual(["ep-scn-2"]);
		expect(ids((await post({ search: "scientology paulette", searchMode: "any" })).body).sort()).toEqual([
			"ep-scn-1",
			"ep-scn-2"
		]);
	});

	it("keeps an OR filter inside the MATCH (filter is parenthesised)", async () => {
		const { body } = await post({
			search: "paulette",
			filter: "contentKind eq 'Film' or contentKind eq 'Episode'"
		});
		expect(ids(body)).toEqual(["ep-scn-2"]);
	});

	it("filters by subject, series and lang (NULL = English)", async () => {
		expect(ids((await post({ filter: "subjects/any(s: s eq 'Religion')" })).body)).toEqual(["news-1", "ep-scn-1"]);
		expect(
			ids(
				(
					await post({
						filter: "subjects/any(s: s eq 'Scientology') and (lang eq null or lang eq 'en')",
						orderby: "release desc",
						count: true
					})
				).body
			)
		).toEqual(["ep-scn-1"]);
		expect(
			ids(
				(
					await post({
						filter: "subjects/any(s: s eq 'Religion') or contentKind eq 'Film'",
						orderby: "release desc"
					})
				).body
			)
		).toEqual(["news-1", "ep-scn-1", "film-1"]);
		expect(
			ids(
				(
					await post({
						filter: "subjects/any(s: s eq 'Scientology') and subjects/any(s: s eq 'Religion')"
					})
				).body
			)
		).toEqual(["ep-scn-1"]);
		expect(ids((await post({ filter: "seriesName eq 'Cult Stories'", orderby: "release asc" })).body)).toEqual([
			"ep-scn-2",
			"ep-scn-1"
		]);
		expect(ids((await post({ search: "scientology", filter: "lang eq 'en'" })).body)).toEqual(["ep-scn-1"]);
		expect(ids((await post({ filter: "id eq 'film-1'" })).body)).toEqual(["film-1"]);
		expect(ids((await post({ search: "scientology", filter: "id ne 'ep-scn-1'" })).body)).toEqual(["ep-scn-2"]);
	});

	it("returns and counts a document once when search.in matches more than one of its subjects", async () => {
		const db = migratedSearchDb();
		upsertSearchDoc(
			db,
			{ id: "multi", title: "Tagged twice", release: "2026-11-02T00:00:00Z" },
			["Alpha", "Beta", "Gamma"]
		);
		const { body } = await post(
			{
				filter: "subjects/any(s: search.in(s, 'Alpha£Beta', '£'))",
				count: true,
				facets: ["subjects,count:10"]
			},
			{ SEARCH_DB: d1(db) }
		);
		expect(ids(body)).toEqual(["multi"]);
		expect(body["@odata.count"]).toBe(1);
		expect(body["@search.facets"].subjects).toEqual([
			{ value: "Alpha", count: 1 },
			{ value: "Beta", count: 1 },
			{ value: "Gamma", count: 1 }
		]);
	});

	it("browses by release desc with top / skip / count", async () => {
		const all = await post({ count: true });
		expect(ids(all.body)).toEqual(["news-1", "ep-scn-1", "ep-scn-2", "film-1"]);
		expect(all.body["@odata.count"]).toBe(4);
		const page = await post({ top: 2, skip: 1, count: true });
		expect(ids(page.body)).toEqual(["ep-scn-1", "ep-scn-2"]);
		expect(page.body["@odata.count"]).toBe(4);
	});

	it("returns facets as Azure value/count buckets", async () => {
		const { body } = await post({
			facets: ["subjects,count:2", "contentKind", "lang", "seriesName,count:1000,sort:count"]
		});
		expect(body["@search.facets"].subjects).toEqual([
			{ value: expect.any(String), count: 2 },
			{ value: expect.any(String), count: 2 }
		]);
		expect(body["@search.facets"].contentKind).toEqual(
			expect.arrayContaining([
				{ value: "Episode", count: 2 },
				{ value: "Film", count: 1 },
				{ value: "NewsReport", count: 1 }
			])
		);
		expect(body["@search.facets"].lang).toEqual([
			{ value: "en", count: 3 },
			{ value: "fr", count: 1 }
		]);
		expect(body["@search.facets"].seriesName[0]).toEqual({ value: "Cult Stories", count: 2 });
		// Film seed has null series_name; Azure omits null facet buckets (Api #338).
		expect(body["@search.facets"].seriesName.every((b: { value: unknown }) => b.value != null)).toBe(true);
		expect(body["@search.facets"].seriesName).toEqual(
			expect.arrayContaining([
				{ value: "Cult Stories", count: 2 },
				{ value: "News 12", count: 1 }
			])
		);
		expect(body["@search.facets"].seriesName).toHaveLength(2);
	});

	it("treats legacy podcastName in filter and facets as seriesName (SP-4.3 stale clients)", async () => {
		// Old clients still send Azure's pre-rename field (cultpodcasts/Api#232). The api Worker
		// rewrites it first, but the engine tolerates it too, so the cutover needs no extra alias.
		const legacy = await post({ filter: "podcastName eq 'Cult Stories'", facets: ["podcastName,count:1000"], count: true });
		const current = await post({ filter: "seriesName eq 'Cult Stories'", facets: ["seriesName,count:1000"], count: true });
		expect(legacy.status).toBe(200);
		expect(ids(legacy.body)).toEqual(ids(current.body));
		expect(legacy.body["@odata.count"]).toBe(2);
		// The facet comes back under the name the client asked for, with the seriesName buckets.
		expect(legacy.body["@search.facets"].podcastName).toEqual(current.body["@search.facets"].seriesName);
		expect(legacy.body["@search.facets"]).not.toHaveProperty("seriesName");
		// Hits never carry podcastName: the live index has no such field.
		for (const hit of legacy.body.value) {
			expect(hit).not.toHaveProperty("podcastName");
			expect(hit.seriesName).toBe("Cult Stories");
		}
	});

	it("projects select to the named fields plus @search.score", async () => {
		const { body } = await post({ search: "familie", select: "id, title" });
		expect(body.value).toEqual([{ "@search.score": expect.any(Number), id: "film-1", title: "The Source Family" }]);
	});

	it("returns nothing for an all-stopword query instead of browsing", async () => {
		const { body } = await post({ search: "the and of", count: true });
		expect(body.value).toEqual([]);
		expect(body["@odata.count"]).toBe(0);
	});

	it("runs a 256-term pasted query in FTS5 (no parser stack overflow) and 400s past the cap", async () => {
		const words = Array.from({ length: 256 }, (_, i) => `word${i}`);
		expect((await post({ search: words.join(" ") })).status).toBe(200);
		const withHit = [...words.slice(0, 255), "scientology"].join(" ");
		const hit = await post({ search: withHit });
		expect(hit.status).toBe(200);
		expect(hit.body.value.length).toBe(2);
		const over = await post({ search: [...words, "extra"].join(" ") });
		expect(over.status).toBe(400);
		expect(over.body.error.message).toMatch(/too many terms/);
	});

	it("runs a 256-term possessive query (512 FTS atoms) without overflowing", async () => {
		const words = Array.from({ length: 256 }, (_, i) => `word${i}'s`).join(" ");
		expect((await post({ search: words })).status).toBe(200);
	});

	it("runs FTS5-looking user text as plain terms (no MATCH syntax error, so no 400/503)", async () => {
		const { status } = await post({ search: 'NEAR(foo bar) col:baz title:x" OR 1 ^2 {a b}' });
		expect(status).toBe(200);
	});

	describe("D1's 100-bound-parameter limit", () => {
		function bigDb(n: number) {
			const db = migratedSearchDb();
			for (let i = 0; i < n; i++) {
				upsertSearchDoc(
					db,
					{
						id: `bulk-${String(i).padStart(4, "0")}`,
						title: `Bulk episode ${i}`,
						series_name: `Series ${i % 150}`,
						release: `2026-01-01T00:00:${String(i % 60).padStart(2, "0")}Z`
					},
					[`Subject ${i % 150}`]
				);
			}
			return db;
		}

		it("the test adapter rejects more than 100 binds, like D1", () => {
			const stmt = d1(migratedSearchDb()).prepare("SELECT 1");
			expect(() => stmt.bind(...Array(100).fill(1))).not.toThrow();
			expect(() => stmt.bind(...Array(101).fill(1))).toThrow(/too many SQL variables/);
		});

		it("returns a top: 1000 page with more than 100 hits, subjects included", async () => {
			const { status, body } = await post({ search: "bulk", top: 1000, count: true }, { SEARCH_DB: d1(bigDb(250)) });
			expect(status).toBe(200);
			expect(body.value).toHaveLength(250);
			expect(body["@odata.count"]).toBe(250);
			for (const d of body.value) expect(d.subjects).toHaveLength(1);
		});

		it("runs a 150-value search.in through the page, count and facet statements", async () => {
			const series = Array.from({ length: 150 }, (_, i) => `Series ${i}`).join("£");
			const subjects = Array.from({ length: 150 }, (_, i) => `Subject ${i}`).join("£");
			const { status, body } = await post(
				{
					filter: `search.in(seriesName, '${series}', '£') and subjects/any(s: search.in(s, '${subjects}', '£'))`,
					top: 1000,
					count: true,
					facets: ["seriesName,count:1000", "subjects,count:1000", "contentKind", "lang"]
				},
				{ SEARCH_DB: d1(bigDb(300)) }
			);
			expect(status).toBe(200);
			expect(body.value).toHaveLength(300);
			expect(body["@odata.count"]).toBe(300);
			expect(body["@search.facets"].seriesName).toHaveLength(150);
			expect(body["@search.facets"].subjects).toHaveLength(150);
		});

		it("returns 400 (not a D1 503) for a filter with more separate comparisons than D1 can bind", async () => {
			const filter = Array.from({ length: 99 }, (_, i) => `id eq 'x${i}'`).join(" or ");
			const resp = await post({ filter });
			expect(resp.status).toBe(400);
			expect(resp.body.error.message).toMatch(/too many values/);
			const ok = await post({ filter: Array.from({ length: 98 }, (_, i) => `id eq 'x${i}'`).join(" or ") });
			expect(ok.status).toBe(200);
		});
	});

	it("accepts any index name, so the harness's /indexes/d1/… path works", async () => {
		expect((await post({ search: "familie" }, undefined, "d1")).status).toBe(200);
	});

	it.each([
		["a bad filter", { filter: "seriesName eq" }],
		["an unknown filter field", { filter: "guests eq 'x'" }],
		["an unsupported facet", { facets: ["description"] }],
		["invalid JSON", "{"],
		["a non-integer skip", { skip: 1.5 }],
		["an infinite skip", '{"skip":1e400}'],
		["a fractional top", { top: 2.5 }],
		["a skip past 100000", { skip: 100001 }],
		["deep filter nesting", { filter: "(".repeat(5000) }],
		["an oversized search", { search: "word ".repeat(2000) }],
		["an oversized filter", { filter: `id eq '${"x".repeat(40000)}'` }]
	])("returns 400 with an Azure-like error for %s", async (_label, body) => {
		const resp = await post(body);
		expect(resp.status).toBe(400);
		expect(resp.body).toEqual({ error: { code: "", message: expect.any(String) } });
	});

	it("returns a generic 503 (retryable, never 400) when D1 stays overloaded, logging the detail", async () => {
		const failing = {
			prepare() {
				return {
					bind() {
						return this;
					}
				};
			},
			async batch() {
				throw new Error("D1_ERROR: D1 DB is overloaded. Too many requests queued. " + "x".repeat(1000));
			},
			withSession() {
				return this;
			}
		} as unknown as D1Database;
		const logged = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const resp = await post({ search: "scientology" }, { SEARCH_DB: failing });
			expect(resp.status).toBe(503);
			expect(resp.body).toEqual(SERVICE_UNAVAILABLE);
			expect(resp.body).toEqual({ error: { code: "ServiceUnavailable", message: "Search is temporarily unavailable." } });
			expect(JSON.stringify(resp.body)).not.toMatch(/D1_ERROR|overloaded/);
			expect(logged).toHaveBeenCalledWith(
				"search: D1 failure",
				expect.objectContaining({
					message: expect.stringMatching(/^D1_ERROR: D1 DB is overloaded/),
					name: "Error",
					route: "docs/search",
					engine: "d1",
					status: 503,
					upstreamStatus: 503,
					sessionConstraint: "first-unconstrained",
					servedByRegion: null,
					errorClass: "d1_overloaded",
					// Api #346: an overload is retried (bounded); this one never clears.
					attempts: 3,
					retryCount: 2,
					durationMs: expect.any(Number)
				})
			);
			expect((logged.mock.calls[0][1] as { message: string }).message).toHaveLength(500);
		} finally {
			logged.mockRestore();
		}
	});

	it("returns the generic 503 without SQL or schema names when the schema is missing", async () => {
		const { DatabaseSync } = await import("node:sqlite");
		const logged = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const resp = await post({ search: "x" }, { SEARCH_DB: d1(new DatabaseSync(":memory:")) });
			expect(resp.status).toBe(503);
			expect(resp.body).toEqual(SERVICE_UNAVAILABLE);
			expect(JSON.stringify(resp.body)).not.toMatch(/search_docs|search_fts|SELECT/);
			expect(logged).toHaveBeenCalledWith("search: D1 failure", expect.objectContaining({ message: expect.stringMatching(/no such table/) }));
		} finally {
			logged.mockRestore();
		}
	});

	it("never writes: the search route leaves the database unchanged", async () => {
		const db = migratedSearchDb();
		seed(db);
		const before = db.prepare("SELECT count(*) AS n, total_changes() AS c FROM search_docs").get();
		await post({ search: "scientology", facets: ["lang"], count: true }, { SEARCH_DB: d1(db) });
		expect(db.prepare("SELECT count(*) AS n, total_changes() AS c FROM search_docs").get()).toEqual(before);
	});
});

describe("subjects/any query plan avoids full-table scans (#319)", () => {
	function explain(db: DatabaseSync, sql: string, binds: unknown[]): string {
		const rows = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...(binds as never[])) as { detail: string }[];
		return rows.map((r) => r.detail).join("\n");
	}

	/** The subject index drives the statement. A lang-index walk or a search_docs scan fails. */
	function expectSubjectDriven(plan: string) {
		expect(plan).toContain("idx_doc_subjects_subject");
		expect(plan).not.toContain("idx_search_docs_lang");
		expect(plan).not.toMatch(/SCAN (?:d|search_docs)\b/);
	}

	function seededDocs(): DatabaseSync {
		const db = migratedSearchDb();
		for (let i = 0; i < 200; i++) {
			upsertSearchDoc(
				db,
				{
					id: `doc-${i}`,
					title: `Episode ${i}`,
					series_name: `Show ${i % 10}`,
					release: `2026-11-01T00:00:${String(i % 60).padStart(2, "0")}Z`,
					lang: i % 50 === 0 ? "fr" : null
				},
				i < 5 ? ["Synanon"] : [`Other-${i % 20}`]
			);
		}
		return db;
	}

	it("drives a bare subjects/any count and subject facet from idx_doc_subjects_subject", () => {
		const db = seededDocs();
		const prepared = prepareSearch({
			filter: "subjects/any(s: s eq 'Synanon')",
			count: true,
			facets: ["subjects,count:10"]
		});
		expect(prepared.count).not.toBeNull();
		expectSubjectDriven(explain(db, prepared.count!.sql, prepared.count!.binds));
		const facet = prepared.facets.find((f) => f.field === "subjects");
		expect(facet).toBeDefined();
		const facetPlan = explain(db, facet!.statement.sql, facet!.statement.binds);
		expectSubjectDriven(facetPlan);
		expect(facetPlan).not.toMatch(/SCAN s USING COVERING INDEX idx_doc_subjects_subject/);
	});

	it("drives the subject page (subjects/any AND English lang) from the subject index when sqlite_stat1 is empty", () => {
		const db = seededDocs();
		expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'sqlite_stat1'").all()).toEqual([]);
		const filters = [
			"subjects/any(s: s eq 'Synanon') and (lang eq null or lang eq 'en')",
			"subjects/any(s: search.in(s, 'Synanon', '£')) and (lang eq null or lang eq 'en')"
		];
		for (const filter of filters) {
			const prepared = prepareSearch({
				filter,
				count: true,
				orderby: "release desc",
				facets: ["subjects,count:10"]
			});
			expect(prepared.page.sql).toContain("ORDER BY d.release DESC, d.id ASC");
			expectSubjectDriven(explain(db, prepared.page.sql, prepared.page.binds));
			expect(prepared.count).not.toBeNull();
			expectSubjectDriven(explain(db, prepared.count!.sql, prepared.count!.binds));
			const facet = prepared.facets.find((f) => f.field === "subjects");
			expect(facet).toBeDefined();
			expectSubjectDriven(explain(db, facet!.statement.sql, facet!.statement.binds));
		}
	});
});

describe("search worker structured logging for non-2xx and headers (#319)", () => {
	it("logs bad requests (400), method not allowed (405), and not found (404) with requestId and errorClass", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		try {
			const env: SearchEnv = { SEARCH_DB: d1(migratedSearchDb()) };
			const r400 = await searchWorker.fetch(
				new Request("https://search.internal/indexes/cultpodcasts/docs/search", {
					method: "POST",
					headers: { "x-request-id": "ray-400" },
					body: JSON.stringify({ filter: "guests eq 'x'" })
				}),
				env
			);
			expect(r400.status).toBe(400);
			expect(warn).toHaveBeenCalledWith(
				"search: bad request",
				expect.objectContaining({
					requestId: "ray-400",
					route: "docs/search",
					engine: "d1",
					status: 400,
					sessionConstraint: "first-unconstrained",
					errorClass: "bad_request",
					errorMessage: expect.stringContaining("guests"),
					durationMs: expect.any(Number)
				})
			);

			const r405 = await searchWorker.fetch(
				new Request("https://search.internal/indexes/cultpodcasts/docs/search", {
					method: "GET",
					headers: { "x-request-id": "ray-405" }
				}),
				env
			);
			expect(r405.status).toBe(405);
			expect(warn).toHaveBeenCalledWith(
				"search: request rejected",
				expect.objectContaining({
					requestId: "ray-405",
					route: "docs/search",
					engine: "d1",
					status: 405,
					errorClass: "method_not_allowed"
				})
			);

			const r404 = await searchWorker.fetch(
				new Request("https://search.internal/nope", {
					method: "GET",
					headers: { "x-request-id": "ray-404" }
				}),
				env
			);
			expect(r404.status).toBe(404);
			expect(warn).toHaveBeenCalledWith(
				"search: request rejected",
				expect.objectContaining({
					requestId: "ray-404",
					route: "unknown",
					engine: "d1",
					status: 404,
					errorClass: "not_found"
				})
			);
		} finally {
			warn.mockRestore();
		}
	});

	it("logs an admin 400 on the admin route, and a context-free failure as unknown, never docs/search", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		try {
			const env: SearchEnv = { SEARCH_DB: d1(migratedSearchDb()) };
			const admin400s: [string, string, string | undefined, string][] = [
				["https://search.internal/admin/docs/inventory?limit=0", "GET", undefined, SearchWorkerRoute.AdminInventory],
				["https://search.internal/admin/docs", "POST", "{", SearchWorkerRoute.AdminDocs],
				["https://search.internal/admin/rebuild/start", "POST", "{", SearchWorkerRoute.AdminRebuild]
			];
			for (const [url, method, body, route] of admin400s) {
				const resp = await searchWorker.fetch(
					new Request(url, { method, headers: { "x-request-id": `ray-${route}` }, body }),
					env
				);
				expect(resp.status).toBe(400);
				expect(warn).toHaveBeenCalledWith(
					"search: bad request",
					expect.objectContaining({ requestId: `ray-${route}`, route, errorClass: "bad_request" })
				);
			}
			const routes = warn.mock.calls.filter((call) => call[0] === "search: bad request").map((call) => (call[1] as { route: string }).route);
			expect(routes).not.toContain(SearchWorkerRoute.DocsSearch);

			badRequest(new Error("no route"));
			const overload = d1Unavailable(new Error("D1 is overloaded"));
			expect(overload.headers.get("retry-after")).toBe(D1_OVERLOAD_RETRY_AFTER_SECONDS);
			const other = d1Unavailable(new Error("D1_ERROR: SQLITE_ERROR"));
			expect(other.headers.get("retry-after")).toBeNull();
			expect(warn).toHaveBeenCalledWith(
				"search: bad request",
				expect.objectContaining({ route: SearchWorkerRoute.Unknown, errorClass: "bad_request" })
			);
			expect(error).toHaveBeenCalledWith(
				"search: D1 failure",
				expect.objectContaining({
					route: SearchWorkerRoute.Unknown,
					errorClass: "d1_overloaded",
					status: 503
				})
			);
		} finally {
			warn.mockRestore();
			error.mockRestore();
		}
	});

	it("propagates x-request-id to 200 read logs and returns region/session headers", async () => {
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		try {
			const env: SearchEnv = {
				SEARCH_DB: d1(migratedSearchDb(), { meta: { served_by_region: "WEUR", served_by_primary: false } })
			};
			const resp = await searchWorker.fetch(
				new Request("https://search.internal/indexes/cultpodcasts/docs/search", {
					method: "POST",
					headers: { "x-request-id": "ray-200" },
					body: JSON.stringify({ search: "" })
				}),
				env
			);
			expect(resp.status).toBe(200);
			expect(resp.headers.get("x-search-session-constraint")).toBe("first-unconstrained");
			expect(resp.headers.get("x-search-served-by-region")).toBe("WEUR");
			expect(log).toHaveBeenCalledWith(
				"search: d1 read",
				expect.objectContaining({
					requestId: "ray-200",
					route: "docs/search",
					engine: "d1",
					sessionConstraint: "first-unconstrained",
					servedByRegion: "WEUR",
					status: 200
				})
			);
		} finally {
			log.mockRestore();
		}
	});
});