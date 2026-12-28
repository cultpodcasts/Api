/**
 * MCP audit log (cultpodcasts/Api#412). One row per tool call, written before the downstream call (`started`) and
 * finished after it, so a crash part-way stays visible. The database is `mcpAuditDB`
 * (migrations-mcp-audit/); where it is not bound (api-preview), read tools run unrecorded and write tools refuse.
 *
 * Retention (D5): apply and refused rows are kept for ever, other rows 400 days. A read or dry-run row refused by the
 * rate limit (429) counts as an other row. `purgeMcpAudit` holds the only DELETE.
 */

export type McpAuditMode = "read" | "dry-run" | "apply";
export type McpAuditStatus = "ok" | "error" | "refused";

export type McpAuditCaller = {
	clientId: string;
	subject?: string;
	requestIp?: string;
	workerVersion: string;
};

export type McpAuditStart = McpAuditCaller & {
	tool: string;
	mode: McpAuditMode;
	args: unknown;
	/** The tool's `inputSchema.properties`. Argument names outside it are not stored. */
	declaredArgs?: McpDeclaredArgs;
	reason?: string;
	requestedBy?: string;
	approvedBy?: string;
	batchId?: string;
};

/** What an argument declares: its schema type, or `isId` for a list of ids. */
export type McpDeclaredArg = {
	type?: string;
	enum?: readonly string[];
	minimum?: number;
	maximum?: number;
	properties?: McpDeclaredArgs;
	isId?: boolean;
};

/** Declared argument names and what each declares. */
export type McpDeclaredArgs = Readonly<Record<string, McpDeclaredArg>>;

export type McpAuditFinish = {
	status: McpAuditStatus;
	durationMs: number;
	httpStatus?: number;
	planHash?: string;
	resultSummary?: unknown;
	/** Stored as given: an undo must restore exactly what was deleted, so these are never redacted. */
	deletedRecords?: unknown;
};

export const MCP_AUDIT_RETENTION_DAYS = 400;
/** Longest stored summary. Write calls and results get more, so every id of a call at a write tool's cap is kept. */
const MAX_READ_SUMMARY_CHARS = 4000;
const MAX_SUMMARY_CHARS = 40_000;
const MAX_SUMMARY_ARRAY = 500;
/** Arguments nested deeper than this are hashed as a placeholder. */
const MAX_ARG_DEPTH = 16;
const TOO_DEEP = "<nested>";

const SECRET_KEY = /secret|token|password|authorization|connection_?string|api_?key|account_?key|^key$/i;
const SECRET_TEXT: readonly RegExp[] = [
	/\bBearer\s+[^\s"']+/gi,
	/\beyJ[\w-]+\.[\w-]+\.[\w-]+/g,
	/\b(sig|AccountKey|SharedAccessKey|client_secret|password)=[^&;\s"']+/gi
];

/** Argument names whose values are ids or fixed words. Any other string is free text and is not stored. */
const PLAIN_ARGS = new Set([
	"id", "ids", "episodeId", "podcastId", "reportIds", "newsShowId", "newsOrganisationId", "spotifyId", "appleId", "podcastAppleId",
	"youtubeId", "kind", "service", "order", "lang", "releaseFrom", "releaseBefore", "batchId", "planHash", "targetId",
	"targetKind", "filmId", "reportId"
]);

export function redactText(text: string): string {
	return SECRET_TEXT.reduce((result, pattern) => result.replace(pattern, "[redacted]"), text);
}

/** A copy with secret-named properties and secret-shaped strings removed. */
export function redact(value: unknown): unknown {
	if (typeof value === "string") {
		return redactText(value);
	}
	if (Array.isArray(value)) {
		return value.map(redact);
	}
	if (value !== null && typeof value === "object") {
		return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, SECRET_KEY.test(k) ? "[redacted]" : redact(v)]));
	}
	return value;
}

function lengthOnly(value: unknown): string {
	if (typeof value === "string") {
		return `<string:${value.length}>`;
	}
	return Array.isArray(value) ? `<array:${value.length}>` : `<${typeof value}>`;
}

function summariseId(value: unknown, key: string): string {
	return typeof value === "string" && PLAIN_ARGS.has(key) && /^[\w.:-]{1,64}$/.test(value) ? redactText(value) : lengthOnly(value);
}

