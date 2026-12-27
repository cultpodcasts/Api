import { describe, expect, it } from "vitest";
import { D1_MAX_COMPOUND_SELECTS, docsSearch, prepareSearch, type ODataSearchRequest } from "../workers/search/src/docs-search";
import { d1, migratedSearchDb, upsertSearchDoc } from "./support/searchD1";

/** Api #525: a text search reads its matches once for the count and every facet. */

const facets = [
	"seriesName,count:2,sort:count",
	"subjects,count:1000,sort:count",
	"contentKind,count:10",
	"lang,count:10",
	"newsShowId,count:10",
	"podcastName,count:10"
];

function seeded() {
	const db = migratedSearchDb();
	const add = (id: string, fields: Record<string, unknown>, subjects: string[] = []) =>
		upsertSearchDoc(db, { id, title: `alpha ${id}`, ...fields }, subjects);
	add("a", { series_name: "One" }, ["S1", "S2"]);
	add("b", { series_name: "Two", lang: "de" }, ["S1"]);
	add("c", { series_name: "Three" }, ["S2"]);
	add("d", { kind: "Film" });
	add("e", { kind: "NewsReport", news_show_id: "n1", series_name: "One" });
	add("other", { title: "beta", series_name: "Elsewhere" }, ["S3"]);
	return db;
}

/** The count and facets as the separate statements a browse still uses. */
function separately(db: ReturnType<typeof seeded>, request: ODataSearchRequest) {
	const prepared = prepareSearch(request);
	const all = (s: { sql: string; binds: unknown[] }) =>
		db.prepare(s.sql).all(...(s.binds as never[])).map((row) => ({ ...(row as object) }));
	return {
		count: (all(prepared.count!)[0] as { n: number }).n,
		facets: Object.fromEntries(prepared.facets.map((f) => [f.field, all(f.statement)]))
	};
}

async function search(db: ReturnType<typeof seeded>, request: ODataSearchRequest) {
	const response = await docsSearch(
		new Request("https://search/indexes/x/docs/search", { method: "POST", body: JSON.stringify(request) }),
		{ SEARCH_DB: d1(db), searchEnvironment: "local" }
	);
	expect(response.status).toBe(200);
	return (await response.json()) as { "@odata.count": number; "@search.facets": Record<string, unknown[]> };
}

describe("text search count and facets (Api #525)", () => {
	it("returns the same count and buckets as running each one separately", async () => {
		const db = seeded();
		for (const filter of [undefined, "subjects/any(s: s eq 'S1')", "seriesName eq 'One'"]) {
			const request = { search: "alpha", count: true, facets, filter };
			const body = await search(db, request);
			const expected = separately(db, request);
			expect(body["@odata.count"]).toBe(expected.count);
			expect(body["@search.facets"]).toEqual(expected.facets);
		}
	});

	it("answers no matches with a zero count and empty facets", async () => {
		const body = await search(seeded(), { search: "nothingmatches", count: true, facets });

		expect(body["@odata.count"]).toBe(0);
		expect(Object.values(body["@search.facets"]).flat()).toEqual([]);
	});

	it("keeps each statement within D1's compound SELECT limit", () => {
		const prepared = prepareSearch({ search: "alpha", count: true, facets });

		expect(prepared.aggregates!.map((a) => a.parts.length)).toEqual([D1_MAX_COMPOUND_SELECTS, 2]);
		for (const { sql } of prepared.aggregates!) {
			expect(sql.split(" UNION ALL ").length).toBeLessThanOrEqual(D1_MAX_COMPOUND_SELECTS);
			expect(sql.match(/search_fts MATCH/g)).toHaveLength(1);
		}
	});

	it("leaves a browse, and a lone count, as separate statements", () => {
		expect(prepareSearch({ search: "", count: true, facets }).aggregates).toBeNull();
		expect(prepareSearch({ search: "alpha", count: true }).aggregates).toBeNull();
	});
});
