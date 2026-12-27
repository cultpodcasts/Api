import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));
vi.mock("@cfworker/jwt", () => ({ parseJwt: vi.fn() }));

import { parseJwt } from "@cfworker/jwt";
import worker from "../src/index";
import { testEnv } from "./support/honoRoute";

/** cultpodcasts/Api#526: the first real change on /mcp, clearing news reports from a show (decisions of Api#412). */

const REPORT = "5b1f2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const CLEARED = "7a1f2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const ORG = "6c2e3d4f-5a6b-4c7d-9e8f-0a1b2c3d4e5f";
const SHOW = "8d2e3d4f-5a6b-4c7d-9e8f-0a1b2c3d4e5f";
const PROOF = "synthetic-proof-value";
const m2m = (...permissions: string[]) =>
	({ gty: "client_credentials", sub: "abc@clients", azp: "abc", scope: permissions.join(" "), permissions });

const preview = {
	wouldBeAccepted: true,
	reports: [{ reportId: REPORT, newsOrganisationId: ORG, newsShowId: SHOW, newsShowName: "Synthetic Show" }],
	alreadyClearedReportIds: [CLEARED],
	notFoundReportIds: [],
	conflictReportIds: []
};
const args = { reportIds: [REPORT, CLEARED], reason: "tidy up", requestedBy: "ticket 526" };

/** The audit database over real SQLite, built from its migrations. */
function auditDb(failOn?: string) {
	const sqlite = new DatabaseSync(":memory:");
	const dir = join(__dirname, "..", "migrations-mcp-audit");
	for (const file of readdirSync(dir).sort()) sqlite.exec(readFileSync(join(dir, file), "utf8"));
	const db = {
		prepare(sql: string) {
			if (failOn && sql.includes(failOn)) throw new Error("D1_ERROR");
			let values: (string | number | null)[] = [];
			const statement = {
				bind(...bound: (string | number | null)[]) {
					values = bound;
					return statement;
				},
				async run() {
					return { meta: { changes: Number(sqlite.prepare(sql).run(...values).changes) } };
				},
				async first() {
					return sqlite.prepare(sql).get(...values) ?? null;
				}
			};
			return statement;
		}
	} as unknown as D1Database;
	const rows = () => sqlite.prepare('SELECT * FROM "mcp_audit" ORDER BY rowid').all() as Record<string, any>[];
	return { db, rows };
}

type Azure = { write?: () => Response; preview?: unknown; onWrite?: () => void };

function stubAzure({ write, preview: planned = preview, onWrite }: Azure = {}) {
	const fetchMock = vi.fn(async (url: unknown, _init?: RequestInit) => {
		if (new URL(String(url)).pathname.endsWith("/preview")) return new Response(JSON.stringify(planned));
		onWrite?.();
		return write?.() ?? new Response(JSON.stringify({ movedReportIds: [REPORT], alreadyMovedReportIds: [], internal: "x" }), { status: 202 });
	});
	vi.stubGlobal("fetch", fetchMock);
	return fetchMock;
}

const writes = (fetchMock: ReturnType<typeof stubAzure>) =>
	fetchMock.mock.calls.filter(([url]) => !new URL(String(url)).pathname.endsWith("/preview"));

async function call(input: unknown, db: D1Database, env: Record<string, unknown> = { mcpWriteProof: PROOF }, tool = "newsreport_clear") {
	const request = new Request("https://api.test/mcp", {
		method: "POST",
		headers: { "content-type": "application/json", Authorization: "Bearer m2m" },
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: input } })
	});
	const reply = (await (await worker.fetch(request, testEnv({ mcpAuditDB: db, ...env }))).json()) as any;
	const text = reply.result.content[0].text as string;
	return { isError: reply.result.isError as boolean, text, body: text.startsWith("{") ? JSON.parse(text) : undefined };
}

/** A trial run, then the apply of it with its planHash. */
async function approved(db: D1Database) {
	const trial = await call(args, db);
	return { ...args, apply: true, approvedBy: "curator", batchId: "batch-1", planHash: trial.body.planHash as string };
}

