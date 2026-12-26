import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));
vi.mock("@cfworker/jwt", () => ({ parseJwt: vi.fn() }));

import { parseJwt } from "@cfworker/jwt";
import worker from "../src/index";
import { testEnv } from "./support/honoRoute";

/** cultpodcasts/Api#496: the `newsreport_clear` trial run on /mcp, through Azure's look-only preview route (#412 D2). */

const REPORT = "5b1f2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const ORG = "6c2e3d4f-5a6b-4c7d-9e8f-0a1b2c3d4e5f";
const M2M = { gty: "client_credentials", sub: "abc@clients", azp: "abc", scope: "read:mcp", permissions: ["read:mcp"] };

const preview = {
	wouldBeAccepted: true,
	reports: [{ reportId: REPORT, newsOrganisationId: ORG, newsShowId: ORG, newsShowName: "Synthetic Show", internal: "x" }],
	alreadyClearedReportIds: [],
	notFoundReportIds: [],
	conflictReportIds: [],
	internal: "x"
};
const args = { reportIds: [REPORT], reason: "tidy up", requestedBy: "ticket 496" };

/** Accepts every statement and keeps what was bound. */
function auditDb() {
	const writes: unknown[][] = [];
	const db = {
		prepare: () => ({
			bind: (...values: unknown[]) => ({
				run: async () => {
					writes.push(values);
					return { meta: { changes: 1 } };
				}
			})
		})
	} as unknown as D1Database;
	return { db, writes };
}

async function rpc(method: string, params: unknown, db: D1Database | undefined) {
	const request = new Request("https://api.test/mcp", {
		method: "POST",
		headers: { "content-type": "application/json", Authorization: "Bearer m2m" },
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
	});
	return (await (await worker.fetch(request, testEnv({ mcpAuditDB: db }))).json()) as any;
}

async function clear(input: unknown, db: D1Database | undefined, upstream: Response = new Response(JSON.stringify(preview))) {
	const fetchMock = vi.fn(async (_url: unknown, _init?: RequestInit) => upstream);
	vi.stubGlobal("fetch", fetchMock);
	const reply = await rpc("tools/call", { name: "newsreport_clear", arguments: input }, db);
	return { result: reply.result, fetchMock };
}

beforeEach(() => {
	vi.mocked(parseJwt).mockImplementation(async () => ({ valid: true, payload: M2M }) as never);
	vi.spyOn(console, "log").mockImplementation(() => {});
	vi.spyOn(console, "warn").mockImplementation(() => {});
	vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("newsreport_clear trial run", () => {
	it("is listed as a trial run, taking at most 100 report ids", async () => {
		const tool = (await rpc("tools/list", {}, undefined)).result.tools.find((t: { name: string }) => t.name === "newsreport_clear");

		expect(tool.description).toContain("changes nothing");
		expect(tool.inputSchema.required).toEqual(["reportIds", "reason", "requestedBy"]);
		expect(tool.inputSchema.properties.reportIds.maxItems).toBe(100);
	});

	it("asks only the look-only preview route, with the caller's token, and returns named fields", async () => {
		const audit = auditDb();

		const { result, fetchMock } = await clear(args, audit.db);

		expect(result.isError).toBe(false);
		expect(fetchMock).toHaveBeenCalledOnce();
		const [url, init] = fetchMock.mock.calls[0];
		expect(new URL(String(url)).pathname).toBe("/api/newsshow/reports/clear/preview");
		expect(init?.method).toBe("POST");
		expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer m2m");
		expect(JSON.parse(String(init?.body))).toEqual({ reportIds: [REPORT] });
		const out = JSON.parse(result.content[0].text);
		expect(out).toMatchObject({ mode: "dry-run", status: "planned", counts: { items: 1 } });
		expect(out.plan).toEqual({
			wouldBeAccepted: true,
			reports: [{ reportId: REPORT, newsOrganisationId: ORG, newsShowId: ORG, newsShowName: "Synthetic Show" }],
			alreadyClearedReportIds: [],
			notFoundReportIds: [],
			conflictReportIds: []
		});
		expect(audit.writes.length).toBe(2);
	});

	it("passes on why the clear would be refused", async () => {
		const refused = {
			wouldBeAccepted: false, reports: [], alreadyClearedReportIds: [], notFoundReportIds: [REPORT], conflictReportIds: [],
			error: "Some report ids are not news reports. Nothing was moved"
		};

		const { result } = await clear(args, auditDb().db, new Response(JSON.stringify(refused)));

		expect(JSON.parse(result.content[0].text).plan).toEqual(refused);
	});

	it("fails on a preview body it does not recognise", async () => {
		const { result } = await clear(args, auditDb().db, new Response(JSON.stringify({ ok: true })));

		expect(result).toEqual({ content: [{ type: "text", text: "HTTP 502: the preview failed" }], isError: true });
	});

	it.each([
		["apply", { ...args, apply: true }],
		["more than 100 ids", { ...args, reportIds: Array.from({ length: 101 }, (_, i) => `id-${i}`) }]
	])("refuses %s without calling Azure", async (_name, input) => {
		const { result, fetchMock } = await clear(input, auditDb().db);

		expect(result.isError).toBe(true);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("runs nothing until the audit log is configured", async () => {
		const { result, fetchMock } = await clear(args, undefined);

		expect(result.content[0].text).toContain("HTTP 503");
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
