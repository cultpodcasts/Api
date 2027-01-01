import { DOC_COLUMNS, toAzureSearchDocument, toAzureSearchEnvelope, type AzureSearchDocRow } from "./azure-response";
import {
	logServedBy,
	READ_SESSION_CONSTRAINT,
	readSession,
	requestIdFromRequest,
	SearchWorkerRoute,
	SearchWorkerEngine,
	servedBy
} from "./d1-session";
import {
	DEFAULT_D1_HEDGE,
	HEDGE_HEADER,
	HEDGE_LOG,
	HEDGE_SKIPPED_LOG,
	HedgeOutcome,
	HedgeSkip,
	withHedgedD1Read,
	type D1HedgePolicy
} from "./d1-hedge";
import { D1ReadRetryError, DEFAULT_D1_READ_RETRY, isRetryableD1ReadError, withD1ReadRetry, type D1ReadRetryPolicy } from "./d1-read-retry";
import type { SearchEnv } from "./env";
import { badRequest, d1Unavailable, SearchRequestError, SERVICE_UNAVAILABLE, D1_OVERLOAD_RETRY_AFTER_SECONDS } from "./errors";
import { json } from "./health";
import { isLongSearch, SEARCH_BUSY_HEADER, takeLongSearchSlot } from "./long-search-gate";
import {
	coloOf,
	logArrival,
	logSlowIfNeeded,
	RequestOutcome,
	RequestTrace,
	RoundTrip,
	SearchPhase,
	watchCallerAbort
} from "./request-trace";
import { applyODataFilter, isNewsKindFilter, parseFacet } from "./odata";
import { toMatch, type SearchMode } from "./query";
import { DEFAULT_RANKING, rankingSql, relevanceScore, unwrapAzurePhraseBoost, type RankingConfig } from "./ranking";

/**
 * `POST /indexes/{index}/docs/search`: Azure AI Search docs/search over the search D1 database
 * (SP-1.9, cultpodcasts/Api#269; ported from the `search-demo/` prototype).
 *
 * Same request body the api Worker sends Azure today (`oDataSearchModel` plus what the website
 * sends): search, searchMode, filter, orderby, top/skip/count, facets and select. The index
 * name in the path is accepted as-is (one database per Worker), so the api Worker can keep its
 * Azure path and the parity harness can keep `/indexes/d1/…`. `api-version` and `api-key` are
 * ignored: the Worker is reachable only over a service binding.
 *
 * Errors: a bad body, filter or facet is 400 `{ error: { code, message } }` like Azure; a D1
 * failure or overload is 503 (retryable). A D1 overload is first retried here, bounded and with
 * jitter, on a fresh read session ({@link withD1ReadRetry}, Api #346); reads only. A read that is
 * slow rather than failed is hedged with a second read on its own session, first answer wins
 * ({@link withHedgedD1Read}, RPP #1863). Nothing here ever calls Azure.
 *
 * Reads go through one D1 session per request (SP-1.2, {@link readSession}), so they can be
 * served by the nearest read replica, and each successful request logs where it was served.
 */
export type ODataSearchRequest = {
	search?: string;
	filter?: string;
	skip?: number | string;
	top?: number | string;
	count?: boolean;
	orderby?: string;
	facets?: string[];
	searchMode?: string;
	queryType?: string;
	/** Azure $select subset: comma-separated field names. */
	select?: string;
};

export const DOCS_SEARCH_PATH = /^\/indexes\/([^/]+)\/docs\/search$/;

/** D1's limit on bound parameters in one statement (developers.cloudflare.com/d1/platform/limits). */
export const D1_MAX_BOUND_PARAMETERS = 100;

/** Azure's default and maximum page size; a larger `top` is clamped, as Azure pages at 1000. */
const DEFAULT_TOP = 50;
const MAX_TOP = 1000;
/** Azure rejects `skip` above 100,000. */
export const MAX_SKIP = 100_000;
/** Our own caps (Azure's are not documented for POST bodies); generous for anything a person types. */
export const MAX_SEARCH_LENGTH = 8 * 1024;
export const MAX_FILTER_LENGTH = 32 * 1024;
export const MAX_BODY_LENGTH = 256 * 1024;

