/**
 * Read-only D1 adapter for the live ranking proof (cultpodcasts/Api#394, cutover T1).
 *
 * The live mode runs the real `docsSearch` over production D1, so the adapter is the only thing
 * standing between the harness and a write. It refuses, at `prepare()` time and again at the
 * transport, any statement that is not a single SELECT / EXPLAIN (a SELECT-led `WITH` is allowed
 * because `docsSearch` builds one for subject filters, but only when no write keyword appears
 * outside a string literal). Harness tooling only: never imported by the deployed Workers.
 */

export class ReadOnlyViolationError extends Error {
	constructor(
		readonly reason: string,
		readonly sql: string
	) {
		super(`read-only D1 adapter refused a statement: ${reason}: ${sql.slice(0, 120)}`);
		this.name = "ReadOnlyViolationError";
	}
}

/** Keywords that change data, schema or database state; refused anywhere outside a literal. */
// `RELEASE` and `END` are deliberately absent: `release` is a column and CASE ... END is a read.
const WRITE_KEYWORDS = [
	"INSERT",
	"UPDATE",
	"DELETE",
	"UPSERT",
	"DROP",
	"CREATE",
	"ALTER",
	"ATTACH",
	"DETACH",
	"PRAGMA",
	"VACUUM",
	"REINDEX",
	"ANALYZE",
	"SAVEPOINT",
	"ROLLBACK",
	"BEGIN",
	"COMMIT",
	"TRUNCATE"
];

/**
 * The statement with comments removed and every string literal / quoted identifier blanked, so
 * keyword and `;` checks cannot be fooled by `'; DROP TABLE x --'` or a comment holding a semicolon.
 * An unterminated literal or comment is refused (fail closed).
 */
function stripLiteralsAndComments(sql: string): string {
	let out = "";
	let i = 0;
	while (i < sql.length) {
		const c = sql[i];
		const next = sql[i + 1];
		if (c === "-" && next === "-") {
			const end = sql.indexOf("\n", i);
			i = end === -1 ? sql.length : end;
			out += " ";
		} else if (c === "/" && next === "*") {
			const end = sql.indexOf("*/", i + 2);
			if (end === -1) throw new ReadOnlyViolationError("unterminated comment", sql);
			i = end + 2;
			out += " ";
		} else if (c === "'" || c === '"' || c === "`" || c === "[") {
			const close = c === "[" ? "]" : c;
			let j = i + 1;
			for (;;) {
				const end = sql.indexOf(close, j);
				if (end === -1) throw new ReadOnlyViolationError("unterminated literal", sql);
				if (close !== "]" && sql[end + 1] === close) {
					j = end + 2; // doubled quote is an escape
					continue;
				}
				i = end + 1;
				break;
			}
			out += " ? ";
		} else {
			out += c;
			i++;
		}
	}
	return out;
}

/** Throws {@link ReadOnlyViolationError} unless `sql` is one SELECT / EXPLAIN (or SELECT-led WITH). */
export function assertReadOnlySql(sql: string): void {
	if (typeof sql !== "string" || sql.trim() === "") throw new ReadOnlyViolationError("empty statement", String(sql));
	const bare = stripLiteralsAndComments(sql).trim().replace(/;+\s*$/, "").trim();
	if (bare === "") throw new ReadOnlyViolationError("empty statement", sql);
	if (bare.includes(";")) throw new ReadOnlyViolationError("multiple statements", sql);
	const body = bare.replace(/^EXPLAIN(\s+QUERY\s+PLAN)?\s+/i, "");
	const first = /^[A-Za-z]+/.exec(body)?.[0].toUpperCase();
	if (first !== "SELECT" && first !== "WITH" && !(first === "EXPLAIN" && body === bare)) {
		throw new ReadOnlyViolationError(`only SELECT or EXPLAIN may run (got ${first ?? "unknown"})`, sql);
	}
	if (first === "EXPLAIN") return; // bare EXPLAIN of nothing is harmless but meaningless; nothing follows
	const words = new Set(body.toUpperCase().match(/[A-Z_]+/g) ?? []);
	const hit = WRITE_KEYWORDS.find((k) => words.has(k));
	if (hit) throw new ReadOnlyViolationError(`write keyword ${hit}`, sql);
	// REPLACE is a scalar function (`replace(x, a, b)`) and a write verb (`REPLACE INTO`): only the call form is a read.
	if (/\bREPLACE\b(?!\s*\()/i.test(body)) throw new ReadOnlyViolationError("write keyword REPLACE", sql);
	if (first === "WITH") assertCteLeadsToSelect(body, sql);
}

/** Allow-list: after the CTE list (depth 0), the verb must be SELECT, never a write. */
function assertCteLeadsToSelect(body: string, sql: string): void {
	let depth = 0;
	let sawCte = false;
	for (let i = 0; i < body.length; i++) {
		const c = body[i];
		if (c === "(") depth++;
		else if (c === ")") {
			depth--;
			if (depth === 0) {
				sawCte = true;
				const rest = body.slice(i + 1).trimStart();
				if (rest.startsWith(",")) continue;
				if (!/^SELECT\b/i.test(rest)) throw new ReadOnlyViolationError("a WITH must lead to SELECT", sql);
				return;
			}
			if (depth < 0) break;
		}
	}
	throw new ReadOnlyViolationError(sawCte ? "malformed WITH" : "WITH without a CTE", sql);
}

export type TransportResult = { results: Record<string, unknown>[]; meta?: Record<string, unknown> };

/** Runs one already-checked statement against the real database (or a fake in tests). */
export type D1Transport = (sql: string, params: unknown[]) => Promise<TransportResult>;

/**
 * A `D1Database`-shaped object for `docsSearch` that can only read. Every route a statement can
 * take (`prepare`, `withSession().prepare`, `batch`) is checked; `exec`, `dump` and `run` are not
 * offered. The transport is wrapped so it re-checks too, whatever calls it.
 */
export function readOnlyD1(transport: D1Transport): D1Database {
	const guarded: D1Transport = async (sql, params) => {
		assertReadOnlySql(sql);
		return transport(sql, params);
	};
	const statement = (sql: string) => {
		assertReadOnlySql(sql); // refuse at prepare, before any bind or network call
		let params: unknown[] = [];
		const stmt = {
			bind(...values: unknown[]) {
				params = values;
				return stmt;
			},
			async first<T>() {
				const { results } = await guarded(sql, params);
				return (results[0] ?? null) as T | null;
			},
			async all<T>() {
				const r = await guarded(sql, params);
				return { results: r.results as T[], success: true, meta: { ...(r.meta ?? {}) } };
			},
			async run() {
				throw new ReadOnlyViolationError("run() is not available", sql);
			},
			async raw() {
				throw new ReadOnlyViolationError("raw() is not available", sql);
			}
		};
		return stmt;
	};
	// Statements are reads, so a batch is just each one in order (no transaction is needed).
	const batch = async (statements: { all(): Promise<unknown> }[]) => {
		const results: unknown[] = [];
		for (const s of statements) results.push(await s.all());
		return results;
	};
	const unavailable = (name: string) => async () => {
		throw new ReadOnlyViolationError(`${name}() is not available`, name);
	};
	return {
		prepare: statement,
		batch,
		exec: unavailable("exec"),
		dump: unavailable("dump"),
		withSession() {
			return { prepare: statement, batch, getBookmark: () => null };
		}
	} as unknown as D1Database;
}
