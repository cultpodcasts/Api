import { requestIdFromRequest, readSession, SearchWorkerRoute } from "./d1-session";
import type { SearchEnv } from "./env";
import { badRequest, d1Unavailable, SearchRequestError } from "./errors";
import { json } from "./health";
import { toMatch } from "./query";
import { rankingSql } from "./ranking";
import { normalizeSeriesName } from "./series-norm";

/**
 * Read-only queries for the api Worker's `search_docs` and `get_counts` MCP tools (cultpodcasts/Api#442).
 *
 * - `GET /query/docs`: list or search documents. Every parameter is on an allow-list; anything else, or a
 *   repeated one, is 400. SQL text is fixed here and every caller value is a bound parameter (`match` goes
 *   through {@link toMatch}, so it is never FTS5 syntax). Returns `{ items, count, hasMore, truncated }`
 *   with only {@link QUERY_DOCS_ITEM_KEYS} per item, at most {@link QUERY_DOCS_MAX_RESPONSE_BYTES}. In release
 *   order `nextCursor` (`release|id` of the last item) asks for the next page as `cursor`.
 * - `GET /query/counts`: documents per kind.
 *
 * Both read through a D1 session (replica-eligible) and never write. Auth is the api Worker's
 * (service binding only, no public ingress).
 */
export const QUERY_DOCS_PATH = "/query/docs";
export const QUERY_COUNTS_PATH = "/query/counts";

export const QUERY_DOCS_DEFAULT_LIMIT = 20;
export const QUERY_DOCS_MAX_LIMIT = 50;
export const QUERY_DOCS_MAX_MATCH_LENGTH = 512;
export const QUERY_DOCS_MAX_RESPONSE_BYTES = 256 * 1024;
const MAX_VALUE_LENGTH = 512;

export const DOC_KINDS = ["Episode", "TvShowEpisode", "Film", "NewsReport"] as const;
export const QUERY_DOCS_ORDERS = ["relevance", "release_desc", "release_asc"] as const;
export const QUERY_DOCS_FILTERS = [
	"id",
	"kind",
	"series",
	"spotifyId",
	"appleId",
	"youtubeId",
	"podcastAppleId",
	"newsShowId",
	"lang",
	"releaseFrom",
	"releaseBefore"
] as const;
type Filter = (typeof QUERY_DOCS_FILTERS)[number];
const PARAMS: readonly string[] = [...QUERY_DOCS_FILTERS, "match", "order", "limit", "cursor"];

/** Response key -> `search_docs` column. The only columns this route can return. */
const ITEM_COLUMNS = {
	id: "id",
	kind: "kind",
	title: "title",
	seriesName: "series_name",
	release: "release",
	duration: "duration",
	lang: "lang",
	spotifyId: "spotify_id",
	appleId: "apple_id",
	podcastAppleId: "podcast_apple_id",
	youtubeId: "youtube_id",
	newsShowId: "news_show_id",
	newsShowName: "news_show_name"
} as const;
export const QUERY_DOCS_ITEM_KEYS = Object.keys(ITEM_COLUMNS) as (keyof typeof ITEM_COLUMNS)[];

const EXACT_COLUMNS = {
	id: "d.id",
	spotifyId: "d.spotify_id",
	appleId: "d.apple_id",
	youtubeId: "d.youtube_id",
	podcastAppleId: "d.podcast_apple_id",
	newsShowId: "d.news_show_id"
} as const;

export const COUNTS_SQL = "SELECT kind, COUNT(*) AS n FROM search_docs GROUP BY kind";

/** A UTC date or date-time in the stored `release` form, so text order is time order. */
function releaseBound(name: string, value: string): string {
	const time = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}Z)?$/.test(value) ? Date.parse(value) : NaN;
	// The round trip rejects dates that roll over (2026-02-30).
	if (Number.isNaN(time) || !new Date(time).toISOString().startsWith(value.slice(0, 10))) {
		throw new SearchRequestError(`${name} must be YYYY-MM-DD or YYYY-MM-DDTHH:MM:SSZ`);
	}
	return value;
}

