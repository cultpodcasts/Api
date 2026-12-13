import { DOC_COLUMNS, toAzureSearchDocument, type AzureSearchDocRow } from "./azure-response";
import { requestIdFromRequest, readSession, SearchWorkerRoute } from "./d1-session";
import type { SearchEnv } from "./env";
import { d1Unavailable } from "./errors";
import { json } from "./health";

/**
 * Read-only lookups for the api Worker's MCP read tools (cultpodcasts/Api#359).
 *
 * - `GET /lookup/episode/{service}/{id}`: the episode a Spotify, Apple or YouTube id belongs to.
 *   Returns `{ id, kind, podcastAppleId }`. 404 when none, 409 with `ids` when more than one.
 * - `GET /docs/{id}`: one document by id, Azure-shaped, as `docs/search` returns it. Optional
 *   `series` must equal the document's series name (case-insensitive) or the answer is 404.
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
	let rows: { id: string; kind: string; podcast_apple_id: string | null }[];
	try {
		// The column name comes from an own key of SERVICE_COLUMNS (checked above), never from the request.
		const result = await readSession(env)
			.prepare(`SELECT id, kind, podcast_apple_id FROM search_docs WHERE ${column} = ?1 ORDER BY id LIMIT 3`)
			.bind(id)
			.all<{ id: string; kind: string; podcast_apple_id: string | null }>();
		rows = result.results;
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
		const found = series === null
			? await db.prepare(`${base} LIMIT 1`).bind(id).first<AzureSearchDocRow>()
			: await db.prepare(`${base} AND series_name = ?2 COLLATE NOCASE LIMIT 1`).bind(id, series.trim()).first<AzureSearchDocRow>();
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
