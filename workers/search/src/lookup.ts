import { DOC_COLUMNS, toAzureSearchDocument, type AzureSearchDocRow } from "./azure-response";
import { requestIdFromRequest, readSession, SearchWorkerRoute } from "./d1-session";
import type { SearchEnv } from "./env";
import { d1Unavailable } from "./errors";
import { json } from "./health";
import { normalizeSeriesName } from "./series-norm";

/**
 * Read-only lookups for the api Worker's MCP read tools (cultpodcasts/Api#359).
 *
 * - `GET /lookup/episode/{service}/{id}`: the episode a Spotify, Apple or YouTube id belongs to.
 *   A YouTube id matches the primary `youtube_id` first; only when no document has it, an additional
 *   upload in `youtube_alternates` (cultpodcasts/Api#365). Returns `{ id, kind, podcastAppleId }`. 404 when none, 409 with `ids` when more than one.
 * - `GET /docs/{id}`: one document by id, Azure-shaped, as `docs/search` returns it. Optional
 *   `series` must equal the document's series name, compared case- and accent-insensitively
 *   (`normalizeSeriesName`, migration 0006), or the answer is 404.
 *
 * Both read through a D1 session (replica-eligible) and never write. Auth is the api Worker's
 * (service binding only, no public ingress).
 */
export const LOOKUP_EPISODE_PATH = /^\/lookup\/episode\/([^/]+)\/([^/]+)$/;
export const DOC_BY_ID_PATH = /^\/docs\/([^/]+)$/;

const SERVICE_COLUMNS = {
	spotify: "spotify_id",
	apple: "apple_id",
	youtube: "youtube_id"
} as const;
type LookupService = keyof typeof SERVICE_COLUMNS;

const MAX_ID_LENGTH = 512;

/**
 * Documents that hold the YouTube id as an additional upload. `youtube_alternates` is a JSON array of
 * tokens `{youTubeId}|{release}|{channelName}` (migration 0003); the id is the part before the first
 * `|`, compared exactly (never a substring). `youtube_alternates IS NOT NULL` lets SQLite use the
 * partial index idx_search_docs_youtube_alternates (migration 0006), so the cost is bounded by the
 * number of documents that have alternates, not by the size of the table (a test pins the query plan).
 */
export const YOUTUBE_ALTERNATE_SQL =
	"SELECT id, kind, podcast_apple_id FROM search_docs WHERE youtube_alternates IS NOT NULL " +
	"AND EXISTS (SELECT 1 FROM json_each(search_docs.youtube_alternates) a " +
	"WHERE substr(a.value || '|', 1, instr(a.value || '|', '|') - 1) = ?1) ORDER BY id LIMIT 3";

function errorBody(code: string, message: string) {
	return { error: { code, message } };
}

function decodeSegment(raw: string): string | null {
	try {
		const value = decodeURIComponent(raw).trim();
		return value.length > 0 && value.length <= MAX_ID_LENGTH ? value : null;
	} catch {
		return null;
	}
}

export async function lookupEpisodeByService(request: Request, env: SearchEnv, service: string, rawId: string): Promise<Response> {
	const requestId = requestIdFromRequest(request);
	const route = SearchWorkerRoute.LookupEpisode;
	// own-property check, not `in`: inherited keys (constructor, toString, __proto__) must be a 400, never a column.
	if (!Object.prototype.hasOwnProperty.call(SERVICE_COLUMNS, service)) {
		return json(errorBody("BadRequest", "service must be spotify, apple or youtube."), 400);
	}
	const id = decodeSegment(rawId);
	if (id === null) {
		return json(errorBody("BadRequest", "id is required and must be at most 512 characters."), 400);
	}
	const column = SERVICE_COLUMNS[service as LookupService];
	type Row = { id: string; kind: string; podcast_apple_id: string | null };
	let rows: Row[];
	try {
		const db = readSession(env);
		// The column name comes from an own key of SERVICE_COLUMNS (checked above), never from the request.
		rows = (await db.prepare(`SELECT id, kind, podcast_apple_id FROM search_docs WHERE ${column} = ?1 ORDER BY id LIMIT 3`).bind(id).all<Row>()).results;
		// A primary id wins without a second read; the alternate probe runs only on a miss.
		if (rows.length === 0 && service === "youtube") {
			rows = (await db.prepare(YOUTUBE_ALTERNATE_SQL).bind(id).all<Row>()).results;
		}
	} catch (e) {
		return d1Unavailable(e, { requestId, route });
	}
	if (rows.length === 0) {
		return json(errorBody("NotFound", `No document has ${service} id ${id}.`), 404);
	}
	if (rows.length > 1) {
		return json({ error: { code: "Ambiguous", message: `More than one document has ${service} id ${id}.` }, ids: rows.slice(0, 2).map((r) => r.id) }, 409);
	}
	const [row] = rows;
	return json({ id: row.id, kind: row.kind, podcastAppleId: row.podcast_apple_id ?? null }, 200);
}

export async function docById(request: Request, env: SearchEnv, rawId: string): Promise<Response> {
	const requestId = requestIdFromRequest(request);
	const route = SearchWorkerRoute.Doc;
	const id = decodeSegment(rawId);
	if (id === null) {
		return json(errorBody("BadRequest", "id is required and must be at most 512 characters."), 400);
	}
	const series = new URL(request.url).searchParams.get("series");
	if (series !== null && series.trim().length === 0) {
		return json(errorBody("BadRequest", "series, when given, must not be empty."), 400);
	}
	let row: AzureSearchDocRow | null;
	let subjects: string[];
	try {
		const db = readSession(env);
		const base = `SELECT ${DOC_COLUMNS.join(", ")} FROM search_docs WHERE id = ?1`;
		// A NULL series_name_norm is a row written before migration 0006 whose name is not printable ASCII (the
		// backfill cannot fold it): compare it the old way, ASCII-only COLLATE NOCASE, until it is next pushed.
		const found = series === null
			? await db.prepare(`${base} LIMIT 1`).bind(id).first<AzureSearchDocRow>()
			: await db
					.prepare(`${base} AND (series_name_norm = ?2 OR (series_name_norm IS NULL AND series_name = ?3 COLLATE NOCASE)) LIMIT 1`)
					.bind(id, normalizeSeriesName(series), series.trim())
					.first<AzureSearchDocRow>();
		row = found ?? null;
		if (row === null) {
			return json(errorBody("NotFound", `No document has id ${id}.`), 404);
		}
		const subjectRows = await db
			.prepare("SELECT subject FROM doc_subjects WHERE rowid_ref = ?1 ORDER BY subject")
			.bind(row.rowid)
			.all<{ subject: string }>();
		subjects = subjectRows.results.map((r) => r.subject);
	} catch (e) {
		return d1Unavailable(e, { requestId, route });
	}
	return json(toAzureSearchDocument(row, 1, subjects), 200);
}
