import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

/** An in-memory `apiDB` with the proposals migration applied. */
export function proposalsDatabase(): DatabaseSync {
	const database = new DatabaseSync(":memory:");
	database.exec(readFileSync(fileURLToPath(new URL("../../migrations/0004_proposals.sql", import.meta.url)), "utf8"));
	return database;
}

/** Enough of D1 over node:sqlite for the proposal queries. */
export function d1(database: DatabaseSync): D1Database {
	const statement = (sql: string, values: unknown[] = []) => ({
		bind: (...next: unknown[]) => statement(sql, next),
		first: async () => database.prepare(sql).get(...(values as never[])) ?? null,
		all: async () => ({ results: database.prepare(sql).all(...(values as never[])) }),
		run: async () => ({ meta: { changes: Number(database.prepare(sql).run(...(values as never[])).changes) } })
	});
	return {
		prepare: (sql: string) => statement(sql),
		batch: async (statements: { run: () => Promise<unknown> }[]) => Promise.all(statements.map((s) => s.run()))
	} as unknown as D1Database;
}