function filterClause(filter: Filter, value: string): { sql: string; binds: string[] } {
	switch (filter) {
		case "kind":
			if (!(DOC_KINDS as readonly string[]).includes(value)) {
				throw new SearchRequestError(`kind must be one of: ${DOC_KINDS.join(", ")}`);
			}
			return { sql: "d.kind = ?", binds: [value] };
		case "series":
			// As `GET /docs/{id}?series=`: a row written before migration 0006 may have no normalised name.
			return {
				sql: "(d.series_name_norm = ? OR (d.series_name_norm IS NULL AND d.series_name = ? COLLATE NOCASE))",
				binds: [normalizeSeriesName(value), value]
			};
		case "lang":
			// NULL means English.
			return value === "en" ? { sql: "(d.lang IS NULL OR d.lang = ?)", binds: [value] } : { sql: "d.lang = ?", binds: [value] };
		case "releaseFrom":
			return { sql: "d.release >= ?", binds: [releaseBound(filter, value)] };
		case "releaseBefore":
			return { sql: "d.release < ?", binds: [releaseBound(filter, value)] };
		default:
			return { sql: `${EXACT_COLUMNS[filter]} = ?`, binds: [value] };
	}
}

type Query = { sql: string; binds: unknown[]; limit: number; keyset: boolean };

/** Rows after the cursor's row, matching the release sort: `id` breaks ties, ascending when newest first. */
function cursorClause(cursor: string, oldestFirst: boolean): { sql: string; binds: string[] } {
	const at = cursor.indexOf("|");
	if (at < 1 || at === cursor.length - 1) throw new SearchRequestError("cursor must be a previous page's nextCursor");
	const release = cursor.slice(0, at);
	const [later, idAfter] = oldestFirst ? [">", "<"] : ["<", ">"];
	// The leading range on `release` lets SQLite seek to the cursor; an OR of two terms scans every earlier row.
	return {
		sql: `d.release ${later}= ? AND (d.release ${later} ? OR d.id ${idAfter} ?)`,
		binds: [release, release, cursor.slice(at + 1)]
	};
}

