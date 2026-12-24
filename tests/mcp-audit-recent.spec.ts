import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import { finishMcpAudit, startMcpAudit } from "../src/mcpAudit";
import { mcpAuditRecent } from "../src/mcpAuditRecent";
import { isMcpAudiencePath } from "../src/mcpReadAccess";
import { buildReadToolRequest } from "../src/mcpReadTools";
import { Auth0JwtPayload } from "../src/Auth0JwtPayload";
import { appWithAuthPayload, testEnv } from "./honoTestApp";

/** The `audit_recent` MCP read tool (cultpodcasts/Api#412). */

const migrations = join(__dirname, "..", "migrations-mcp-audit");

function auditDb() {
	const sqlite = new DatabaseSync(":memory:");
	for (const file of readdirSync(migrations).sort()) {
		sqlite.exec(readFileSync(join(migrations, file), "utf8"));
	}
	return {
		prepare(sql: string) {
			let values: (string | number | null)[] = [];
			const statement = {
				bind(...bound: (string | number | null)[]) {
					values = bound;
					return statement;
				},
				async run() {
					sqlite.prepare(sql).run(...values);
					return { success: true };
				},
				async all() {
					return { results: sqlite.prepare(sql).all(...values) };
				}
			};
			return statement;
		}
	} as unknown as D1Database;
}

const m2m = { azp: "c", sub: "c@clients", gty: "client_credentials", permissions: ["read:mcp"], scope: "read:mcp" };
const person = { azp: "c", sub: "auth0|1", mcpAudienceToken: true, mcpPermissions: ["use:mcp", "admin"], permissions: [], scope: "" };

function get(db: D1Database | undefined, payload: object | null = m2m, query = "") {
	const app = appWithAuthPayload("/mcp-audit/recent", "get", mcpAuditRecent, payload as Auth0JwtPayload | null);
	return app.request(`/mcp-audit/recent${query}`, {}, testEnv({ mcpAuditDB: db }));
}

async function seed(db: D1Database) {
	for (const tool of ["first", "second", "third"]) {
		const id = await startMcpAudit(db, {
			clientId: "c", subject: "secret-subject", requestIp: "203.0.113.1", workerVersion: "0", tool, mode: "apply", args: {}
		});
		await finishMcpAudit(db, id, { status: "ok", durationMs: 1, deletedRecords: [{ title: "deleted-copy" }] });
	}
}

describe("audit_recent", () => {
	it.each([["the M2M client", m2m], ["a person's MCP sign-in", person]])("shows %s the newest calls first", async (_who, payload) => {
		const db = auditDb();
		await seed(db);

		const response = await get(db, payload, "?limit=2");

		expect(response.status).toBe(200);
		expect(response.headers.get("cache-control")).toBe("no-store");
		const body = await response.json() as { calls: { tool: string }[]; count: number };
		expect(body.calls.map((c) => c.tool)).toEqual(["third", "second"]);
		expect(body.count).toBe(2);
		expect(JSON.stringify(body)).not.toMatch(/secret-subject|203\.0\.113\.1|deleted-copy/);
	});

	it.each([
		["no token", null, 401],
		["an admin's ordinary API token", { sub: "auth0|1", azp: "c", permissions: ["admin", "read:mcp"], scope: "admin" }, 403],
		["a client without read:mcp", { ...m2m, permissions: ["curate"], scope: "curate" }, 403]
	])("is closed to %s", async (_who, payload, status) => {
		expect((await get(auditDb(), payload)).status).toBe(status);
	});

	it.each(["?limit=0", "?limit=51", "?limit=x"])("refuses %s", async (query) => {
		expect((await get(auditDb(), m2m, query)).status).toBe(400);
	});

	it("is 503 while the audit database is not bound or cannot be read", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		expect((await get(undefined)).status).toBe(503);
		expect((await get({ prepare: () => { throw new Error("D1_ERROR"); } } as unknown as D1Database)).status).toBe(503);
		vi.restoreAllMocks();
	});

	it("maps the tool to its route, with the limit checked", () => {
		expect(buildReadToolRequest("audit_recent", {})).toEqual({ ok: true, path: "/mcp-audit/recent" });
		expect(buildReadToolRequest("audit_recent", { limit: 5 })).toEqual({ ok: true, path: "/mcp-audit/recent?limit=5" });
		for (const args of [{ limit: 51 }, { limit: "5" }, { tool: "x" }]) {
			expect(buildReadToolRequest("audit_recent", args).ok).toBe(false);
		}
	});

	it("accepts a person's MCP-audience token on that path only", () => {
		expect(isMcpAudiencePath("/mcp-audit/recent?limit=5")).toBe(true);
		expect(isMcpAudiencePath("/mcp-audit/other")).toBe(false);
	});
});
