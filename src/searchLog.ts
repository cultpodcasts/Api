import { ISearchResult } from "./ISearchResult";
import type { SearchEngine, SearchRoute } from "./searchEngine";
import { searchLogQueryDetails } from "./searchLogQueryDetails";
import { searchLogQueryErrors } from "./searchLogQueryErrors";
import { searchLogQueryRequest } from "./searchLogQueryRequest";

/**
 * Search-specific structured log. Keeps query/results/errors shape (not the
 * generic endpoint `event`/`outcome` model) but follows LogCollector emit
 * conventions: one terminal write, string `message` for Workers Logs Message.
 */
export interface searchLog {
	/**
	 * Primary Workers Logs Message column text. Always set on emit so the
	 * dashboard is not blank when logging a structured object.
	 */
	message: string;
	/** CF-Ray / request id for correlating with Invocations grouping. */
	requestId?: string;
	route?: SearchRoute;
	engine?: SearchEngine;
	servedByRegion?: string | null;
	sessionConstraint?: string;
	upstreamStatus?: number;
	attempts?: number;
	retryCount?: number;
	durationMs?: number;
	/** RPP #1863: which D1 read answered when the search Worker hedged (d1 primary only). */
	d1Hedge?: string;
	/** Step breadcrumbs accumulated during the request (no mid-request console). */
	messages?: string[];
	errors?: searchLogQueryErrors;
	query?: searchLogQueryDetails;
	searchResult?: ISearchResult;
	results?: number | undefined | null;
	request: searchLogQueryRequest;
}