import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Auth0JwtPayload } from "./Auth0JwtPayload";
import { Endpoint } from "./Endpoint";
import { LogCollector } from "./LogCollector";
import { signedOutLinkKey } from "./signedOutLinkKey";
import { isPermittedForAzureProxy, proxyToAzure } from "./proxyToAzure";

/**
 * The signed-out submit queue (D1 `apiDB` table `Submissions`) and its promotion to a staged submission
 * (cultpodcasts/Api#353). Azure `POST StagedSubmissions/promote` (RPP #2019) owns the staging rules and the
 * `submitStaging:Enabled` flag (off: 404). The Worker sends only the row's `url`, and marks the row on a 200.
 * The submitter's IP address, country and user agent never leave D1.
 *
 * `promotedAt` (migrations/0002) and `dismissedAt` (migrations/0003) are read and written with plain SQL, not Prisma:
 * see those migrations.
 */

export const signedOutQueuePermission = "curate";
const DEFAULT_LIMIT = 100;
export const SIGNED_OUT_QUEUE_MAX_LIMIT = 200;
/** Newest open rows read to group copies of a link. Older ones appear once newer ones are dealt with. */
export const SIGNED_OUT_QUEUE_SCAN_LIMIT = 5000;
/** Azure's outcomes (all 200) after which the row is done with. */
const PROMOTED_OUTCOMES = ["Staged", "AlreadyStaged", "AlreadyInCatalogue"];
const logName = "secure-signed-out-submissions-endpoint";

function refusal(c: Auth0ActionContext): Response | null {
	const payload: Auth0JwtPayload = c.var.auth0("payload");
	if (isPermittedForAzureProxy(payload, signedOutQueuePermission)) {
		return null;
	}
	return payload ? c.json({ error: "Forbidden" }, 403) : c.json({ error: "Unauthorised" }, 401);
}

function positiveInteger(value: string): number | undefined {
	const number = Number(value);
	return /^[1-9]\d*$/.test(value) && Number.isSafeInteger(number) ? number : undefined;
}

/** D1 holds UTC, as epoch milliseconds, ISO-8601, or `CURRENT_TIMESTAMP`'s zone-less `YYYY-MM-DD HH:MM:SS`. */
function utcIso(value: string | number): string {
	if (typeof value === "number") {
		return new Date(value).toISOString();
	}
	const zoned = /(Z|[+-]\d{2}:?\d{2})$/.test(value) ? value : `${value}Z`;
	const date = new Date(zoned.replace(" ", "T"));
	return Number.isNaN(date.getTime()) ? value : date.toISOString();
}

/** D1 failed (including a column not yet migrated): nothing was sent anywhere, so the caller may retry. */
function queueUnavailable(c: Auth0ActionContext, event: string): Response {
	const logCollector = new LogCollector();
	logCollector.collectRequest(c);
	logCollector.add({ route: logName });
	logCollector.emitError({ event, outcome: "error" });
	return c.json({ error: "The submission queue is unavailable" }, 503);
}

type QueueRow = { id: number; url: string; createdAt: string | number };

/**
 * The newest open rows: neither promoted nor dismissed. Until migrations/0003 is applied there is no `dismissedAt`
 * column, so nothing can have been dismissed and every unpromoted row is open. Only that error falls back.
 */
async function openRows(db: D1Database): Promise<QueueRow[]> {
	const read = async (filter: string) =>
		(
			await db
				.prepare(
					`SELECT id, url, createdAt FROM "Submissions" WHERE promotedAt IS NULL${filter} ORDER BY id DESC LIMIT ?1`
				)
				.bind(SIGNED_OUT_QUEUE_SCAN_LIMIT)
				.all<QueueRow>()
		).results;
	try {
		return await read(" AND dismissedAt IS NULL");
	} catch (error) {
		if (!/no such column: dismissedAt/i.test(String(error))) {
			throw error;
		}
		return read("");
	}
}

type QueueGroup = { newest: QueueRow; oldest: QueueRow; count: number };

/** One group per link, ordered by its newest row. `rows` are newest first. */
function byLink(rows: QueueRow[]): QueueGroup[] {
	const groups = new Map<string, QueueGroup>();
	for (const row of rows) {
		const key = signedOutLinkKey(row.url);
		const group = groups.get(key);
		if (group) {
			group.oldest = row;
			group.count++;
		} else {
			groups.set(key, { newest: row, oldest: row, count: 1 });
		}
	}
	return [...groups.values()];
}

/** The ids of the row and of every open row with the same link, as a JSON array for `json_each`. */
async function idsOfSameLink(db: D1Database, id: number, url: string): Promise<string> {
	const key = signedOutLinkKey(url);
	const copies = (await openRows(db)).filter((row) => row.id !== id && signedOutLinkKey(row.url) === key);
	return JSON.stringify([id, ...copies.map((row) => row.id)]);
}

/** Query: the links not yet promoted or dismissed, one entry each, newest first. */
export async function getSignedOutSubmissions(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: ["GET", "OPTIONS"], omitCacheControlHeader: true });
	c.header("Cache-Control", "no-store");
	const refused = refusal(c);
	if (refused) {
		return refused;
	}
	const limitParam = c.req.query("limit");
	const beforeParam = c.req.query("before");
	const limit = limitParam === undefined ? DEFAULT_LIMIT : positiveInteger(limitParam);
	if (limit === undefined || limit > SIGNED_OUT_QUEUE_MAX_LIMIT) {
		return c.json({ error: `limit must be an integer from 1 to ${SIGNED_OUT_QUEUE_MAX_LIMIT}` }, 400);
	}
	const before = beforeParam === undefined ? null : positiveInteger(beforeParam);
	if (before === undefined) {
		return c.json({ error: "before must be a submission id" }, 400);
	}
	let rows: QueueRow[];
	try {
		rows = await openRows(c.env.apiDB);
	} catch {
		return queueUnavailable(c, "signed_out_queue.list_failed");
	}
	const groups = byLink(rows).filter((group) => before === null || group.newest.id < before);
	return c.json({
		submissions: groups.slice(0, limit).map(({ newest, oldest, count }) => ({
			id: newest.id,
			url: newest.url,
			createdAt: utcIso(newest.createdAt),
			count,
			firstCreatedAt: utcIso(oldest.createdAt)
		})),
		hasMore: groups.length > limit
	});
}

