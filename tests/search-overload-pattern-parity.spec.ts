import { describe, expect, it } from "vitest";
import {
	DEFAULT_SEARCH_SHADOW_TIMEOUT_MS,
	shadowRetryReason,
	type SearchEngineSnapshot
} from "../src/searchShadow";
import { D1_READ_RETRY_BUDGET_MS, D1_READ_RETRY_BASE_DELAY_MS, D1_READ_MAX_ATTEMPTS, d1ReadRetryDelayMs } from "../workers/search/src/d1-read-retry";
import { classifyD1Error, SearchWorkerErrorClass } from "../workers/search/src/errors";

/**
 * Api #346: the api Worker's shadow (src/searchShadow.ts) and the search Worker
 * (workers/search/src) each decide what a D1 overload is and how long a retry may take. They are
 * separate bundles, so these tests pin the two sides together.
 */

const snap = (error: string): SearchEngineSnapshot => ({ status: undefined, latencyMs: 5, count: null, topIds: [], error });

describe("overload wording: shadow and search Worker agree", () => {
	it.each([
		"D1_ERROR: D1 DB is overloaded. Too many resources consumed within a 10 second window.",
		"D1_ERROR: D1 DB is overloaded. Too many requests queued.",
		"D1 is overloaded",
		"too many resources consumed",
		"Too many requests queued"
	])("both call %s an overload", (message) => {
		expect(classifyD1Error(message)).toBe(SearchWorkerErrorClass.D1Overloaded);
		expect(shadowRetryReason(snap(message))).toBe("transient");
	});

	it.each(["D1_ERROR: no such table: search_docs", "D1_ERROR: Network connection lost."])("neither calls %s an overload", (message) => {
		expect(classifyD1Error(message)).toBe(SearchWorkerErrorClass.D1Error);
		expect(shadowRetryReason(snap(message))).toBeNull();
	});
});

describe("search Worker retry budget fits the shadow's first attempt", () => {
	it("starts no attempt late enough to need more than the shadow's first-attempt budget for its pause", () => {
		// The largest single pause is the last retry's ceiling (random → 1).
		const maxPause = d1ReadRetryDelayMs(D1_READ_MAX_ATTEMPTS - 1, { baseDelayMs: D1_READ_RETRY_BASE_DELAY_MS, random: () => 1 });
		expect(D1_READ_RETRY_BUDGET_MS + maxPause).toBeLessThan(DEFAULT_SEARCH_SHADOW_TIMEOUT_MS);
	});
});
