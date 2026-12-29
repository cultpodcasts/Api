import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import searchWorker from "../workers/search/src/index";
import {
	DEFAULT_RANKING,
	isUnquoted,
	normalizedSql,
	normalizeTitle,
	rankingSql,
	TIER_SCORE_STEP,
	unwrapAzurePhraseBoost
} from "../workers/search/src/ranking";
import { boostUnquotedPhrase } from "../src/boostUnquotedPhrase";
import { d1, migratedSearchDb, searchMigrationsDir, upsertSearchDoc } from "./support/searchD1";

/** SP-1.8 (cultpodcasts/Api#225): bm25 column weights and unquoted exact title / AKA phrase-first ranking. */

/**
 * Documents built so plain bm25 puts the wrong one first: the competitors repeat the query's words
 * in short, heavily weighted fields, while the title/AKA match says them once.
 */
function corpus(): DatabaseSync {
	const db = migratedSearchDb();
	const doc = (id: string, fields: Record<string, unknown>) =>
		upsertSearchDoc(db, { description: null, release: "2026-01-01T00:00:00Z", ...fields, id });
	doc("faderhuset", {
		kind: "Film",
		title: "Faderhuset",
		alternative_titles: "Father's House\nThe House of the Holy Father",
		description: "A film about an evangelical congregation in Denmark and the people who left it, years later."
	});
	doc("potters-house", { title: "Potter's House", series_name: "House", description: "House house father house father." });
	doc("house-father", { title: "Father House Father House", series_name: "Father House" });
	doc("going-clear", {
		kind: "Film",
		title: "Going Clear",
		alternative_titles: "Going Clear: Scientology and the Prison of Belief",
		description: "Alex Gibney's documentary, from Lawrence Wright's book, about the church and its leaders over many decades."
	});
	doc("clear-going", { title: "Clear going clear going", series_name: "Going Clear Going Clear", description: "going clear going clear" });
	doc("source-family-episode", {
		title: "The Source Family and Father Yod",
		series_name: "Source Family",
		description: "source family source family source family"
	});
	doc("source-family-film", { kind: "Film", title: "The Source Family", description: "Documentary." });
	doc("phrase-in-description", { title: "Episode 12", description: "We talk about the house of the holy father tonight." });
	doc("hannah-w", { title: "Ask Hannah W. anything", description: "Hannah W. answers." });
	doc("hannah-and-w", { title: "Hannah meets W", description: "Hannah and W." });
	return db;
}

async function search(db: DatabaseSync, body: Record<string, unknown>) {
	const resp = await searchWorker.fetch(
		new Request("https://search.internal/indexes/cultpodcasts/docs/search", { method: "POST", body: JSON.stringify(body) }),
		{ SEARCH_DB: d1(db) }
	);
	expect(resp.status).toBe(200);
	return ((await resp.json()) as { value: { id: string; "@search.score": number }[] }).value;
}
const ids = async (db: DatabaseSync, q: string, extra: Record<string, unknown> = {}) => (await search(db, { search: q, ...extra })).map((d) => d.id);

