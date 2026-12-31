import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import { finishMcpAudit, purgeMcpAudit, redact, startMcpAudit } from "../src/mcpAudit";
import { auditReadTools } from "../src/mcpAuditedReadTool";
import { idList, McpDryRunTool, runMcpDryRun } from "../src/mcpDryRun";
import { MCP_READ_TOOLS } from "../src/mcpReadTools";
import { handleMcpPayload } from "../src/mcpServer";
import { Auth0JwtPayload } from "../src/Auth0JwtPayload";

/** MCP audit log and dry-run framework (cultpodcasts/Api#412 groundwork). */

const root = join(__dirname, "..");
const migrations = join(root, "migrations-mcp-audit");

/** A D1 look-alike over real SQLite, built from the audit migrations. */
function auditDb() {
	const sqlite = new DatabaseSync(":memory:");
	for (const file of readdirSync(migrations).sort()) {
		sqlite.exec(readFileSync(join(migrations, file), "utf8"));
	}
	const db = {
		prepare(sql: string) {
			let values: (string | number | null)[] = [];
			const statement = {
				bind(...bound: (string | number | null)[]) {
					values = bound;
					return statement;
				},
				async run() {
					const { changes } = sqlite.prepare(sql).run(...values);
					return { success: true, meta: { changes: Number(changes) } };
				}
			};
			return statement;
		}
	} as unknown as D1Database;
	const rows = () => sqlite.prepare('SELECT * FROM "mcp_audit" ORDER BY rowid').all() as Record<string, any>[];
	const age = (id: string, ts: string) => sqlite.prepare('UPDATE "mcp_audit" SET ts = ? WHERE id = ?').run(ts, id);
	return { db, rows, age };
}

const brokenDb = { prepare: () => { throw new Error("D1_ERROR"); } } as unknown as D1Database;
const caller = { clientId: "client-1", subject: "client-1@clients", requestIp: "203.0.113.1", workerVersion: "0.0.0" };
const m2m = { azp: "client-1", sub: "client-1@clients", gty: "client_credentials", permissions: ["read:mcp"], scope: "read:mcp" } as unknown as Auth0JwtPayload;