/** A value is stored as sent only when it matches what its argument declares; otherwise its type and length are. */
function summariseArg(value: unknown, key: string, declared: McpDeclaredArg): unknown {
	if (value === null) {
		return null;
	}
	if (declared.isId) {
		if (!Array.isArray(value)) {
			return lengthOnly(value);
		}
		const items = value.slice(0, MAX_SUMMARY_ARRAY).map((item) => summariseId(item, "ids"));
		return value.length > MAX_SUMMARY_ARRAY ? { truncated: true, count: value.length, items } : items;
	}
	switch (declared.type) {
		case "string":
			return declared.enum && !declared.enum.includes(value as string) ? lengthOnly(value) : summariseId(value, key);
		case "integer":
			return Number.isInteger(value) && (value as number) >= declared.minimum! && (value as number) <= declared.maximum!
				? value
				: lengthOnly(value);
		case "object":
			return summariseArgs(value, declared.properties ?? {});
		default:
			return typeof value === "boolean" ? value : lengthOnly(value);
	}
}

function summariseArgs(value: unknown, declared: McpDeclaredArgs): unknown {
	if (value === null || typeof value !== "object" || Array.isArray(value)) {
		return lengthOnly(value);
	}
	let unknown = 0;
	return Object.fromEntries(
		Object.entries(value).filter(([k]) => k !== "reason").map(([k, v]) =>
			Object.prototype.hasOwnProperty.call(declared, k)
				? [k, summariseArg(v, k, declared[k])]
				: [`<unknown:${++unknown}>`, "<omitted>"]));
}

/**
 * JSON with object keys sorted, so equal values hash equally. `maxDepth` cuts off deeper values; without it the
 * whole value is covered.
 */
export function canonicalJson(value: unknown, maxDepth = Number.POSITIVE_INFINITY, depth = 0): string {
	if (value !== null && typeof value === "object") {
		if (depth >= maxDepth) {
			return JSON.stringify(TOO_DEEP);
		}
		if (Array.isArray(value)) {
			return `[${value.map((item) => canonicalJson(item, maxDepth, depth + 1)).join(",")}]`;
		}
		const entries = Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1));
		return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v, maxDepth, depth + 1)}`).join(",")}}`;
	}
	return JSON.stringify(value) ?? "null";
}