export async function docsSearch(
	request: Request,
	env: SearchEnv,
	ranking: RankingConfig = DEFAULT_RANKING,
	retry: D1ReadRetryPolicy = DEFAULT_D1_READ_RETRY,
	/** Clock for the Api #392 instrumentation only; the retry budget keeps using `started` and `retry.now`. */
	clock: () => number = Date.now,
	hedge: D1HedgePolicy = DEFAULT_D1_HEDGE
): Promise<Response> {
	const started = Date.now();
	const requestId = requestIdFromRequest(request);
	const trace = new RequestTrace(requestId, SearchWorkerRoute.DocsSearch, coloOf(request), clock(), clock);
	// Written before any D1 work, so a request the caller aborts still leaves a line (Api #392).
	logArrival(trace, { environment: env.searchEnvironment, method: request.method });
	watchCallerAbort(request, trace);
	try {
		return await docsSearchTraced(request, env, ranking, retry, hedge, started, requestId, trace);
	} finally {
		trace.finished = true;
	}
}

async function docsSearchTraced(
	request: Request,
	env: SearchEnv,
	ranking: RankingConfig,
	retry: D1ReadRetryPolicy,
	hedge: D1HedgePolicy,
	started: number,
	requestId: string | undefined,
	trace: RequestTrace
): Promise<Response> {
	const logCtx = {
		requestId,
		route: SearchWorkerRoute.DocsSearch,
		sessionConstraint: READ_SESSION_CONSTRAINT
	};
	let req: ODataSearchRequest;
	try {
		req = parseRequest(await request.text());
	} catch (e) {
		logSlowIfNeeded(trace, RequestOutcome.BadRequest, { status: 400 });
		return badRequest(e, { ...logCtx, durationMs: Date.now() - started });
	}
	// A long search takes one of the shared slots before any D1 read, and gives it back when done (Api #525).
	const long = isLongSearch(unwrapAzurePhraseBoost(req.search, req.queryType), req.searchMode);
	let slot;
	if (long) {
		const waitStarted = Date.now();
		slot = await takeLongSearchSlot(env.LONG_SEARCH_GATE, requestId, request.signal);
		console.info("search: long search slot", { requestId, waitMs: Date.now() - waitStarted, busy: slot.busy, gone: slot.gone });
		// Nobody is left to answer, so nothing is read.
		if (slot.gone) return json(SERVICE_UNAVAILABLE, 503);
		if (slot.busy) {
			logSlowIfNeeded(trace, RequestOutcome.D1Failure, { status: 503 });
			return json(SERVICE_UNAVAILABLE, 503, {
				[SEARCH_BUSY_HEADER]: "1",
				"retry-after": D1_OVERLOAD_RETRY_AFTER_SECONDS
			});
		}
		// The wait does not use up the overload retry budget.
		started = Date.now();
	}
	// The budget clock stops both reads once one has answered; an overload stops the hedge.
	let answered = false;
	let sawOverload = false;
	let bothFailed = false;
	const attemptRead = async (attempt: number, hedged: boolean): Promise<SearchRead> => {
		if (answered) throw new Error("superseded: the request has already been answered");
		try {
			return await runSearch(req, env, readSession(env), ranking, attempt, hedged, trace, () => answered);
		} catch (e) {
			if (isRetryableD1ReadError(e)) sawOverload = true;
			throw e;
		}
	};
	const hedgeLine = () => ({
		requestId,
		route: SearchWorkerRoute.DocsSearch,
		environment: env.searchEnvironment ?? "unknown",
		engine: SearchWorkerEngine.D1,
		colo: trace.colo,
		afterMs: hedge.delayMs
	});
	try {
		// One read session per attempt: a retry or a hedge may reach a less busy replica, and each
		// attempt still reads one consistent database (page, count, facets and subjects).
		const { value: read, hedge: outcome } = await withHedgedD1Read<SearchRead>(
			{
				primary: async () => (await withD1ReadRetry((attempt) => attemptRead(attempt, false), started, retry)).value,
				hedge: () => attemptRead(1, true),
				blocked: () =>
					request.signal?.aborted ? HedgeSkip.CallerAborted
						: sawOverload ? HedgeSkip.Overload
							: long ? HedgeSkip.LongSearch : undefined,
				onHedge: () => console.info(HEDGE_LOG, hedgeLine()),
				onSkip: (reason) => console.info(HEDGE_SKIPPED_LOG, { ...hedgeLine(), reason }),
				onBothFailed: () => (bothFailed = true)
			},
			hedge
		);
		answered = true;
		return respond(env, read, outcome, started, requestId, trace);
	} catch (e) {
		answered = true;
		const durationMs = Date.now() - started;
		const attempts = e instanceof D1ReadRetryError ? e.attempts : 1;
		const cause = e instanceof D1ReadRetryError ? e.lastError : e;
		if (cause instanceof SearchRequestError) {
			logSlowIfNeeded(trace, RequestOutcome.BadRequest, { status: 400, attempts });
			return badRequest(cause, { ...logCtx, durationMs });
		}
		const hedged = bothFailed ? { hedge: HedgeOutcome.BothFailed } : {};
		logSlowIfNeeded(trace, RequestOutcome.D1Failure, { status: 503, attempts, ...hedged });
		const response = d1Unavailable(cause, { ...logCtx, durationMs, attempts, retryCount: attempts - 1, ...trace.fields(), ...hedged });
		if (bothFailed) response.headers.set(HEDGE_HEADER, HedgeOutcome.BothFailed);
		return response;
	} finally {
		await slot?.release();
	}
}