beforeEach(() => {
	vi.mocked(parseJwt).mockImplementation(async () => ({ valid: true, payload: m2m("read:mcp", "write:mcp") }) as never);
	vi.spyOn(console, "log").mockImplementation(() => {});
	vi.spyOn(console, "warn").mockImplementation(() => {});
	vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("newsreport_clear apply (Api#526)", () => {
	it("saves each report's previous show before writing, sends only those reports with the proof, and answers ids", async () => {
		const audit = auditDb();
		const before = [{ reportId: REPORT, newsOrganisationId: ORG, newsShowId: SHOW }];
		let savedAtWrite: string | undefined;
		const fetchMock = stubAzure({ onWrite: () => (savedAtWrite = audit.rows().at(-1)!.deleted_records) });
		const input = await approved(audit.db);

		const result = await call(input, audit.db);

		expect(result.isError).toBe(false);
		expect(result.body).toMatchObject({ mode: "apply", status: "applied", outcome: { cleared: [REPORT] } });
		expect(result.text).not.toContain("internal");
		expect(JSON.parse(savedAtWrite!)).toEqual(before);
		const [[url, init]] = writes(fetchMock);
		expect(new URL(String(url)).pathname).toBe("/api/newsshow/reports/clear");
		expect(init?.redirect).toBe("manual");
		expect(JSON.parse(String(init?.body))).toEqual({ reportIds: [REPORT] });
		const row = audit.rows().at(-1)!;
		expect(init?.headers).toMatchObject({ Authorization: "Bearer m2m", "x-mcp-write-proof": PROOF, "x-mcp-audit-id": row.id });
		expect(row).toMatchObject({ mode: "apply", status: "ok", http_status: 202, approved_by: "curator" });
		expect(JSON.parse(row.deleted_records)).toEqual(before);
		expect(JSON.parse(row.result_summary).before).toEqual(before);
		expect(JSON.stringify(audit.rows())).not.toContain(PROOF);
	});

	it("changes nothing when the copy cannot be saved first", async () => {
		const audit = auditDb("deleted_records = ?, result_summary = ? WHERE");
		const fetchMock = stubAzure();

		const result = await call(await approved(audit.db), audit.db);

		expect(result.text).toContain("nothing was changed");
		expect(writes(fetchMock)).toEqual([]);
		expect(audit.rows().at(-1)).toMatchObject({ status: "error" });
	});

	it.each([
		["a client without write:mcp", "HTTP 403", ["read:mcp"], { mcpWriteProof: PROOF }],
		["no write proof configured", "HTTP 503", ["read:mcp", "write:mcp"], {}]
	])("refuses %s without calling Azure", async (_name, expected, permissions, env) => {
		const audit = auditDb();
		const fetchMock = stubAzure();
		const input = await approved(audit.db);
		fetchMock.mockClear();
		vi.mocked(parseJwt).mockImplementation(async () => ({ valid: true, payload: m2m(...permissions) }) as never);

		const result = await call(input, audit.db, env);

		expect(result.text).toContain(expected);
		expect(fetchMock).not.toHaveBeenCalled();
		expect(audit.rows().at(-1)).toMatchObject({ mode: "apply", status: "refused" });
	});

	it.each(["approvedBy", "planHash", "batchId"])("needs %s", async (missing) => {
		const audit = auditDb();
		const fetchMock = stubAzure();
		const input: Record<string, unknown> = await approved(audit.db);
		delete input[missing];
		fetchMock.mockClear();

		expect((await call(input, audit.db)).text).toContain(missing);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("refuses a plan that has changed since the trial run", async () => {
		const audit = auditDb();
		stubAzure();
		const input = await approved(audit.db);
		const moved = { ...preview, reports: [{ ...preview.reports[0], newsShowId: ORG }] };
		const fetchMock = stubAzure({ preview: moved });

		const result = await call(input, audit.db);

		expect(result.text).toContain("HTTP 409");
		expect(writes(fetchMock)).toEqual([]);
	});

	it.each([
		["the write would refuse", { ...preview, wouldBeAccepted: false, reports: [], error: "not news reports" }, "refused", true],
		["nothing is left to clear", { ...preview, reports: [] }, "nothing-to-do", false]
	])("writes nothing when %s", async (_name, planned, status, isError) => {
		const audit = auditDb();
		const fetchMock = stubAzure({ preview: planned });

		const result = await call(await approved(audit.db), audit.db);

		expect(result.body.status).toBe(status);
		expect(result.isError).toBe(isError);
		expect(writes(fetchMock)).toEqual([]);
	});

	it("allows one apply a minute, without calling Azure for the second", async () => {
		const audit = auditDb();
		const fetchMock = stubAzure();
		const input = await approved(audit.db);
		await call(input, audit.db);
		fetchMock.mockClear();

		const second = await call({ ...input, batchId: "batch-2" }, audit.db);

		expect(second.text).toContain("HTTP 429");
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("answers a repeated batchId from the audit log, writing nothing", async () => {
		const audit = auditDb();
		const fetchMock = stubAzure();
		const input = await approved(audit.db);
		const first = await call(input, audit.db);
		fetchMock.mockClear();

		const again = await call(input, audit.db);

		expect(again.body).toMatchObject({ status: "applied", replayed: true, originalAuditId: first.body.auditId, outcome: first.body.outcome });
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("answers a repeated batchId that had nothing to clear as nothing-to-do, not applied", async () => {
		const audit = auditDb();
		const fetchMock = stubAzure({ preview: { ...preview, reports: [] } });
		const input = await approved(audit.db);
		await call(input, audit.db);
		fetchMock.mockClear();

		const again = await call(input, audit.db);

		expect(again.body).toMatchObject({ status: "nothing-to-do", replayed: true });
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it.each([
		["a batch that failed", 500, {}, "ended"],
		["another plan", 202, { planHash: "0".repeat(64) }, "another plan"]
	])("refuses a batchId reused after %s", async (_name, httpStatus, change, expected) => {
		const audit = auditDb();
		const fetchMock = stubAzure({ write: () => new Response("{}", { status: httpStatus }) });
		const input = await approved(audit.db);
		await call(input, audit.db);
		fetchMock.mockClear();

		const again = await call({ ...input, ...change }, audit.db);

		expect(again.text).toContain("HTTP 409");
		expect(again.text).toContain(expected);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it.each([
		[403, "refused", "refused"],
		[409, "refused", "refused"],
		[500, "failed", "error"]
	])("reports Azure's %i on the write as %s, without its body", async (httpStatus, status, audited) => {
		const audit = auditDb();
		stubAzure({ write: () => new Response("stack trace", { status: httpStatus }) });

		const result = await call(await approved(audit.db), audit.db);

		expect(result.isError).toBe(true);
		expect(result.body).toMatchObject({ status, downstream: { httpStatus } });
		expect(result.text).not.toContain("stack");
		expect(audit.rows().at(-1)).toMatchObject({ status: audited, http_status: httpStatus });
		expect(audit.rows().at(-1)!.deleted_records).not.toBeNull();
	});

	it("gives no other tool an apply", async () => {
		const audit = auditDb();
		const fetchMock = stubAzure();
		const input = { newsShowId: SHOW, reportIds: [REPORT], reason: "r", requestedBy: "t", apply: true };

		const result = await call(input, audit.db, { mcpWriteProof: PROOF }, "newsreport_move");

		expect(result.text).toContain("apply is not enabled");
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