export async function sha256Hex(text: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A copy with lists, objects and strings cut to `keep` entries, each cut one saying so and its original size. */
function shortened(value: unknown, keep: number): unknown {
	if (typeof value === "string") {
		return value.length > keep ? `${value.slice(0, keep)}<truncated:${value.length}>` : value;
	}
	if (Array.isArray(value)) {
		const items = value.slice(0, keep).map((item) => shortened(item, keep));
		return value.length > keep ? { truncated: true, count: value.length, items } : items;
	}
	if (value !== null && typeof value === "object") {
		const entries = Object.entries(value);
		const kept = Object.fromEntries(entries.slice(0, keep).map(([k, v]) => [k, shortened(v, keep)]));
		return entries.length > keep ? { ...kept, truncated: true, keys: entries.length } : kept;
	}
	return value;
}

/** JSON of at most `maxChars` characters. It always parses: a long value is shortened by structure, never cut. */
function bounded(value: unknown, maxChars: number): string {
	const full = JSON.stringify(value ?? null);
	if (full.length <= maxChars) {
		return full;
	}
	for (let keep = MAX_SUMMARY_ARRAY; keep > 0; keep = Math.floor(keep / 2)) {
		const json = JSON.stringify(shortened(value, keep));
		if (json.length <= maxChars) {
			return json;
		}
	}
	return JSON.stringify({ truncated: true, chars: full.length });
}

/** Writes the `started` row and returns its id. Throws when it cannot: the caller decides whether to go on. */
export async function startMcpAudit(db: D1Database, entry: McpAuditStart): Promise<string> {
	const id = crypto.randomUUID();
	const { reason: _reason, ...hashed } = (entry.args ?? {}) as Record<string, unknown>;
	await db
		.prepare(
			'INSERT INTO "mcp_audit" (id, ts, client_id, subject, tool, mode, status, args_hash, args_summary, reason, requested_by, approved_by, batch_id, request_ip, worker_version) ' +
			"VALUES (?, ?, ?, ?, ?, ?, 'started', ?, ?, ?, ?, ?, ?, ?, ?)"
		)
		.bind(
			id,
			new Date().toISOString(),
			entry.clientId,
			entry.subject ?? null,
			entry.tool,
			entry.mode,
			await sha256Hex(canonicalJson(hashed, MAX_ARG_DEPTH)),
			bounded(
				redact(summariseArgs(entry.args ?? {}, entry.declaredArgs ?? {})),
				entry.mode === "read" ? MAX_READ_SUMMARY_CHARS : MAX_SUMMARY_CHARS
			),
			entry.reason === undefined ? null : redactText(entry.reason),
			entry.requestedBy === undefined ? null : redactText(entry.requestedBy),
			entry.approvedBy === undefined ? null : redactText(entry.approvedBy),
			entry.batchId ?? null,
			entry.requestIp ?? null,
			entry.workerVersion
		)
		.run();
	return id;
}

/** Finishes a `started` row. A finished row is never changed again. */
export async function finishMcpAudit(db: D1Database, id: string, outcome: McpAuditFinish): Promise<void> {
	await db
		.prepare(
			'UPDATE "mcp_audit" SET status = ?, http_status = ?, plan_hash = ?, result_summary = ?, deleted_records = COALESCE(?, deleted_records), duration_ms = ? ' +
			"WHERE id = ? AND status = 'started'"
		)
		.bind(
			outcome.status,
			outcome.httpStatus ?? null,
			outcome.planHash ?? null,
			outcome.resultSummary === undefined ? null : bounded(redact(outcome.resultSummary), MAX_SUMMARY_CHARS),
			outcome.deletedRecords === undefined ? null : JSON.stringify(outcome.deletedRecords),
			outcome.durationMs,
			id
		)
		.run();
}

/**
 * Saves the copy of what a change is about to replace or delete, on the call's `started` row, and confirms it was
 * written. Called before the change: it throws when the copy is not stored, and the caller must then change nothing.
 * The copy is kept as given in `deleted_records`; `summary` (ids only) is what `audit_recent` shows.
 */
export async function saveMcpAuditCopy(db: D1Database, id: string, copy: unknown, summary: unknown): Promise<void> {
	const result = await db
		.prepare('UPDATE "mcp_audit" SET deleted_records = ?, result_summary = ? WHERE id = ? AND status = \'started\'')
		.bind(JSON.stringify(copy), bounded(redact(summary), MAX_SUMMARY_CHARS), id)
		.run();
	if (result.meta?.changes !== 1) {
		throw new Error("mcp audit: the copy was not saved");
	}
}

/** An earlier apply of this tool by this client under `batchId` that was not refused, if any. */
export async function findMcpApply(
	db: D1Database,
	tool: string,
	clientId: string,
	batchId: string,
	exceptId: string
): Promise<{ id: string; status: string; plan_hash: string | null; result_summary: string | null } | null> {
	return db
		.prepare(
			'SELECT id, status, plan_hash, result_summary FROM "mcp_audit" WHERE mode = \'apply\' AND status <> \'refused\' ' +
			"AND tool = ? AND client_id = ? AND batch_id = ? AND id <> ? ORDER BY ts LIMIT 1"
		)
		.bind(tool, clientId, batchId, exceptId)
		.first();
}

/**
 * Applies since `since` that reached, or may still reach, a write (refused ones did not), for one tool or one client,
 * not counting row `exceptId`.
 */
export async function countMcpApplies(
	db: D1Database,
	by: "tool" | "client_id",
	value: string,
	since: Date,
	exceptId: string
): Promise<number> {
	const row = await db
		.prepare(
			`SELECT COUNT(*) AS n FROM "mcp_audit" WHERE mode = 'apply' AND status <> 'refused' AND ${by} = ? AND ts > ? AND id <> ?`
		)
		.bind(value, since.toISOString(), exceptId)
		.first<{ n: number }>();
	if (!row) {
		throw new Error("mcp audit: the applies could not be counted");
	}
	return row.n;
}

/** Deletes expired read and dry-run rows, and records that it did (an `apply` row, so it is kept). */
export async function purgeMcpAudit(db: D1Database, workerVersion: string, now: Date = new Date()): Promise<number> {
	const before = new Date(now.getTime() - MCP_AUDIT_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
	const result = await db
		.prepare('DELETE FROM "mcp_audit" WHERE ts < ? AND mode <> \'apply\' AND (status <> \'refused\' OR http_status = 429)')
		.bind(before)
		.run();
	const deleted = result.meta?.changes ?? 0;
	if (deleted > 0) {
		const id = await startMcpAudit(db, { clientId: "scheduled", tool: "audit_purge", mode: "apply", args: {}, workerVersion });
		await finishMcpAudit(db, id, { status: "ok", durationMs: 0, resultSummary: { deleted, before } });
	}
	return deleted;
}

/** Columns `audit_recent` shows. Not the caller's IP address or Auth0 subject, nor the copies of deleted records. */
const RECENT_COLUMNS =
	"id, ts, client_id, tool, mode, status, http_status, args_summary, reason, requested_by, approved_by, " +
	"plan_hash, batch_id, result_summary, duration_ms, worker_version";

export async function recentMcpAudit(db: D1Database, limit: number): Promise<Record<string, unknown>[]> {
	const { results } = await db
		.prepare(`SELECT ${RECENT_COLUMNS} FROM "mcp_audit" ORDER BY ts DESC, rowid DESC LIMIT ?`)
		.bind(limit)
		.all<Record<string, unknown>>();
	return results;
}