/** A non-negative integer (or integer string, as the demo accepted), else a 400. */
function nonNegativeInteger(name: string, value: unknown): number | undefined {
	if (value === undefined || value === null) return undefined;
	const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
	if (!Number.isSafeInteger(n) || n < 0) throw new SearchRequestError(`${name} must be a non-negative integer`);
	return n;
}

export function parseRequest(raw: string): ODataSearchRequest {
	if (raw.length > MAX_BODY_LENGTH) throw new SearchRequestError(`request body is too large (at most ${MAX_BODY_LENGTH} characters)`);
	let body: unknown;
	try {
		body = JSON.parse(raw);
	} catch {
		throw new SearchRequestError("request body is not valid JSON");
	}
	if (body === null || typeof body !== "object" || Array.isArray(body)) {
		throw new SearchRequestError("request body must be a JSON object");
	}
	const req = body as ODataSearchRequest;
	for (const key of ["search", "filter", "orderby", "searchMode", "queryType", "select"] as const) {
		if (req[key] !== undefined && req[key] !== null && typeof req[key] !== "string") {
			throw new SearchRequestError(`${key} must be a string`);
		}
	}
	if ((req.search?.length ?? 0) > MAX_SEARCH_LENGTH) {
		throw new SearchRequestError(`search is too long (at most ${MAX_SEARCH_LENGTH} characters)`);
	}
	if ((req.filter?.length ?? 0) > MAX_FILTER_LENGTH) {
		throw new SearchRequestError(`filter is too long (at most ${MAX_FILTER_LENGTH} characters)`);
	}
	const top = nonNegativeInteger("top", req.top);
	const skip = nonNegativeInteger("skip", req.skip);
	if (skip !== undefined && skip > MAX_SKIP) throw new SearchRequestError(`skip must be at most ${MAX_SKIP}`);
	req.top = top === undefined ? undefined : Math.min(top, MAX_TOP);
	req.skip = skip;
	if (req.facets !== undefined && req.facets !== null) {
		if (!Array.isArray(req.facets) || !req.facets.every((f) => typeof f === "string")) {
			throw new SearchRequestError("facets must be an array of strings");
		}
	}
	return req;
}

/**
 * ORDER BY for a page (SP-1.7, cultpodcasts/Api#224). Every order ends in `d.id`, so rows that tie
 * (same `release` second, same bm25 score) always come back in the same order and `skip` paging
 * never repeats or drops one. Azure breaks those ties arbitrarily, which is why same-second groups
 * shuffled between the two engines.
 *
 * - `release desc` (and browsing with no search text): newest first, ties by `id` ascending:
 *   exactly the order of `idx_search_docs_release (release DESC, id)`, so browse pages read the index
 *   without a sort.
 * - `release asc`: the exact reverse (`id` descending inside a tie), so the oldest-first list is the
 *   newest-first list read backwards, and the same index serves it scanned in reverse.
 * - Relevance (search text, no orderby): `relevance`, the ranking's own order from
 *   `rankingSql()` (SP-1.8: title/AKA tier, weighted bm25, then `d.id` ascending). `null` when there
 *   is no search text, which browses newest first.
 *
 * `release` is ISO-8601 UTC text in one fixed format, so text order is time order.
 */
