import type { Env } from "./Env";
import { oDataSearchModel } from "./oDataSearchModel";
import {
	D1PrimaryGiveUpStatus,
	D1SearchFetchError,
	SEARCH_PRIMARY_MAX_ATTEMPTS,
	SEARCH_PRIMARY_TIMEOUT_MS,
	SearchEngine,
	d1PrimaryIsRetriable,
	d1SearchFetcher,
	fetchD1Search,
	parseSearchPrimaryEngine,
	type D1SearchFetchFailure
} from "./searchEngine";
import { searchShadowUrl } from "./searchShadow";

/** True when page lookups (show, outlet, hub and item pages) read D1, following `POST /search`. */
export function pageSearchUsesD1(env: Pick<Env, "searchPrimaryEngine">): boolean {
	return parseSearchPrimaryEngine(env.searchPrimaryEngine) === SearchEngine.D1;
}

/**
 * One search query for a page lookup, against the engine that serves `POST /search` (`searchPrimaryEngine`).
 * D1 gets the same timeout and single retry as the served search, and never falls back to Azure. The answer is a
 * `Response` either way: 200 with the Azure-shaped body, else the failing status.
 *
 * The Azure branch keeps the `cf` cache options it has always had, but Cloudflare's edge cache stores only GET and
 * HEAD responses, so they have no effect on this POST.
 */
export async function queryPageSearch(env: Env, query: oDataSearchModel): Promise<Response> {
	const body = JSON.stringify(query);
	if (!pageSearchUsesD1(env)) {
		return fetch(`${env.apihost}`, {
			cf: { cacheEverything: true, cacheTtl: 600 },
			headers: {
				"api-key": env.apikey,
				"content-type": "application/json;charset=UTF-8"
			},
			body,
			method: "POST"
		});
	}
	const fetcher = d1SearchFetcher(env);
	const url = searchShadowUrl(env.apihost);
	let failure: D1SearchFetchFailure | undefined;
	for (let attempt = 1; attempt <= SEARCH_PRIMARY_MAX_ATTEMPTS; attempt++) {
		const result = await fetchD1Search({ fetcher, url, requestBody: body, timeoutMs: SEARCH_PRIMARY_TIMEOUT_MS });
		if (result.ok) {
			return Response.json(result.body);
		}
		failure = result;
		if (!d1PrimaryIsRetriable(result)) {
			break;
		}
	}
	return new Response(null, { status: failureStatus(failure!) });
}

/** The statuses the served D1 search answers with: a D1 4xx as it is, else 504 on a timeout and 502 otherwise. */
function failureStatus(failure: D1SearchFetchFailure): number {
	if (failure.error === D1SearchFetchError.Timeout) {
		return D1PrimaryGiveUpStatus.Timeout;
	}
	const status = failure.status;
	return failure.error === D1SearchFetchError.Status && status !== undefined && status >= 400 && status < 500
		? status
		: D1PrimaryGiveUpStatus.Unavailable;
}