function call(db: D1Database | undefined, name: string, args: unknown, response: Response) {
	const dispatch = vi.fn(async () => response);
	return handleMcpPayload(
		{ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
		{ serverInfo: { name: "t", version: "0" }, dispatch, audit: auditReadTools(db, caller) }
	).then((reply) => ({ result: (reply!.body as any).result, dispatch }));
}

describe("read tool calls", () => {
	it("records who called what and how it ended, without free text", async () => {
		const audit = auditDb();

		await call(audit.db, "search_docs", { match: "a private phrase", limit: 5 }, new Response("{}"));

		expect(audit.rows()).toEqual([expect.objectContaining({
			client_id: "client-1", subject: "client-1@clients", tool: "search_docs", mode: "read", status: "ok",
			http_status: 200, request_ip: "203.0.113.1", worker_version: "0.0.0"
		})]);
		const row = audit.rows()[0];
		expect(row.args_summary).toBe('{"match":"<string:16>","limit":5}');
		expect(row.args_hash).toMatch(/^[0-9a-f]{64}$/);
		expect(row.ts).toMatch(/Z$/);
	});

	it.each([[404, "error"], [429, "refused"], [500, "error"]])("records HTTP %i as %s", async (status, expected) => {
		const audit = auditDb();

		await call(audit.db, "get_counts", {}, new Response("no", { status }));

		expect(audit.rows()[0]).toMatchObject({ status: expected, http_status: status });
	});

	it.each([["unbound", undefined], ["failing", brokenDb]])("is still served when the audit log is %s", async (_name, db) => {
		vi.spyOn(console, "error").mockImplementation(() => {});

		const { result, dispatch } = await call(db, "get_counts", {}, new Response('{"total":1}'));

		expect(result.isError).toBe(false);
		expect(dispatch).toHaveBeenCalledOnce();
		vi.restoreAllMocks();
	});
});

const tool: McpDryRunTool = {
	name: "test_tool",
	...idList("reportIds", 2),
	preview: async () => new Response(JSON.stringify({ move: 2, internal: "x" })),
	serialise: (body) => ({ move: (body as { move: number }).move })
};
const args = { reportIds: ["a", "b"], reason: "tidy up", requestedBy: "ticket 412" };

async function dryRun(db: D1Database | undefined, input: unknown, payload: Auth0JwtPayload = m2m, overrides: Partial<McpDryRunTool> = {}) {
	const preview = vi.fn(overrides.preview ?? tool.preview);
	const result = await runMcpDryRun({ ...tool, ...overrides, preview }, input, { db, payload, caller });
	return { result, preview, text: result.content[0].text };
}

describe("dry-run framework", () => {
	it("returns the plan Azure previews, allow-listed, with a stable hash, and records it", async () => {
		const audit = auditDb();

		const first = JSON.parse((await dryRun(audit.db, args)).text);
		const again = JSON.parse((await dryRun(audit.db, args)).text);

		expect(first).toMatchObject({ mode: "dry-run", status: "planned", plan: { move: 2 }, counts: { items: 2 } });
		expect(first.planHash).toBe(again.planHash);
		expect(audit.rows()[0]).toMatchObject({
			id: first.auditId, mode: "dry-run", status: "ok", plan_hash: first.planHash, reason: "tidy up", requested_by: "ticket 412"
		});
		expect(audit.rows()[0].args_summary).toContain('"reportIds":["a","b"]');
	});

	it("covers the whole plan in its hash, however deeply it is nested", async () => {
		const hash = async (leaf: string) => {
			let plan: unknown = leaf;
			for (let i = 0; i < 40; i++) plan = { next: plan };
			return JSON.parse((await dryRun(auditDb().db, args, m2m, { serialise: () => plan })).text).planHash;
		};

		expect(await hash("a")).not.toBe(await hash("b"));
	});

	it("de-duplicates the items before the cap", async () => {
		const { preview, result } = await dryRun(auditDb().db, { ...args, reportIds: ["a", "a", " b "] });

		expect(result.isError).toBe(false);
		expect(preview).toHaveBeenCalledWith({ items: ["a", "b"] });
	});

	it.each([
		["apply", { ...args, apply: true }, "apply is not enabled"],
		["a non-boolean apply", { ...args, apply: "false" }, "apply is not enabled"],
		["too many items", { ...args, reportIds: ["a", "b", "c"] }, "at most 2"],
		["no items", { ...args, reportIds: [] }, "non-empty"],
		["no reason", { ...args, reason: " " }, "reason"],
		["no requestedBy", { ...args, requestedBy: undefined }, "requestedBy"],
		["an unknown argument", { ...args, force: true }, "Unknown argument"]
	])("refuses %s without calling Azure, and records the refusal", async (_name, input, message) => {
		const audit = auditDb();

		const { result, preview, text } = await dryRun(audit.db, input);

		expect(result.isError).toBe(true);
		expect(text).toContain(message);
		expect(preview).not.toHaveBeenCalled();
		expect(audit.rows()[0].status).toBe("refused");
	});

	it("records a refused apply as an apply, so it is kept", async () => {
		const audit = auditDb();

		await dryRun(audit.db, { ...args, apply: true });

		expect(audit.rows()[0]).toMatchObject({ mode: "apply", status: "refused" });
	});

	it.each([
		["a person", { sub: "auth0|1", permissions: ["use:mcp", "admin", "read:mcp"], mcpAudienceToken: true }],
		["a client without read:mcp", { sub: "c@clients", permissions: ["curate"], scope: "curate" }]
	])("is closed to %s", async (_name, payload) => {
		const { result, preview } = await dryRun(auditDb().db, args, payload as unknown as Auth0JwtPayload);

		expect(result.isError).toBe(true);
		expect(preview).not.toHaveBeenCalled();
	});

	it.each([["unbound", undefined], ["failing", brokenDb]])("runs nothing when the audit log is %s", async (_name, db) => {
		vi.spyOn(console, "error").mockImplementation(() => {});

		const { result, preview } = await dryRun(db, args);

		expect(result.isError).toBe(true);
		expect(preview).not.toHaveBeenCalled();
		vi.restoreAllMocks();
	});

	it("never returns a failed preview's body", async () => {
		const audit = auditDb();

		const { text } = await dryRun(audit.db, args, m2m, {
			preview: async () => new Response("AccountKey=abc stack trace", { status: 500 })
		});

		expect(text).toBe("HTTP 500: the preview failed");
		expect(audit.rows()[0]).toMatchObject({ status: "error", http_status: 500 });
	});

	it.each([401, 403, 429])("records a preview answering %i as refused", async (status) => {
		const audit = auditDb();

		const { text } = await dryRun(audit.db, args, m2m, { preview: async () => new Response("no", { status }) });

		expect(text).toBe(`HTTP ${status}: the preview was refused`);
		expect(audit.rows()[0]).toMatchObject({ status: "refused", http_status: status });
	});

	it.each([[401, 0], [403, 0], [429, 1]])("purges a preview's %i refusal after 400 days: %i rows", async (status, deleted) => {
		const audit = auditDb();
		await dryRun(audit.db, args, m2m, { preview: async () => new Response("no", { status }) });
		audit.age(audit.rows()[0].id as string, "2025-01-01T00:00:00.000Z");

		expect(await purgeMcpAudit(audit.db, "0.0.0", new Date("2026-12-24T00:00:00Z"))).toBe(deleted);
	});

	it("is not a read tool: the read list holds no write tool", () => {
		expect(MCP_READ_TOOLS.map((t) => t.name).sort()).toEqual([
			"audit_recent", "get_catalogue_item", "get_counts", "get_elimination_terms", "get_film", "get_known_terms",
			"get_newsshow", "get_podcast_episode", "get_tv_show", "list_subjects", "lookup_episode_by_service_id", "search_docs"
		]);
	});
});

describe("audit rows", () => {
	const start = (db: D1Database, mode: "read" | "apply") => startMcpAudit(db, { ...caller, tool: "t", mode, args: {} });

	it("keeps apply and refused rows, and deletes other rows after 400 days, recording the purge", async () => {
		const audit = auditDb();
		const ids = { read: await start(audit.db, "read"), apply: await start(audit.db, "apply"), refused: await start(audit.db, "read"), recent: await start(audit.db, "read") };
		await finishMcpAudit(audit.db, ids.refused, { status: "refused", durationMs: 1 });
		for (const id of [ids.read, ids.apply, ids.refused]) audit.age(id, "2025-01-01T00:00:00.000Z");
		audit.age(ids.recent, "2026-01-01T00:00:00.000Z");

		expect(await purgeMcpAudit(audit.db, "0.0.0", new Date("2026-12-24T00:00:00Z"))).toBe(1);

		const rows = audit.rows();
		expect(rows.map((r) => r.id)).toEqual(expect.arrayContaining([ids.apply, ids.refused, ids.recent]));
		expect(rows.map((r) => r.id)).not.toContain(ids.read);
		expect(rows.at(-1)).toMatchObject({ tool: "audit_purge", mode: "apply", status: "ok" });
	});

	it("does not rewrite a finished row, and keeps deleted records exactly", async () => {
		const audit = auditDb();
		const id = await start(audit.db, "apply");
		const deleted = [{ id: "e1", fileKey: "k", token: "t" }];

		await finishMcpAudit(audit.db, id, { status: "ok", durationMs: 1, deletedRecords: deleted });
		await finishMcpAudit(audit.db, id, { status: "error", durationMs: 2 });

		expect(audit.rows()[0].status).toBe("ok");
		expect(JSON.parse(audit.rows()[0].deleted_records)).toEqual(deleted);
	});

	it("redacts secrets from summaries and reasons", () => {
		expect(redact({ client_secret: "s", note: "Bearer abc.def", jwt: "eyJa.eyJb.sig", url: "https://x?sig=abc&y=1" })).toEqual({
			client_secret: "[redacted]", note: "[redacted]", jwt: "[redacted]", url: "https://x?[redacted]&y=1"
		});
	});

	it("keeps its migrations out of the apiDB migrations folder", () => {
		expect(readdirSync(join(root, "migrations")).filter((f) => f.includes("audit"))).toEqual([]);
	});
});

describe("tool call records", () => {
	const nested = (levels: number): unknown => JSON.parse(`${"[".repeat(levels)}${"]".repeat(levels)}`);

	it.each([
		["lookup_episode_by_service_id", { service: "spotify", id: "abc" }],
		["get_catalogue_item", { kind: "film", id: "abc" }],
		["get_podcast_episode", { podcast: "p", episodeId: "abc" }],
		["get_counts", {}]
	])("handles %s with an argument it does not declare", async (name, valid) => {
		const audit = auditDb();

		const { result, dispatch } = await call(audit.db, name, { ...valid, extra: nested(20000) }, new Response("{}"));

		expect(result.isError).toBe(true);
		expect(dispatch).not.toHaveBeenCalled();
		expect(audit.rows()).toEqual([expect.objectContaining({ tool: name, status: "error" })]);
	});

	it("summarises a value of another type by its type and size", async () => {
		const audit = auditDb();

		await call(audit.db, "search_docs", { match: nested(20000) }, new Response("{}"));

		expect(audit.rows()).toHaveLength(1);
		expect(audit.rows()[0].args_summary).toBe('{"match":"<array:1>"}');
	});

	it.each([
		["a list for a string", "search_docs", { filters: { id: ["abc"] } }, { filters: { id: "<array:1>" } }],
		["an object for a string", "get_catalogue_item", { id: { a: "abc" } }, { id: "<object>" }],
		["a number for a string", "search_docs", { match: 12345 }, { match: "<number>" }],
		["a value outside an enum", "search_docs", { order: "abc", filters: { kind: "abc" } }, { order: "<string:3>", filters: { kind: "<string:3>" } }],
		["a list for an integer", "search_docs", { limit: ["abc"] }, { limit: "<array:1>" }],
		["an integer outside its range", "audit_recent", { limit: 12345 }, { limit: "<number>" }],
		["a list for an object", "search_docs", { filters: ["abc"] }, { filters: "<array:1>" }],
		["matching values", "search_docs", { order: "release_asc", limit: 5, filters: { kind: "Film", id: "abc" } }, { order: "release_asc", limit: 5, filters: { kind: "Film", id: "abc" } }]
	])("summarises each argument by its declared type: %s", async (_name, tool, input, stored) => {
		const audit = auditDb();

		await call(audit.db, tool, input, new Response("{}"));

		expect(JSON.parse(audit.rows()[0].args_summary)).toEqual(stored);
	});

	it.each(["reportIds", "episodeIds"])("stores every id of %s at a write tool's cap", async (itemsKey) => {
		const audit = auditDb();
		const items = Array.from({ length: 500 }, () => crypto.randomUUID());

		await dryRun(audit.db, { reason: "tidy up", requestedBy: "ticket", [itemsKey]: items }, m2m, idList(itemsKey, 500));

		expect(JSON.parse(audit.rows()[0].args_summary)[itemsKey]).toEqual(items);
	});

	it("shortens a long list by structure and records its size", async () => {
		const audit = auditDb();
		const reportIds = Array.from({ length: 600 }, () => crypto.randomUUID());

		await dryRun(audit.db, { reason: "tidy up", requestedBy: "ticket", reportIds });

		expect(JSON.parse(audit.rows()[0].args_summary).reportIds).toEqual({ truncated: true, count: 600, items: reportIds.slice(0, 500) });
	});

	it("keeps a long read summary and result summary parsable", async () => {
		const audit = auditDb();
		const ids = Array.from({ length: 450 }, () => crypto.randomUUID());

		await call(audit.db, "search_docs", Object.fromEntries(ids.map((id) => [id, 1])), new Response("{}"));
		await finishMcpAudit(audit.db, await startMcpAudit(audit.db, { ...caller, tool: "t", mode: "apply", args: {} }), {
			status: "ok", durationMs: 1, resultSummary: { ids: Array.from({ length: 5000 }, () => ids[0]) }
		});

		const [read, apply] = audit.rows();
		expect(read.args_summary.length).toBeLessThanOrEqual(4000);
		expect(JSON.parse(read.args_summary)).toMatchObject({ truncated: true, keys: 450 });
		expect(apply.result_summary.length).toBeLessThanOrEqual(40_000);
		expect(JSON.parse(apply.result_summary).ids).toMatchObject({ truncated: true, count: 5000 });
	});

	it("stores only declared argument names", async () => {
		const audit = auditDb();

		await call(audit.db, "search_docs", {
			"some chosen words": "value",
			filters: { "other words": [1, 2], lang: "en" },
			limit: { "more words": 1 },
			constructor: 1
		}, new Response("{}"));

		expect(JSON.parse(audit.rows()[0].args_summary)).toEqual({
			"<unknown:1>": "<omitted>",
			filters: { "<unknown:1>": "<omitted>", lang: "en" },
			limit: "<object>",
			"<unknown:2>": "<omitted>"
		});
	});

	it("redacts secret-shaped values in the argument summary", async () => {
		const audit = auditDb();

		await call(audit.db, "search_docs", { filters: { id: "eyJa.eyJb.sig" } }, new Response("{}"));

		expect(audit.rows()[0].args_summary).toBe('{"filters":{"id":"[redacted]"}}');
	});

	it("does not copy an undeclared argument name into a dry run's record", async () => {
		const audit = auditDb();

		await dryRun(audit.db, { ...args, "some chosen words": true });

		expect(`${audit.rows()[0].args_summary}${audit.rows()[0].result_summary}`).not.toContain("chosen");
	});

	it("expires rate-limited rows after 400 days and keeps other refusals", async () => {
		const audit = auditDb();
		for (const status of [429, 403]) {
			await call(audit.db, "get_counts", {}, new Response("no", { status }));
		}
		for (const row of audit.rows()) audit.age(row.id, "2025-01-01T00:00:00.000Z");

		expect(await purgeMcpAudit(audit.db, "0.0.0", new Date("2026-12-24T00:00:00Z"))).toBe(1);

		expect(audit.rows().filter((r) => r.tool === "get_counts").map((r) => r.http_status)).toEqual([403]);
	});
});