export function orderBy(orderby: string | undefined, relevance: string | null): string {
	const ob = (orderby ?? "").trim().toLowerCase();
	if (ob === "release asc") return "ORDER BY d.release ASC, d.id DESC";
	if (ob === "release desc" || relevance === null) return "ORDER BY d.release DESC, d.id ASC";
	return relevance;
}

export type SearchStatement = { sql: string; binds: unknown[] };

/** D1 allows at most 5 SELECTs in one compound statement. */
export const D1_MAX_COMPOUND_SELECTS = 5;

/** Rows are `{ part, value, count }`; part 0 is the total, part n is `facets[n - 1]`. */
export type AggregateStatement = SearchStatement & { parts: number[] };

/** Column of `search_docs` behind each facet; `podcastName` is the old name of `seriesName`. */
const FACET_COLUMNS: Record<string, string> = {
	contentKind: "kind",
	newsShowId: "news_show_id",
	newsOrganisationId: "news_organisation_id",
	lang: "lang"
};
const facetColumn = (field: string) => FACET_COLUMNS[field] ?? "series_name";

/**
 * A text search's count and facets over one read of its matches (Api #525). Run separately, each one
 * repeats the full-text match and the row reads, and a long title-like search matches most of the index.
 */
function aggregateStatements(
	withCtes: string[],
	from: string,
	whereSql: string,
	binds: unknown[],
	count: boolean,
	facets: { field: string; count: number }[]
): AggregateStatement[] {
	const columns = [...new Set(facets.filter((f) => f.field !== "subjects").map((f) => facetColumn(f.field)))]; // pragma: allowlist secret
	const hits = `hits AS MATERIALIZED (SELECT ${["d.rowid AS hit", ...columns.map((c) => `d.${c}`)].join(", ")} FROM ${from} ${whereSql})`;
	const withSql = `WITH ${[...withCtes, hits].join(", ")} `;
	const selects = facets.map((f, i) => {
		const part = i + 1;
		let body: string;
		if (f.field === "subjects") { // pragma: allowlist secret
			// CROSS JOIN keeps the matches as the outer loop.
			body = `s.subject AS value, COUNT(*) AS count FROM hits CROSS JOIN doc_subjects s ON s.rowid_ref = hits.hit GROUP BY 2`; // pragma: allowlist secret
		} else {
			const column = facetColumn(f.field);
			const value = column === "lang" ? "COALESCE(lang, 'en')" : column;
			const notNull = column === "lang" || column === "kind" ? "" : ` WHERE ${column} IS NOT NULL`;
			body = `${value} AS value, COUNT(*) AS count FROM hits${notNull} GROUP BY 2`;
		}
		return { part, sql: `SELECT * FROM (SELECT ${part} AS part, ${body} ORDER BY count DESC, value ASC LIMIT ${f.count})` };
	});
	if (count) selects.unshift({ part: 0, sql: "SELECT 0 AS part, NULL AS value, COUNT(*) AS count FROM hits" });
	const statements: AggregateStatement[] = [];
	for (let i = 0; i < selects.length; i += D1_MAX_COMPOUND_SELECTS) {
		const chunk = selects.slice(i, i + D1_MAX_COMPOUND_SELECTS);
		statements.push({
			sql: `${withSql}${chunk.map((s) => s.sql).join(" UNION ALL ")} ORDER BY part, count DESC, value ASC`,
			binds,
			parts: chunk.map((s) => s.part)
		});
	}
	return statements;
}

export type PreparedSearch = {
	page: SearchStatement;
	count: SearchStatement | null;
	facets: { field: string; statement: SearchStatement }[];
	/**
	 * A text search's count and facets as one statement per {@link D1_MAX_COMPOUND_SELECTS} of them, run
	 * instead of `count` and `facets` (Api #525). Null for a browse, or when there is only one to run.
	 */
	aggregates: AggregateStatement[] | null;
	/** True when the page is ordered by relevance (`rankingSql`), false for a browse. */
	scored: boolean;
};

