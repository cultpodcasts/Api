import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));

import worker from "../src/index";
import { runSearchProbe, SEARCH_PROBE_BODY, SEARCH_PROBE_CRON, SEARCH_PROBE_MARK, SEARCH_PROBE_REQUEST_ID_PREFIX } from "../src/searchProbe";
import { testEnv } from "./honoTestApp";

beforeEach(() => {
	vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
	vi.restoreAllMocks();
});

function setup(answers: Array<() => Response>, searchPrimaryEngine = "d1") {
	const writeDataPoint = vi.fn();
	const fetch = vi.fn(async (_url: unknown, _init?: RequestInit) => (answers.length > 1 ? answers.shift()! : answers[0])());
	const env = testEnv({
		searchPrimaryEngine,
		SEARCH: { fetch } as unknown as Fetcher,
		Analytics: { writeDataPoint } as unknown as AnalyticsEngineDataset
	});
	return { env, fetch, writeDataPoint };
}

const answer = (status: number, body: unknown = { value: [{ id: "1" }] }) => () =>
	new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const point = (engine: string, failed: number, status: number) => [{
	indexes: [SEARCH_PROBE_MARK],
	blobs: [SEARCH_PROBE_MARK, engine],
	doubles: [failed, status]
}];

describe("quiet-hours test search (cultpodcasts/Api#506)", () => {
	it("Business rule: it asks D1 for one document and records a healthy point marked as a probe", async () => {
		const { env, fetch, writeDataPoint } = setup([answer(200)]);

		await runSearchProbe(env);

		expect(fetch).toHaveBeenCalledOnce();
		expect(fetch.mock.calls[0][1]?.body).toBe(SEARCH_PROBE_BODY);
		expect(writeDataPoint.mock.calls).toEqual([point("d1", 0, 200)]);
	});

	it.each([
		["a 503 on both attempts", answer(503), 503, 2],
		["200 with no results", answer(200, { value: [] }), 200, 1]
	])("Business rule: %s is unhealthy", async (_name, response, status, attempts) => {
		const { env, fetch, writeDataPoint } = setup([response]);

		await runSearchProbe(env);

		expect(fetch).toHaveBeenCalledTimes(attempts);
		expect(writeDataPoint.mock.calls).toEqual([point("d1", 1, status)]);
	});

	it("Business rule: a failure the retry recovers from is healthy", async () => {
		const { env, writeDataPoint } = setup([answer(503), answer(200)]);

		await runSearchProbe(env);

		expect(writeDataPoint.mock.calls).toEqual([point("d1", 0, 200)]);
	});

	it("Business rule: the point says which engine serves, so the monitor is silent until D1 does", async () => {
		const { env, writeDataPoint } = setup([answer(200)], "azure");

		await runSearchProbe(env);

		expect(writeDataPoint.mock.calls).toEqual([point("azure", 0, 200)]);
	});

	it("Business rule: only the 5-minute cron runs the test search", async () => {
		const { env, fetch } = setup([answer(200)]);
		const tasks: Promise<unknown>[] = [];
		const ctx = { waitUntil: (p: Promise<unknown>) => tasks.push(p) } as unknown as ExecutionContext;

		await worker.scheduled({ cron: SEARCH_PROBE_CRON } as ScheduledController, env, ctx);
		await Promise.all(tasks);

		expect(fetch).toHaveBeenCalledOnce();
		fetch.mockClear();
		await worker.scheduled({ cron: "0 */6 * * *" } as ScheduledController, env, ctx);
		await Promise.allSettled(tasks);

		expect(fetch).not.toHaveBeenCalled();
	});

	it("Business rule: the 5-minute cron never runs the MCP audit purge", async () => {
		const { env } = setup([answer(200)]);
		const prepare = vi.fn(() => {
			throw new Error("no database here");
		});
		const bound = { ...env, mcpAuditDB: { prepare } as unknown as D1Database };
		const tasks: Promise<unknown>[] = [];
		const ctx = { waitUntil: (p: Promise<unknown>) => tasks.push(p) } as unknown as ExecutionContext;

		await worker.scheduled({ cron: SEARCH_PROBE_CRON } as ScheduledController, bound, ctx);
		await Promise.allSettled(tasks);

		expect(prepare).not.toHaveBeenCalled();
		await worker.scheduled({ cron: "0 */6 * * *" } as ScheduledController, bound, ctx);
		await Promise.allSettled(tasks);

		expect(prepare).toHaveBeenCalled();
	});

	it("Business rule: its search Worker log lines carry a recognisable requestId, the same on the retry", async () => {
		const { env, fetch } = setup([answer(503)]);

		await runSearchProbe(env);

		const ids = fetch.mock.calls.map((call) => (call[1]?.headers as Record<string, string>)["x-request-id"]);
		expect(ids).toHaveLength(2);
		expect(ids[0].startsWith(SEARCH_PROBE_REQUEST_ID_PREFIX)).toBe(true);
		expect(ids[1]).toBe(ids[0]);
	});

	it("Business rule: the documented monitor reads what the probe writes", () => {
		const doc = readFileSync(resolve(__dirname, "../docs/search-post-flip-monitoring.md"), "utf8");

		expect(doc).toContain(`blob1 = '${SEARCH_PROBE_MARK}'`);
		expect(doc).toContain("blob2 = 'd1'");
		expect(doc).toContain(`"not_includes", "type": "string", "value": "${SEARCH_PROBE_REQUEST_ID_PREFIX}"`);
		expect(doc).toContain("SELECT SUM(double1) AS value");
	});
});
