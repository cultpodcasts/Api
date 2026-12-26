import type { Env } from "./Env";
import {
	D1SearchFetchError,
	d1PrimaryIsRetriable,
	d1SearchFetcher,
	D1PrimaryGiveUpStatus,
	fetchD1Search,
	parseSearchPrimaryConfig,
	SEARCH_PRIMARY_MAX_ATTEMPTS,
	SEARCH_PRIMARY_TIMEOUT_MS,
	type D1SearchFetchResult
} from "./searchEngine";
import { searchShadowUrl } from "./searchShadow";

/** Must match the second entry of the top-level `triggers.crons` in wrangler.jsonc. */
export const SEARCH_PROBE_CRON = "*/5 * * * *";

/** The cheapest search that must have a hit: the newest document, read off the release index. No count or facets. */
export const SEARCH_PROBE_BODY = JSON.stringify({ search: "*", top: 1 });

/** Starts the `requestId` of a test search, so its search Worker log lines can be left out of the figures. */
export const SEARCH_PROBE_REQUEST_ID_PREFIX = "probe-";

/** `blob1` of a probe data point, so it is never counted as a visitor search. */
export const SEARCH_PROBE_MARK = "probe";

/**
 * The test search for quiet hours (cultpodcasts/Api#506): asks the D1 search Worker directly, with the served
 * path's timeout and retry, and records one data point. It is not a `/search` request, so it appears in neither
 * the availability figures nor the visitor alert. It only reports: nothing is changed or rolled back.
 */
export async function runSearchProbe(env: Env): Promise<void> {
	const primary = parseSearchPrimaryConfig(env).engine;
	let result: D1SearchFetchResult | undefined;
	let thrown: string | undefined;
	const requestId = `${SEARCH_PROBE_REQUEST_ID_PREFIX}${crypto.randomUUID()}`;
	try {
		for (let attempt = 1; attempt <= SEARCH_PRIMARY_MAX_ATTEMPTS; attempt++) {
			result = await fetchD1Search({
				fetcher: d1SearchFetcher(env),
				url: searchShadowUrl(env.apihost),
				requestBody: SEARCH_PROBE_BODY,
				timeoutMs: SEARCH_PRIMARY_TIMEOUT_MS,
				requestId
			});
			if (result.ok || !d1PrimaryIsRetriable(result)) break;
		}
	} catch (e) {
		thrown = e instanceof Error ? e.message : String(e);
	}

	const healthy = result?.ok === true && Array.isArray(result.body.value) && result.body.value.length > 0;
	const status = result?.status ??
		(result?.ok === false && result.error === D1SearchFetchError.Timeout ? D1PrimaryGiveUpStatus.Timeout : 0);
	if (!healthy) {
		console.error({
			message: "search probe failed",
			requestId,
			probeStatus: status,
			probeError: thrown ?? (result?.ok === false ? result.error : "no results")
		});
	}
	try {
		env.Analytics?.writeDataPoint({
			indexes: [SEARCH_PROBE_MARK],
			blobs: [SEARCH_PROBE_MARK, primary],
			doubles: [healthy ? 0 : 1, status]
		});
	} catch (e) {
		console.error({ message: "search probe analytics write failed", error: e instanceof Error ? e.message : String(e) });
	}
}