/**
 * Page, count and facet SQL for one docs/search body.
 *
 * A top-level `subjects/any` AND conjunct is a MATERIALIZED `subject_hits` CTE
 * (see `applyODataFilter`). On a browse, that CTE is the left side of a CROSS JOIN, so it stays
 * the outer loop: a reorderable JOIN, or a WHERE `IN`, lets SQLite start at `idx_search_docs_lang`
 * when `sqlite_stat1` is empty and the subject page's English lang clause is present.
 * The CTE's binds are the first placeholders in the statement.
 */
export function prepareSearch(req: ODataSearchRequest, ranking: RankingConfig = DEFAULT_RANKING): PreparedSearch {
	const mode: SearchMode = req.searchMode === "all" ? "all" : "any";
	// The api Worker rewrites unquoted queries for Azure (`"q"^10 OR (q)`); D1 ranks the original natively.
	const search = unwrapAzurePhraseBoost(req.search, req.queryType) ?? "";
	const matched = toMatch(search, mode);
	const match = matched.kind === "match" ? matched.expr : null;
	// parseRequest has already checked these are integers in range.
	const top = Number(req.top ?? DEFAULT_TOP);
	const skip = Number(req.skip ?? 0);

	const where: string[] = [];
	const matchBinds: unknown[] = [];
	const filterBinds: unknown[] = [];
	let subjectHits: { alias: string; sql: string; binds: unknown[] }[] = [];
	let newsKind = false;
	// Relevance: title/AKA phrase-first tiers, then weighted bm25 (SP-1.8, ranking.ts). Browse: no score.
	const rank = match ? rankingSql(search, ranking) : null;
	if (match) {
		where.push("search_fts MATCH ?");
		matchBinds.push(match);
	} else if (matched.kind === "none") {
		where.push("1 = 0"); // query text was all stopwords
	}
	if (req.filter?.trim()) {
		const applied = applyODataFilter(req.filter);
		subjectHits = applied.subjectHits;
		newsKind = isNewsKindFilter(applied);
		if (applied.whereSql) {
			where.push(applied.whereSql);
			filterBinds.push(...applied.whereBinds);
		}
	}
	// Subject hits lead a browse. CROSS JOIN keeps that order: a plain JOIN is reordered onto the lang index.
	// A text search stays on search_fts and then keeps the hits that are in the CTE.
	let from: string;
	if (!match && subjectHits.length) {
		const [first, ...rest] = subjectHits;
		from = `${first.alias} CROSS JOIN search_docs d ON d.rowid = ${first.alias}.rowid_ref`;
		for (const extra of rest) from += ` CROSS JOIN ${extra.alias} ON ${extra.alias}.rowid_ref = d.rowid`;
	} else if (match) {
		from = "search_fts JOIN search_docs d ON d.rowid = search_fts.rowid";
		for (const hit of subjectHits) from += ` JOIN ${hit.alias} ON ${hit.alias}.rowid_ref = d.rowid`;
	} else {
		from = "search_docs d";
	}
	const withSql = subjectHits.length
		? `WITH ${subjectHits.map((hit) => `${hit.alias} AS MATERIALIZED (${hit.sql})`).join(", ")} `
		: "";
	const withBinds = subjectHits.flatMap((hit) => hit.binds);
	// Lists bind as one JSON parameter, so only a filter with ~100 separate comparisons gets here.
	// The page statement also binds the MATCH, the ranking values (at most 6), LIMIT and OFFSET.
	// CTE binds are first: the WITH clause is written before SELECT.
	const reserved = matchBinds.length + (rank?.binds.length ?? 0) + 2;
	const filterValues = withBinds.length + filterBinds.length;
	if (filterValues + reserved > D1_MAX_BOUND_PARAMETERS) {
		throw new SearchRequestError(`filter has too many values (at most ${D1_MAX_BOUND_PARAMETERS - reserved} comparisons)`);
	}
	const facetSpecs = (req.facets ?? []).map(parseFacet);
	const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
	// A News kind browse has few matches, but SQLite walks the release index for its order and reads most
	// of the table to fill a page. `+` takes that index away, so the page uses both kind indexes, as the
	// count does, and sorts the matches (Api #609). Every other browse keeps the release index.
	const ordered = orderBy(req.orderby, rank?.order ?? null);
	const orderSql = newsKind && !match ? ordered.replace("d.release", "+d.release") : ordered;
	const select = `${rank ? rank.select : "3 AS tier, 0 AS bm"}, ${DOC_COLUMNS.map((c) => `d.${c}`).join(", ")}`;
	const whereBinds = [...matchBinds, ...filterBinds];

	const page: SearchStatement = {
		sql: `${withSql}SELECT ${select} FROM ${from} ${whereSql} ${orderSql} LIMIT ? OFFSET ?`,
		binds: [...withBinds, ...(rank?.binds ?? []), ...whereBinds, top, skip]
	};
	const count: SearchStatement | null = req.count
		? { sql: `${withSql}SELECT COUNT(*) AS n FROM ${from} ${whereSql}`, binds: [...withBinds, ...whereBinds] }
		: null;
	const facets = facetSpecs.map((f) => {
		// f.count is a parsed integer (parseFacet), safe to inline. Ties on count end in `value`, so
		// a LIMIT that cuts a tie returns the same buckets every time (SP-1.7).
		// series_name, news_show_id and news_organisation_id can be NULL (Films, desk reports, most rows). Azure never returns a null
		// facet bucket; exclude those rows so D1 matches (Api #338). lang uses COALESCE; contentKind
		// and subjects cannot be null.
		const facetSql =
			f.field === "subjects" // pragma: allowlist secret
				? `SELECT s.subject AS value, COUNT(*) AS count FROM ${from} JOIN doc_subjects s ON s.rowid_ref = d.rowid ${whereSql} GROUP BY s.subject ORDER BY count DESC, value ASC LIMIT ${f.count}` // pragma: allowlist secret
				: f.field === "lang"
					? `SELECT COALESCE(d.lang, 'en') AS value, COUNT(*) AS count FROM ${from} ${whereSql} GROUP BY COALESCE(d.lang, 'en') ORDER BY count DESC, value ASC LIMIT ${f.count}`
					: (() => {
							const col = `d.${facetColumn(f.field)}`;
							const facetWhere =
								f.field === "contentKind"
									? whereSql
									: whereSql
										? `${whereSql} AND ${col} IS NOT NULL`
										: `WHERE ${col} IS NOT NULL`;
							return `SELECT ${col} AS value, COUNT(*) AS count FROM ${from} ${facetWhere} GROUP BY 1 ORDER BY count DESC, value ASC LIMIT ${f.count}`;
						})();
		return { field: f.field, statement: { sql: `${withSql}${facetSql}`, binds: [...withBinds, ...whereBinds] } };
	});
	const aggregates =
		match && facetSpecs.length + (count ? 1 : 0) > 1
			? aggregateStatements(
					subjectHits.map((hit) => `${hit.alias} AS MATERIALIZED (${hit.sql})`),
					from,
					whereSql,
					[...withBinds, ...whereBinds],
					count !== null,
					facetSpecs
				)
			: null;
	return { page, count, facets, aggregates, scored: match !== null };
}

