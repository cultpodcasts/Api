import type { SearchEngine } from "./searchEngine";

/** Production host of `/search`. The documented monitor filters on it, so previews never alert. */
export const SEARCH_OUTCOME_ALERT_HOST = "api.cultpodcasts.com";

/**
 * One data point per `/search` request, read by the D1 outage monitor (cultpodcasts/Api#503,
 * docs/search-post-flip-monitoring.md). In SQL: `blob1` engine, `blob2` request hostname,
 * `double1` 1 when unavailable (HTTP 500 or above, as S7 counts it) else 0, `double2` HTTP status.
 */
export function searchOutcomeDataPoint(engine: SearchEngine, host: string, status: number): AnalyticsEngineDataPoint {
	return {
		indexes: [engine],
		blobs: [engine, host],
		doubles: [status >= 500 ? 1 : 0, status]
	};
}

/** Never throws: recording an outcome must not change the search answer. */
export function writeSearchOutcome(
	dataset: AnalyticsEngineDataset | undefined,
	engine: SearchEngine,
	url: string,
	status: number
): void {
	if (!dataset || typeof dataset.writeDataPoint !== "function") return;
	try {
		dataset.writeDataPoint(searchOutcomeDataPoint(engine, new URL(url).hostname, status));
	} catch (e) {
		console.error({ message: "search outcome analytics write failed", error: e instanceof Error ? e.message : String(e) });
	}
}
