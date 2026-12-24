import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Auth0JwtPayload } from "./Auth0JwtPayload";
import { Endpoint } from "./Endpoint";
import { LogCollector } from "./LogCollector";
import { isPermittedForAzureProxy, proxyToAzure } from "./proxyToAzure";

/**
 * The signed-out submit queue (D1 `apiDB` table `Submissions`) and its promotion to a staged submission
 * (cultpodcasts/Api#353). Azure `POST StagedSubmissions/promote` (RPP #2019) owns the staging rules and the
 * `submitStaging:Enabled` flag (off: 404). The Worker sends only the row's `url`, and marks the row on a 200.
 * The submitter's IP address, country and user agent never leave D1.
 *
 * `promotedAt` (migrations/0002) is read and written with plain SQL, not Prisma: see that migration.
 */

export const signedOutQueuePermission = "curate";
const DEFAULT_LIMIT = 100;
export const SIGNED_OUT_QUEUE_MAX_LIMIT = 200;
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

/** D1 failed (including `promotedAt` not yet migrated): nothing was sent anywhere, so the caller may retry. */
function queueUnavailable(c: Auth0ActionContext, event: string): Response {
	const logCollector = new LogCollector();
	logCollector.collectRequest(c);
	logCollector.add({ route: logName });
	logCollector.emitError({ event, outcome: "error" });
	return c.json({ error: "The submission queue is unavailable" }, 503);
}

/** Query: the rows not yet promoted, newest first. */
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
	let rows: { id: number; url: string; createdAt: string | number }[];
	try {
		({ results: rows } = await c.env.apiDB
			.prepare(
				'SELECT id, url, createdAt FROM "Submissions" WHERE promotedAt IS NULL AND (?1 IS NULL OR id < ?1) ORDER BY id DESC LIMIT ?2'
			)
			.bind(before, limit + 1)
			.all<{ id: number; url: string; createdAt: string | number }>());
	} catch {
		return queueUnavailable(c, "signed_out_queue.list_failed");
	}
	return c.json({
		submissions: rows.slice(0, limit).map((row) => ({ id: row.id, url: row.url, createdAt: utcIso(row.createdAt) })),
		hasMore: rows.length > limit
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
 * Command: stage one queued URL. A promoted row is not sent again. Azure is idempotent, so a row left unmarked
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
				.prepare('UPDATE "Submissions" SET promotedAt = CURRENT_TIMESTAMP WHERE id = ?1 AND promotedAt IS NULL')
				.bind(id)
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