/** One complete read: what the response and its log line need. Nothing is logged until it wins. */
type SearchRead = {
	body: unknown;
	reads: { meta?: D1Meta }[];
	attempt: number;
	hedged: boolean;
};

/** `db` is this read's session: every statement below must use it, never `env.SEARCH_DB`. */
async function runSearch(
	req: ODataSearchRequest,
	env: SearchEnv,
	db: D1DatabaseSession,
	ranking: RankingConfig,
	attempt: number,
	hedged: boolean,
	trace: RequestTrace,
	/** True once the other read has answered: this one then skips its second round trip. */
	superseded: () => boolean
): Promise<SearchRead> {
	const prepared = prepareSearch(req, ranking);
	const statements = [db.prepare(prepared.page.sql).bind(...prepared.page.binds)];
	const aggregateSql = prepared.aggregates ?? [
		...(prepared.count ? [prepared.count] : []),
		...prepared.facets.map((facet) => facet.statement)
	];
	for (const statement of aggregateSql) statements.push(db.prepare(statement.sql).bind(...statement.binds));

	const results = await trace.timed(RoundTrip.Batch, attempt, () => db.batch(statements), hedged);
	const reads: { meta?: D1Meta }[] = [...results];
	const docs = results[0].results as unknown as (AzureSearchDocRow & { tier: number; bm: number })[];

	const want = req.select
		? new Set(
				req.select
					.split(",")
					.map((s) => s.trim())
					.filter(Boolean)
			)
		: null;
	const subjectsByDoc = new Map<number, string[]>(); // pragma: allowlist secret
	if (superseded()) throw new Error("superseded: the request has already been answered");
	if (docs.length && (!want || want.has("subjects"))) { // pragma: allowlist secret
		const subjectRows = await trace.timed(RoundTrip.Subjects, attempt, () => db.prepare(
			// One JSON bind: a page can hold up to MAX_TOP hits, far past D1's 100-parameter limit.
			"SELECT rowid_ref, subject FROM doc_subjects WHERE rowid_ref IN (SELECT value FROM json_each(?))" // pragma: allowlist secret
		)
			.bind(JSON.stringify(docs.map((d) => d.rowid)))
			.all<{ rowid_ref: number; subject: string }>(), hedged);
		reads.push(subjectRows);
		for (const row of subjectRows.results) {
			const list = subjectsByDoc.get(row.rowid_ref) ?? []; // pragma: allowlist secret
			list.push(row.subject);
			subjectsByDoc.set(row.rowid_ref, list); // pragma: allowlist secret
		}
	}

	const project = (full: Record<string, unknown>) => {
		if (!want) return full;
		const out: Record<string, unknown> = { "@search.score": full["@search.score"] };
		for (const k of want) if (k in full) out[k] = full[k];
		return out;
	};
	const { total, facets } = readAggregates(prepared, results.slice(1));
	const body = toAzureSearchEnvelope(
		docs.map((d) =>
			project(toAzureSearchDocument(d, prepared.scored ? relevanceScore(d.tier, d.bm) : 1, subjectsByDoc.get(d.rowid) ?? []))
		), // pragma: allowlist secret
		{
			...(total !== undefined ? { count: total } : {}),
			...(prepared.facets.length ? { facets } : {})
		}
	);
	return { body, reads, attempt, hedged };
}

