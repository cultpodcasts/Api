import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyJsonCommandToAzure } from "./proxyJsonCommandToAzure";
import { proxyToAzure } from "./proxyToAzure";

/**
 * Shared curator podcast Index proxy. 409 (indexing in progress / previewExpired) and 504 (TimedOut) are
 * forwarded like catalogue parent index — long backlog walks are more likely to 504.
 * Query strings are not forwarded: backlog cold-start is a dedicated path, not `?backlog=`.
 * Empty / absent body is sent as `{}` (same as other JSON command proxies); optional `{ requirePreview }`
 * on the backlog path is forwarded verbatim (RPP #1660 / Api #341).
 */
async function indexPodcastProxy(
	c: Auth0ActionContext,
	pathSuffix: string,
	logName: string,
	bodyHint: string,
	permission: string = "curate",
	backlogConfirm: boolean = false
): Promise<Response> {
	AddResponseHeaders(c, { methods: ["POST", "GET", "OPTIONS"] });
	return proxyJsonCommandToAzure(
		c,
		{
			permission,
			endpoint: Endpoint.podcastIndex,
			method: "POST",
			pathSuffix,
			// Backlog confirm (RPP #1668): 202 is the durable-job acceptance (IndexPodcastBacklogAcceptedResponse, body
			// forwarded untouched). 200 stays accepted for RPP's temporary sync shim (RPP #1842 / #1858), which answers
			// the old IndexPodcastResponse only when the caller did not send `Prefer: respond-async`.
			successStatuses: backlogConfirm ? [200, 202] : [200],
			forwardStatuses: [400, 404, 409, 504],
			// `Prefer: respond-async` is the website's opt-in; the Worker forwards it, never sends it itself.
			...(backlogConfirm ? { forwardRequestHeaders: ["Prefer"] } : {}),
			logName
		},
		bodyHint
	);
}

/**
 * Curator hub Index (short lookback): `POST /podcast/index/:name` → Azure `/api/podcast/index/{name}`.
 */
export async function indexPodcastByName(c: Auth0ActionContext): Promise<Response> {
	const name = c.req.param("name");
	return indexPodcastProxy(c, `/${encodeURIComponent(name)}`, "secure-podcast-index-endpoint", "");
}

/**
 * Admin cold-start backlog Index: `POST /podcast/index/:name/backlog` → Azure
 * `/api/podcast/index/{name}/backlog` (RPP #1328 / #1310; Api #245). Admin only (RPP #1433): a full walk spends
 * provider quota and writes the whole back catalogue. Optional body `{ requirePreview: true }` confirms a
 * kept preview (RPP #1660); expired preview → 409 `previewExpired`. RPP #1668: the confirm is a durable job, so
 * Azure answers 202 `{ jobId, statusPath, ... }` (forwarded unchanged, status 202) when the caller sent
 * `Prefer: respond-async` (forwarded from the client; the Worker never adds it). A 200 old-shape body from RPP's
 * temporary shim (RPP #1858) is also passed through.
 */
export async function indexPodcastBacklogByName(c: Auth0ActionContext): Promise<Response> {
	const name = c.req.param("name");
	return indexPodcastProxy(
		c,
		`/${encodeURIComponent(name)}/backlog`,
		"secure-podcast-index-backlog-endpoint",
		"\"requirePreview\"?: boolean",
		"admin",
		true
	);
}

/**
 * Admin dry run of the backlog Index: `GET /podcast/index/:name/backlog/preview` → Azure
 * `/api/podcast/index/{name}/backlog/preview`. A query: it counts the episodes a backlog index would ingest and
 * changes nothing (RPP #1433). Never cached, so the confirmation shows a fresh count.
 */
export async function previewPodcastBacklogByName(c: Auth0ActionContext): Promise<Response> {
	const name = c.req.param("name");
	AddResponseHeaders(c, { methods: ["GET", "POST", "OPTIONS"], omitCacheControlHeader: true });
	c.header("Cache-Control", "no-store");
	return proxyToAzure(c, {
		permission: "admin",
		endpoint: Endpoint.podcastIndex,
		method: "GET",
		pathSuffix: `/${encodeURIComponent(name)}/backlog/preview`,
		successStatuses: [200],
		forwardStatuses: [400, 404, 504],
		logName: "secure-podcast-index-backlog-preview-endpoint"
	});
}

/**
 * Admin poll of the durable backlog-confirm job: `GET /podcast/index/:name/backlog/status` → Azure
 * `/api/podcast/index/{name}/backlog/status` (RPP #1668; Api #388). A query with the same admin gate as the confirm.
 * `IndexPodcastBacklogJobStatusResponse` is forwarded unchanged and never cached, so a poll always sees fresh progress.
 */
export async function getPodcastBacklogStatusByName(c: Auth0ActionContext): Promise<Response> {
	const name = c.req.param("name");
	AddResponseHeaders(c, { methods: ["GET", "POST", "OPTIONS"], omitCacheControlHeader: true });
	c.header("Cache-Control", "no-store");
	return proxyToAzure(c, {
		permission: "admin",
		endpoint: Endpoint.podcastIndex,
		method: "GET",
		pathSuffix: `/${encodeURIComponent(name)}/backlog/status`,
		successStatuses: [200],
		forwardStatuses: [400, 404],
		logName: "secure-podcast-index-backlog-status-endpoint"
	});
}
