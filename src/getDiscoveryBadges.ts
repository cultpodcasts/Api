import { z } from "zod";
import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Auth0JwtPayload } from "./Auth0JwtPayload";
import { hasPermission } from "./hasPermission";
import { LogCollector } from "./LogCollector";

/**
 * Toolbar Discovery badge counts (Api#576), served from the two R2 objects the Functions publish (RPP #2261;
 * format: RPP docs/discovery-curation-api.md). Never calls Azure. Only the caller's own numbers leave the Worker:
 * never the stored object or its subject hashes, in a response or a log.
 *
 * The same read serves the pending staged submissions count (Api#617), from a third object (RPP #2331).
 */
export const DISCOVERY_SUBMISSION_BADGES_KEY = "discovery-submission-badges";
export const DISCOVERY_HOLD_BADGES_KEY = "discovery-hold-badges";
export const PENDING_SUBMISSION_BADGES_KEY = "pending-submission-badges";

const submissionBadgesSchema = z.object({
	version: z.literal(1),
	entries: z.array(
		z.object({
			submitter: z.string(),
			supervisors: z.array(z.string()).optional(),
			count: z.number().int().nonnegative()
		})
	)
});

const expiriesSchema = z.array(z.string().refine((value) => !Number.isNaN(Date.parse(value))));

const holdBadgesSchema = z.object({
	version: z.literal(1),
	expiresAt: expiriesSchema
});

const pendingStagedBadgesSchema = z.object({
	version: z.literal(1),
	staged: expiriesSchema,
	awaitingSupervisorReview: expiriesSchema
});

/** Lower-case hex SHA-256 of the UTF-8 Auth0 `sub`, as the publisher hashes it. */
async function hashSubject(subject: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(subject));
	return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * The published object, or null (unknown) when it is unreadable or a format this Worker does not know. A missing
 * object is `whenMissing`, unknown unless the caller says otherwise.
 */
async function readBadges<T>(
	bucket: R2Bucket,
	key: string,
	schema: z.ZodType<T>,
	logCollector: LogCollector,
	whenMissing: T | null = null
): Promise<T | null> {
	try {
		const object = await bucket.get(key);
		if (object === null) {
			logCollector.addMessage(`discovery_badges.missing ${key}`);
			return whenMissing;
		}
		const parsed = schema.safeParse(await object.json());
		if (parsed.success) {
			return parsed.data;
		}
		logCollector.addMessage(`discovery_badges.unrecognised ${key}`);
	} catch {
		logCollector.addMessage(`discovery_badges.r2_error ${key}`);
	}
	return null;
}

/** DiscoverySubmissionRules.CanReview (RPP), applied to the published entries. */
async function pendingSubmissions(
	c: Auth0ActionContext,
	isAdmin: boolean,
	subject: string | undefined,
	logCollector: LogCollector
): Promise<number | null> {
	const badges = await readBadges(c.env.Content, DISCOVERY_SUBMISSION_BADGES_KEY, submissionBadgesSchema, logCollector);
	// A supervisor without a subject could not be told apart from a submitter.
	if (badges === null || (!isAdmin && !subject)) {
		return null;
	}
	const me = isAdmin ? "" : await hashSubject(subject!);
	return badges.entries
		.filter((entry) =>
			isAdmin ||
			(entry.submitter !== me && (!entry.supervisors?.length || entry.supervisors.includes(me))))
		.reduce((sum, entry) => sum + entry.count, 0);
}

/** Holds and staged items expire with no write, so only expiry times later than now count. */
function countLaterThanNow(expiries: string[]): number {
	const now = Date.now();
	return expiries.filter((expiry) => Date.parse(expiry) > now).length;
}

async function openHolds(c: Auth0ActionContext, logCollector: LogCollector): Promise<number | null> {
	const badges = await readBadges(c.env.Content, DISCOVERY_HOLD_BADGES_KEY, holdBadgesSchema, logCollector);
	return badges === null ? null : countLaterThanNow(badges.expiresAt);
}

/** Both states summed. Nothing published yet is zero, so this Worker can go out before the publisher. */
async function pendingStaged(c: Auth0ActionContext, logCollector: LogCollector): Promise<number | null> {
	const badges = await readBadges(
		c.env.Content,
		PENDING_SUBMISSION_BADGES_KEY,
		pendingStagedBadgesSchema,
		logCollector,
		{ version: 1, staged: [], awaitingSupervisorReview: [] });
	return badges === null ? null : countLaterThanNow([...badges.staged, ...badges.awaitingSupervisorReview]);
}

/**
 * Query. A number is the caller's count, null means unknown, and a count the caller has no badge for is omitted:
 * `openHolds` needs `curate`; `pendingSubmissions` needs `admin` or `supervise` without `curate:supervised`;
 * `pendingStagedSubmissions` needs `curate`, `supervise` or `admin` without `curate:supervised`, as those callers
 * read every staged item.
 */
export async function getDiscoveryBadges(c: Auth0ActionContext): Promise<Response> {
	const payload: Auth0JwtPayload = c.var.auth0("payload");
	const logCollector = new LogCollector();
	logCollector.collectRequest(c);
	logCollector.add({ route: "getDiscoveryBadges" });
	AddResponseHeaders(c, { omitCacheControlHeader: true, methods: ["GET", "OPTIONS"] });
	c.header("Cache-Control", "no-store");

	if (!payload) {
		logCollector.emitError({ event: "discovery_badges.unauthorised", outcome: "unauthorised" });
		return c.json({ error: "Unauthorised" }, 401);
	}
	const supervised = hasPermission(payload, "curate:supervised");
	const isAdmin = !supervised && hasPermission(payload, "admin");
	const reviews = isAdmin || (!supervised && hasPermission(payload, "supervise"));
	const curates = hasPermission(payload, "curate");
	const readsEveryStagedItem = !supervised && (curates || reviews);
	if (!reviews && !curates) {
		logCollector.emitError({ event: "discovery_badges.forbidden", outcome: "forbidden" });
		return c.json({ error: "Forbidden" }, 403);
	}

	const [submissions, holds, staged] = await Promise.all([
		reviews ? pendingSubmissions(c, isAdmin, payload.sub, logCollector) : undefined,
		curates ? openHolds(c, logCollector) : undefined,
		readsEveryStagedItem ? pendingStaged(c, logCollector) : undefined
	]);
	logCollector.emit({ event: "discovery_badges.ok", outcome: "success" });
	// JSON drops undefined members: a badge the caller does not have is omitted.
	return c.json({ pendingSubmissions: submissions, openHolds: holds, pendingStagedSubmissions: staged });
}
