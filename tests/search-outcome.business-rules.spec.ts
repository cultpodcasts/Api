import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));

import type { Env } from "../src/Env";
import type { ActionContext } from "../src/ActionContext";
import { search } from "../src/search";
import { searchLogCollector } from "../src/searchLogCollector";
import { SearchEngine } from "../src/searchEngine";
import { SEARCH_OUTCOME_ALERT_HOST, searchOutcomeDataPoint } from "../src/searchOutcome";
import { testEnv } from "./honoTestApp";

const searchHost = "https://search.example/indexes/test/docs/search?api-version=2024-07-01";

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

async function post(env: Record<string, unknown>, body = JSON.stringify({ search: "x" })) {
	vi.spyOn(console, "info").mockImplementation(() => { });
	vi.spyOn(console, "error").mockImplementation(() => { });
	const hono = new Hono<{ Bindings: Env }>();
	hono.post("/search", (c) => search(c as unknown as ActionContext));
	return hono.request(`https://${SEARCH_OUTCOME_ALERT_HOST}/search`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body
	}, testEnv({ apihost: searchHost, apikey: "k", ...env }));
}

function d1(status: number) {
	return {
		fetch: vi.fn(async () => new Response(JSON.stringify({ value: [] }), {
			status,
			headers: { "content-type": "application/json" }
		}))
	} as unknown as Fetcher;
}

function points() {
	const writeDataPoint = vi.fn();
	return { writeDataPoint, dataset: { writeDataPoint } as unknown as AnalyticsEngineDataset };
}

describe("search outcome data points (cultpodcasts/Api#503)", () => {
	it.each([
		[200, 200, 0],
		[500, 502, 1],
		[400, 400, 0]
	])("Business rule: a D1 answer %i is served as %i and counted once, failed = %i", async (d1Status, served, failed) => {
		const { writeDataPoint, dataset } = points();

		const response = await post({ searchPrimaryEngine: "d1", SEARCH: d1(d1Status), Analytics: dataset });

		expect(response.status).toBe(served);
		expect(writeDataPoint.mock.calls).toEqual([[{
			indexes: [SearchEngine.D1],
			blobs: [SearchEngine.D1, SEARCH_OUTCOME_ALERT_HOST],
			doubles: [failed, served]
		}]]);
	});

	it("Business rule: an Azure-served search is recorded under azure, so the alert (d1 only) ignores it", async () => {
		const { writeDataPoint, dataset } = points();
		vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));

		await post({ searchPrimaryEngine: "azure", Analytics: dataset });

		expect(writeDataPoint).toHaveBeenCalledTimes(1);
		expect(writeDataPoint.mock.calls[0][0]).toMatchObject({ blobs: [SearchEngine.Azure, SEARCH_OUTCOME_ALERT_HOST], doubles: [1, 503] });
	});

	it("Business rule: a search whose handler throws is still recorded, as a 500 under the configured engine", async () => {
		const { writeDataPoint, dataset } = points();
		vi.spyOn(searchLogCollector.prototype, "collectRequest").mockImplementation(() => { throw new Error("boom"); });

		const response = await post({ searchPrimaryEngine: "d1", Analytics: dataset });

		expect(response.status).toBe(500);
		expect(writeDataPoint.mock.calls).toEqual([[searchOutcomeDataPoint(SearchEngine.D1, SEARCH_OUTCOME_ALERT_HOST, 500)]]);
	});

	it("Business rule: a failing data point write never changes the search answer", async () => {
		const dataset = { writeDataPoint: () => { throw new Error("boom"); } } as unknown as AnalyticsEngineDataset;

		const response = await post({ searchPrimaryEngine: "d1", SEARCH: d1(200), Analytics: dataset });

		expect(response.status).toBe(200);
	});

	it("Business rule: only HTTP 500 and above is a failure", () => {
		expect([429, 499, 500, 504].map((status) =>
			searchOutcomeDataPoint(SearchEngine.D1, "h", status).doubles![0])).toEqual([0, 0, 1, 1]);
	});

	it("Business rule: the documented monitor reads the dataset, columns and host the Worker writes", () => {
		const doc = readFileSync(resolve(__dirname, "../docs/search-post-flip-monitoring.md"), "utf8");

		expect(doc).toContain("FROM events.analyticsEngine.Analytics");
		expect(doc).toContain(`blob1 = '${SearchEngine.D1}'`);
		expect(doc).toContain(`blob2 = '${SEARCH_OUTCOME_ALERT_HOST}'`);
		expect(doc).toContain("SUM(double1) / COUNT(*) AS value");
	});
});