async function isPromotedResponse(response: Response): Promise<boolean> {
	if (response.status !== 200) {
		return false;
	}
	try {
		const body = (await response.clone().json()) as { outcome?: unknown };
		return PROMOTED_OUTCOMES.includes(body.outcome as string);
	} catch {
		return false;
	}
}

/**
 * Command: stage one queued URL and mark every open copy of the link. A promoted row is not sent again. Azure is idempotent, so a row left unmarked
 * (a failed update, or two calls at once) is safe to promote again.
 */
export async function postSignedOutSubmissionPromote(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: ["POST", "OPTIONS"] });
	const refused = refusal(c);
	if (refused) {
		return refused;
	}
	const id = positiveInteger(c.req.param("id") ?? "");
	if (id === undefined) {
		return c.json({ error: "id must be a submission id" }, 400);
	}
	let row: { url: string; promotedAt: string | null } | null;
	try {
		row = await c.env.apiDB
			.prepare('SELECT url, promotedAt FROM "Submissions" WHERE id = ?1')
			.bind(id)
			.first<{ url: string; promotedAt: string | null }>();
	} catch {
		return queueUnavailable(c, "signed_out_queue.read_failed");
	}
	if (!row) {
		return c.json({ error: "Unknown submission" }, 404);
	}
	if (row.promotedAt !== null) {
		return c.json({ outcome: "AlreadyPromoted" });
	}
	const response = await proxyToAzure(c, {
		permission: signedOutQueuePermission,
		endpoint: Endpoint.stagedSubmissions,
		method: "POST",
		pathSuffix: "/promote",
		body: JSON.stringify({ url: row.url }),
		successStatuses: [200],
		forwardStatuses: [400, 401, 403, 404, 409, 422],
		logName
	});
	if (await isPromotedResponse(response)) {
		try {
			await c.env.apiDB
				.prepare(
					'UPDATE "Submissions" SET promotedAt = CURRENT_TIMESTAMP WHERE id IN (SELECT value FROM json_each(?1)) AND promotedAt IS NULL'
				)
				.bind(await idsOfSameLink(c.env.apiDB, id, row.url))
				.run();
		} catch {
			const logCollector = new LogCollector();
			logCollector.collectRequest(c);
			logCollector.add({ route: logName });
			logCollector.emitError({ event: "signed_out_queue.mark_failed", outcome: "error" });
		}
	}
	return response;
}

/**
 * Query (website#880): what the row's link is and what promoting it would do, from Azure's look-only
 * `POST StagedSubmissions/promote/preview` (RPP #2174). Nothing is written, here or there. A POST, as it can spend
 * platform lookups and a page scrape; it is made only for a curator, never when a link is submitted.
 */
export async function postSignedOutSubmissionPromotePreview(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: ["POST", "OPTIONS"], omitCacheControlHeader: true });
	c.header("Cache-Control", "no-store");
	const refused = refusal(c);
	if (refused) {
		return refused;
	}
	const id = positiveInteger(c.req.param("id") ?? "");
	if (id === undefined) {
		return c.json({ error: "id must be a submission id" }, 400);
	}
	let row: { url: string } | null;
	try {
		row = await c.env.apiDB.prepare('SELECT url FROM "Submissions" WHERE id = ?1').bind(id).first<{ url: string }>();
	} catch {
		return queueUnavailable(c, "signed_out_queue.read_failed");
	}
	if (!row) {
		return c.json({ error: "Unknown submission" }, 404);
	}
	return proxyToAzure(c, {
		permission: signedOutQueuePermission,
		endpoint: Endpoint.stagedSubmissions,
		method: "POST",
		pathSuffix: "/promote/preview",
		body: JSON.stringify({ url: row.url }),
		successStatuses: [200],
		forwardStatuses: [400, 401, 403, 404],
		logName
	});
}

/** Command: hide a link, every open copy, from the list. Rows are kept, and the first dismissal time stands. */
export async function postSignedOutSubmissionDismiss(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: ["POST", "OPTIONS"] });
	const refused = refusal(c);
	if (refused) {
		return refused;
	}
	const id = positiveInteger(c.req.param("id") ?? "");
	if (id === undefined) {
		return c.json({ error: "id must be a submission id" }, 400);
	}
	try {
		const row = await c.env.apiDB
			.prepare('SELECT url FROM "Submissions" WHERE id = ?1')
			.bind(id)
			.first<{ url: string }>();
		if (!row) {
			return c.json({ error: "Unknown submission" }, 404);
		}
		await c.env.apiDB
			.prepare(
				'UPDATE "Submissions" SET dismissedAt = CURRENT_TIMESTAMP WHERE id IN (SELECT value FROM json_each(?1)) AND dismissedAt IS NULL'
			)
			.bind(await idsOfSameLink(c.env.apiDB, id, row.url))
			.run();
	} catch {
		return queueUnavailable(c, "signed_out_queue.dismiss_failed");
	}
	return c.body(null, 202);
}