describe("SP-1.8 ranking", () => {
	beforeEach(() => {
		vi.spyOn(console, "log").mockImplementation(() => {});
	});
	afterEach(() => vi.restoreAllMocks());

	describe("unquoted exact title / AKA ranks first (cutover gate)", () => {
		it.each([
			["the exact title", "Faderhuset", "faderhuset"],
			["an exact AKA (Father's House finds Faderhuset)", "Father's House", "faderhuset"],
			["an AKA without the apostrophe", "fathers house", "faderhuset"],
			["an AKA in another case", "FATHER'S HOUSE", "faderhuset"],
			["an exact title over a document repeating its words", "Going Clear", "going-clear"],
			["a long AKA with punctuation dropped", "going clear scientology and the prison of belief", "going-clear"],
			["a title whose first word is a stopword", "The Source Family", "source-family-film"]
		])("%s", async (_name, query, first) => {
			expect((await ids(corpus(), query))[0]).toBe(first);
		});

		it("needs the tiers: with them off (plain weighted bm25) a competitor wins", async () => {
			const db = corpus();
			const sql = `SELECT d.id FROM search_fts JOIN search_docs d ON d.rowid = search_fts.rowid WHERE search_fts MATCH ? ORDER BY bm25(search_fts), d.id LIMIT 1`;
			expect(db.prepare(sql).get('"father" OR "house"')).not.toEqual({ id: "faderhuset" });
		});

		it("then a title or AKA containing the phrase, then the phrase anywhere, then scattered terms", async () => {
			const order = await ids(corpus(), "house of the holy father");
			// Tier 0: none is exactly this. Tier 1: Faderhuset's AKA contains it. Tier 2: the phrase in a description.
			expect(order.slice(0, 2)).toEqual(["faderhuset", "phrase-in-description"]);
			expect(order).toContain("potters-house");
		});

		it("scores are tier-first and never increase down the page", async () => {
			const hits = await search(corpus(), { search: "Father's House" });
			expect(hits[0]["@search.score"]).toBeGreaterThan(3 * TIER_SCORE_STEP - 100);
			for (let i = 1; i < hits.length; i++) expect(hits[i]["@search.score"]).toBeLessThanOrEqual(hits[i - 1]["@search.score"]);
		});

		it("does not tier a single word that is only part of a title", async () => {
			// "house" is nobody's whole title: bm25 alone orders these, so the repeated-word documents lead.
			expect((await ids(corpus(), "house"))[0]).not.toBe("faderhuset");
		});

		// Made-up titles. The competitors repeat the words in short, heavily weighted fields, so word scoring alone puts them first.
		it.each([
			["a title ending in a bracketed year", "Harbour Lights (1973)", "harbour-film"],
			["the same title typed without brackets", "harbour lights 1973", "harbour-film"],
			["a one-letter title with a bracketed year", "A (1998)", "a-film"],
			["a title with a spaced dash and a stopword after it", "Night Shift - The Lodge", "night-shift-film"]
		])("%s", async (_name, query, first) => {
			const db = corpus();
			const doc = (id: string, title: string, fields: Record<string, unknown> = {}) =>
				upsertSearchDoc(db, { id, title, description: null, release: "2026-01-01T00:00:00Z", ...fields });
			doc("harbour-film", "Harbour Lights (1973)", { kind: "Film", description: "A long documentary about a small town and the people who lived there for many years." });
			doc("harbour-episode", "Harbour Lights (1973) | Harbour Lights 1973", { series_name: "Harbour Lights 1973" });
			doc("a-film", "A (1998)", { kind: "Film", description: "A long documentary filmed inside one organisation over the course of a year." });
			doc("year-episode", "Tour 1998 1998 1998", { series_name: "1998" });
			doc("night-shift-film", "Night Shift - The Lodge", { kind: "Film", description: "The story of the lodge and the people of the town." });
			doc("night-episode", "Lodge night shift lodge", { series_name: "Night Shift Lodge" });
			expect((await ids(db, query))[0]).toBe(first);
		});

		it("does not reorder an explicit release sort", async () => {
			const db = corpus();
			upsertSearchDoc(db, { id: "newer", title: "House notes", release: "2026-06-01T00:00:00Z" });
			expect((await ids(db, "Father's House", { orderby: "release desc" }))[0]).toBe("newer");
		});
	});

	describe("brackets and lone dashes are not operators", () => {
		it.each(["Harbour Lights (1973)", "(1973) Harbour Lights", "Night Shift - The Lodge", "lodge -", "Night Shift -- The Lodge", "lodge ---"])("%s is read as a title", (q) => {
			expect(isUnquoted(q)).toBe(true);
		});

		it.each(["lodge -night", "lodge --night", "lodge (-night)", "lodge (+night)", "lodge + night", "(lodge | night)"])("%s still is not", (q) => {
			expect(isUnquoted(q)).toBe(false);
		});
	});

	describe("relevance over the whole description", () => {
		const filler = "A long conversation about many other things that happened over the years. ".repeat(6);

		it("ranks a document holding every typed word above one that repeats only some of them", async () => {
			const db = corpus();
			upsertSearchDoc(db, { id: "both-words", title: "Episode 40", description: `${filler} lanterns ${filler} harbour` });
			upsertSearchDoc(db, { id: "one-word", title: "Lanterns, lanterns", series_name: "Lanterns", description: "Lanterns lanterns." });
			expect((await ids(db, "harbour lanterns")).slice(0, 2)).toEqual(["both-words", "one-word"]);
		});

		it.each(["harbour & lanterns", "harbour : lanterns"])("%s still ranks the document holding every word first", async (query) => {
			const db = corpus();
			upsertSearchDoc(db, { id: "both-words", title: "Episode 40", description: `${filler} lanterns ${filler} harbour` });
			upsertSearchDoc(db, { id: "one-word", title: "Lanterns, lanterns", series_name: "Lanterns", description: "Lanterns lanterns." });
			expect((await ids(db, query)).slice(0, 2)).toEqual(["both-words", "one-word"]);
		});

		it("ranks a title holding the word above a description that repeats it", async () => {
			const db = corpus();
			upsertSearchDoc(db, {
				id: "in-title",
				title: "The quiet rise and slow fall of the Ashgrove fellowship in a small northern town",
				description: filler
			});
			upsertSearchDoc(db, { id: "in-description", title: "Weekly", description: `${filler} Ashgrove Ashgrove` });
			// Documents without the word, so bm25 has something to compare against.
			for (let i = 0; i < 20; i++) upsertSearchDoc(db, { id: `other-${i}`, title: `Other ${i}`, description: filler });
			expect((await ids(db, "Ashgrove"))[0]).toBe("in-title");
		});

		it.each(['"harbour" lanterns', "harbour -ferry lanterns"])("%s is not lifted by holding every word", (query) => {
			expect(rankingSql(query).binds).toEqual([]);
		});
	});

	describe("quoted searches stay phrases", () => {
		it('"hannah w." matches the adjacent phrase only', async () => {
			expect(await ids(corpus(), '"hannah w."')).toEqual(["hannah-w"]);
		});

		it.each(['"Father\'s House"', "+father +house", "father | house", "father*", "-potter father house"])(
			"%s is not read as a title (no tiers)",
			(q) => {
				expect(isUnquoted(q)).toBe(false);
				expect(rankingSql(q).binds).toEqual([]);
			}
		);
	});

	describe("the api Worker's Azure phrase boost", () => {
		it("is unwrapped, so D1 ranks a boosted body exactly like the user's own text", async () => {
			const db = corpus();
			const boosted = boostUnquotedPhrase("Father's House");
			expect(boosted).not.toBe("Father's House");
			expect(unwrapAzurePhraseBoost(boosted, "full")).toBe("Father's House");
			expect(await ids(db, boosted, { queryType: "full" })).toEqual(await ids(db, "Father's House"));
		});

		it("leaves everything else alone", () => {
			expect(unwrapAzurePhraseBoost('"a b"^10 OR (a b)', "simple")).toBe('"a b"^10 OR (a b)');
			expect(unwrapAzurePhraseBoost("a b", "full")).toBe("a b");
			expect(unwrapAzurePhraseBoost(undefined, "full")).toBeUndefined();
			expect(unwrapAzurePhraseBoost(boostUnquotedPhrase('say "hi" now'), "full")).toBe(boostUnquotedPhrase('say "hi" now'));
		});
	});

	describe("title normalisation", () => {
		const samples = [
			"Father's House",
			"Going Clear: Scientology and the Prison of Belief",
			"  Spaced   out\ttitle  ",
			"Jonestown – Terror (1978)",
			"L. Ron Hubbard’s “secret”",
			"Été Pégase",
			"Line one\nLine  two "
		];

		it("SQL and TypeScript give the same form for every sample (the tiers compare them)", () => {
			const db = migratedSearchDb();
			for (const s of samples) {
				const row = db.prepare(`SELECT ${normalizedSql("?")} AS n`).get(s) as { n: string };
				expect(row.n, JSON.stringify(s)).toBe(normalizeTitle(s));
			}
		});

		it("folds ASCII case, drops apostrophes, turns punctuation into spaces and keeps one AKA per line", () => {
			expect(normalizeTitle("Father's House")).toBe("fathers house");
			expect(normalizeTitle("Going Clear: The Prison")).toBe("going clear the prison");
			expect(normalizeTitle("A\n B ")).toBe("a\nb");
		});
	});

	describe("stored title / AKA forms (migration 0002)", () => {
		const migration = readFileSync(resolve(searchMigrationsDir, "0002_title_norm.sql"), "utf8");
		const norms = (db: DatabaseSync, id: string) =>
			db.prepare("SELECT title_norm, alternative_titles_norm FROM search_docs WHERE id = ?").get(id) as {
				title_norm: string;
				alternative_titles_norm: string;
			};

		it("uses normalizedSql() verbatim for the backfill and both triggers", () => {
			for (const column of ["title", "alternative_titles", "new.title", "new.alternative_titles"]) {
				expect(migration, column).toContain(normalizedSql(column));
			}
			// No `;` inside a string literal: wrangler splits migration files into statements.
			const literals = migration.replace(/--.*$/gm, "").match(/'(?:[^']|'')*'/g) ?? [];
			expect(literals.filter((l) => l.includes(";"))).toEqual([]);
		});

		it("are written on insert, rewritten when the title or AKAs change, and left alone otherwise", () => {
			const db = migratedSearchDb();
			upsertSearchDoc(db, { id: "f", title: "Father's House", alternative_titles: "Faderhuset\nThe  House: of the Holy Father" });
			expect(norms(db, "f")).toEqual({ title_norm: "fathers house", alternative_titles_norm: "faderhuset\nthe house of the holy father" });
			upsertSearchDoc(db, { id: "f", title: "Fader-huset", alternative_titles: null });
			expect(norms(db, "f")).toEqual({ title_norm: "fader huset", alternative_titles_norm: "" });
			db.prepare("UPDATE search_docs SET title_norm = 'kept' WHERE id = 'f'").run();
			db.prepare("UPDATE search_docs SET description = 'changed', modified_at = 9 WHERE id = 'f'").run();
			expect(norms(db, "f").title_norm).toBe("kept");
			expect(() => db.exec("INSERT INTO search_fts(search_fts, rank) VALUES ('integrity-check', 1)")).not.toThrow();
		});

		it("backfill: rows that existed before 0002 get their forms", () => {
			const db = new (migratedSearchDb().constructor as typeof DatabaseSync)(":memory:");
			db.exec(readFileSync(resolve(searchMigrationsDir, "0001_search_schema.sql"), "utf8"));
			upsertSearchDoc(db, { id: "old", title: "Going Clear: The Prison", alternative_titles: "Going  Clear" });
			db.exec(migration);
			expect(norms(db, "old")).toEqual({ title_norm: "going clear the prison", alternative_titles_norm: "going clear" });
		});
	});

	describe("weights", () => {
		it("follow the ticket's order: title = AKA > series name >= subjects >= description > guests > curator terms", () => {
			const w = DEFAULT_RANKING.weights;
			expect(w.title).toBe(w.alternativeTitles);
			expect(w.title).toBeGreaterThan(w.seriesName);
			expect(w.seriesName).toBeGreaterThanOrEqual(w.subjects);
			expect(w.subjects).toBeGreaterThanOrEqual(w.description);
			expect(w.description).toBeGreaterThan(w.guests);
			expect(w.guests).toBeGreaterThan(w.publisherSearchTerms);
			expect(w.publisherSearchTerms).toBe(w.episodeSearchTerms);
		});

		it("rejects a negative or non-finite weight", () => {
			expect(() => rankingSql("x", { ...DEFAULT_RANKING, weights: { ...DEFAULT_RANKING.weights, title: -1 } })).toThrow(/title/);
			expect(() => rankingSql("x", { ...DEFAULT_RANKING, weights: { ...DEFAULT_RANKING.weights, guests: NaN } })).toThrow(/guests/);
		});

		it("weight the title above the description for the same words", async () => {
			const db = migratedSearchDb();
			upsertSearchDoc(db, { id: "in-description", title: "Episode 1", description: "Synanon history", release: "2026-01-01T00:00:00Z" });
			upsertSearchDoc(db, { id: "in-title", title: "Synanon history", description: "Episode 1", release: "2026-01-01T00:00:00Z" });
			expect((await ids(db, "synanon"))[0]).toBe("in-title");
		});
	});

	it("keeps the page statement inside D1's 100 bound parameters with a ranked search", async () => {
		// A two-word unquoted search binds the MATCH, 6 ranking values, LIMIT and OFFSET: 91 left for the filter.
		const status = async (n: number) => {
			const filter = Array.from({ length: n }, (_, i) => `id eq 'x${i}'`).join(" or ");
			const resp = await searchWorker.fetch(
				new Request("https://search.internal/indexes/c/docs/search", { method: "POST", body: JSON.stringify({ search: "father house", filter }) }),
				{ SEARCH_DB: d1(corpus()) }
			);
			return { status: resp.status, body: (await resp.json()) as any };
		};
		expect((await status(91)).status).toBe(200);
		const over = await status(92);
		expect(over.status).toBe(400);
		expect(over.body.error.message).toMatch(/at most 91 comparisons/);
	});
});