/** Count and facet buckets from the statements after the page, in either shape. */
function readAggregates(prepared: PreparedSearch, results: D1Result[]) {
	const facets: Record<string, unknown> = {};
	if (!prepared.aggregates) {
		const total = prepared.count ? (results[0].results[0] as { n: number }).n : undefined;
		prepared.facets.forEach((f, i) => {
			facets[f.field] = results[(prepared.count ? 1 : 0) + i].results;
		});
		return { total, facets };
	}
	const rows = results.flatMap((r) => r.results as { part: number; value: unknown; count: number }[]);
	prepared.facets.forEach((f, i) => {
		facets[f.field] = rows.filter((row) => row.part === i + 1).map(({ value, count }) => ({ value, count }));
	});
	const total = prepared.count ? rows.find((row) => row.part === 0)!.count : undefined;
	return { total, facets };
}

/** Logs and answers from the read that won. */
function respond(
	env: SearchEnv,
	read: SearchRead,
	outcome: HedgeOutcome | undefined,
	started: number,
	requestId: string | undefined,
	trace: RequestTrace
): Response {
	const { body, reads, attempt, hedged } = read;
	const summary = servedBy(reads);
	const hedge = outcome === undefined ? {} : { hedge: outcome };
	trace.phase = SearchPhase.Respond;
	logServedBy(SearchWorkerRoute.DocsSearch, env, reads, {
		requestId,
		status: 200,
		durationMs: Date.now() - started,
		attempts: attempt,
		retryCount: attempt - 1,
		...trace.fields(hedged),
		...hedge
	});
	logSlowIfNeeded(trace, RequestOutcome.Ok, { status: 200, attempts: attempt, ...hedge });
	const headers: Record<string, string> = {
		"x-search-session-constraint": READ_SESSION_CONSTRAINT
	};
	if (summary.servedByRegion) {
		headers["x-search-served-by-region"] = summary.servedByRegion;
	}
	if (outcome !== undefined) {
		headers[HEDGE_HEADER] = outcome;
	}
	return json(body, 200, headers);
}
