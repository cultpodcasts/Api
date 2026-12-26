import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));
vi.mock("@cfworker/jwt", () => ({ parseJwt: vi.fn() }));

import { parseJwt } from "@cfworker/jwt";
import worker from "../src/index";
import { testEnv } from "./support/honoRoute";

/** cultpodcasts/Api#420: the term-list trial runs on /mcp, through Azure's look-only previews (RPP#2170). */

const M2M = { gty: "client_credentials", sub: "abc@clients", azp: "abc", scope: "read:mcp", permissions: ["read:mcp"] };
const why = { reason: "new phrase seen", requestedBy: "ticket 420" };

const eliminationPreview = {
	term: "synthetic phrase", wouldBeAccepted: true, wouldChange: true, added: ["synthetic phrase"], removed: [],
	countBefore: 2, countAfter: 3
};
const knownPreview = {
	language: "en", literal: "BITE", wouldBeAccepted: true, wouldChange: true,
	before: { literal: "BITE", pattern: "bite" }, after: { literal: "BITE", pattern: " bite ", options: "IgnoreCase" }
};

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

async function call(name: string, input: unknown, upstream: Record<string, unknown>) {
	const audit = auditDb();
	const fetchMock = vi.fn(async (_url: unknown, _init?: RequestInit) =>
		new Response(JSON.stringify({ ...upstream, internal: "x" }), { status: 200 }));
	vi.stubGlobal("fetch", fetchMock);
	const request = new Request("https://api.test/mcp", {
		method: "POST",
		headers: { "content-type": "application/json", Authorization: "Bearer m2m" },
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: input } })
	});
	const reply = (await (await worker.fetch(request, testEnv({ mcpAuditDB: audit.db }))).json()) as any;
	return { result: reply.result, fetchMock, audit };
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

const set = { language: "en", literal: "BITE", pattern: " bite ", options: "IgnoreCase", ...why };

describe("term-list trial runs (cultpodcasts/Api#420)", () => {
	it.each([
		["elimination_term_add", { term: "Synthetic Phrase", ...why }, eliminationPreview,
			"/api/elimination-terms/preview", { term: "Synthetic Phrase" }],
		["elimination_term_remove", { term: " padded ?#", ...why }, eliminationPreview,
			"/api/elimination-terms/%20padded%20%3F%23/delete-preview", {}],
		["known_term_set", set, knownPreview,
			"/api/title-casing-rules/en/known-terms/BITE/preview", { pattern: " bite ", options: "IgnoreCase" }],
		["known_term_remove", { language: "*", literal: "BITE", ...why }, knownPreview,
			"/api/title-casing-rules/*/known-terms/BITE/delete-preview", {}]
	])("%s asks only its look-only preview and returns the named fields", async (name, input, preview, path, body) => {
		const { result, fetchMock, audit } = await call(name, input, preview);

		expect(fetchMock).toHaveBeenCalledOnce();
		const [url, init] = fetchMock.mock.calls[0] as [unknown, RequestInit];
		expect(new URL(String(url)).pathname).toBe(path);
		expect(init.method).toBe("POST");
		expect((init.headers as Record<string, string>).Authorization).toBe("Bearer m2m");
		expect(JSON.parse(String(init.body))).toEqual(body);
		const out = JSON.parse(result.content[0].text);
		expect(out).toMatchObject({ mode: "dry-run", status: "planned", counts: { items: 1 } });
		expect(out.plan).toEqual(preview);
		expect(audit.writes.length).toBe(2);
	});

	it.each([
		["apply", "elimination_term_add", { term: "abc", apply: true, ...why }],
		["a term that would change the path", "elimination_term_remove", { term: "..", ...why }],
		["a literal that would change the path", "known_term_remove", { language: "en", literal: ".", ...why }],
		["a language that is not listed", "known_term_set", { ...set, language: "../x" }],
		["a missing pattern", "known_term_set", { ...set, pattern: undefined }],
		["a blank term", "elimination_term_add", { term: "  ", ...why }],
		["an unknown argument", "elimination_term_add", { term: "abc", applyRetroactively: true, ...why }],
		["no reason", "elimination_term_add", { term: "abc", requestedBy: "t" }]
	])("refuses %s without calling Azure", async (_name, tool, input) => {
		const { result, fetchMock } = await call(tool, input, eliminationPreview);

		expect(result.isError).toBe(true);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("does not treat a body without the preview's shape as a plan", async () => {
		const { result } = await call("elimination_term_add", { term: "abc", ...why }, { terms: ["all", "of", "them"] });

		expect(result.isError).toBe(true);
		expect(result.content[0].text).not.toContain("them");
	});
});