export function prepareDocsQuery(params: URLSearchParams): Query {
	const values = new Map<string, string>();
	for (const [name, raw] of params) {
		if (!PARAMS.includes(name)) throw new SearchRequestError(`unknown parameter ${name.slice(0, 64)}`);
		if (values.has(name)) throw new SearchRequestError(`${name} is given more than once`);
		const value = raw.trim();
		const max = name === "match" ? QUERY_DOCS_MAX_MATCH_LENGTH : MAX_VALUE_LENGTH;
		if (!value || value.length > max) throw new SearchRequestError(`${name} must be 1 to ${max} characters`);
		values.set(name, value);
	}

	const rawLimit = values.get("limit");
	const limit = rawLimit === undefined ? QUERY_DOCS_DEFAULT_LIMIT : /^\d+$/.test(rawLimit) ? Number(rawLimit) : 0;
	if (limit < 1 || limit > QUERY_DOCS_MAX_LIMIT) {
		throw new SearchRequestError(`limit must be an integer from 1 to ${QUERY_DOCS_MAX_LIMIT}`);
	}

	const where: string[] = [];
	const whereBinds: unknown[] = [];
	const text = values.get("match");
	let rank: ReturnType<typeof rankingSql> | null = null;
	if (text !== undefined) {
		const matched = toMatch(text, "any");
		if (matched.kind === "browse") throw new SearchRequestError("match has nothing to search for");
		if (matched.kind === "none") {
			where.push("1 = 0"); // only stopwords, as docs/search
		} else {
			where.push("search_fts MATCH ?");
			whereBinds.push(matched.expr);
			rank = rankingSql(text);
		}
	}

	const order = values.get("order");
	if (order !== undefined && !(QUERY_DOCS_ORDERS as readonly string[]).includes(order)) {
		throw new SearchRequestError(`order must be one of: ${QUERY_DOCS_ORDERS.join(", ")}`);
	}
	if (order === "relevance" && text === undefined) throw new SearchRequestError("order relevance needs match");

	for (const filter of QUERY_DOCS_FILTERS) {
		const value = values.get(filter);
		if (value === undefined) continue;
		const clause = filterClause(filter, value);
		where.push(clause.sql);
		whereBinds.push(...clause.binds);
	}

	const byRelevance = rank !== null && (order === undefined || order === "relevance");
	const cursor = values.get("cursor");
	if (cursor !== undefined) {
		if (byRelevance) throw new SearchRequestError("cursor needs order release_desc or release_asc");
		const clause = cursorClause(cursor, order === "release_asc");
		where.push(clause.sql);
		whereBinds.push(...clause.binds);
	}

	const orderSql = byRelevance
		? rank!.order
		: order === "release_asc"
			? "ORDER BY d.release ASC, d.id DESC"
			: "ORDER BY d.release DESC, d.id ASC";
	const columns = QUERY_DOCS_ITEM_KEYS.map((key) => `d.${ITEM_COLUMNS[key]} AS ${key}`);
	const select = [...(byRelevance ? [rank!.select] : []), ...columns].join(", ");
	const from = rank ? "search_fts JOIN search_docs d ON d.rowid = search_fts.rowid" : "search_docs d";
	const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
	return {
		sql: `SELECT ${select} FROM ${from} ${whereSql} ${orderSql} LIMIT ?`,
		// One row past the page says whether there are more without a COUNT.
		binds: [...(byRelevance ? rank!.binds : []), ...whereBinds, limit + 1],
		limit,
		keyset: !byRelevance
	};
}

/** Drops rows from the end until the serialised body is within the cap. */
function cappedBody(rows: Record<string, unknown>[], limit: number, keyset: boolean) {
	const items = rows.slice(0, limit).map((row) => Object.fromEntries(QUERY_DOCS_ITEM_KEYS.map((key) => [key, row[key] ?? null])));
	const encoder = new TextEncoder();
	let truncated = false;
	for (;;) {
		const hasMore = truncated || rows.length > limit;
		const last = items[items.length - 1];
		const nextCursor = keyset && hasMore && last ? `${last.release}|${last.id}` : null;
		const body = { items, count: items.length, hasMore, truncated, nextCursor };
		if (encoder.encode(JSON.stringify(body)).length <= QUERY_DOCS_MAX_RESPONSE_BYTES) return body;
		items.pop();
		truncated = true;
	}
}

export async function queryDocs(request: Request, env: SearchEnv): Promise<Response> {
	const context = { requestId: requestIdFromRequest(request), route: SearchWorkerRoute.QueryDocs };
	let query: Query;
	try {
		query = prepareDocsQuery(new URL(request.url).searchParams);
	} catch (e) {
		return badRequest(e, context);
	}
	try {
		const result = await readSession(env).prepare(query.sql).bind(...query.binds).all<Record<string, unknown>>();
		return json(cappedBody(result.results, query.limit, query.keyset), 200);
	} catch (e) {
		return d1Unavailable(e, context);
	}
}

export async function queryCounts(request: Request, env: SearchEnv): Promise<Response> {
	try {
		const result = await readSession(env).prepare(COUNTS_SQL).all<{ kind: string; n: number }>();
		const byKind: Record<string, number> = Object.fromEntries(DOC_KINDS.map((kind) => [kind, 0]));
		let total = 0;
		for (const row of result.results) {
			byKind[row.kind] = Number(row.n);
			total += Number(row.n);
		}
		return json({ total, byKind }, 200);
	} catch (e) {
		return d1Unavailable(e, { requestId: requestIdFromRequest(request), route: SearchWorkerRoute.QueryCounts });
	}
}
