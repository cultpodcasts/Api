import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyJsonCommandToAzure } from "./proxyJsonCommandToAzure";
import { proxyToAzure } from "./proxyToAzure";

/**
 * Staged submits (cultpodcasts/Api#351, RPP #1211). Thin proxies to RPP StagedSubmissionsController; the Azure side owns
 * the `submitStaging:Enabled` flag (off: every route answers 404 before auth), the subject rules (a submitter reads and
 * discards only their own item, another's is 404; a submitter's list is always their own) and the supervisor rule
 * (a `curate:supervised` caller is never a supervisor). The Worker only gates on the scopes below, so it never
 * contradicts Azure.
 */

/** RPP StagedSubmissionsController ReadScopes: list and GET by id (a submitter reads only their own). */
export const stagedSubmissionReadPermissions = ["curate", "curate:supervised", "submit", "supervise"] as const;
/** RPP CommitScopes. A `curate:supervised`-only commit becomes AwaitingSupervisorReview, decided by Azure. */
export const stagedSubmissionCommitPermissions = ["curate", "curate:supervised"] as const;
/** RPP DiscardScopes: a curator any item, a submitter their own. */
export const stagedSubmissionDiscardPermissions = ["curate", "curate:supervised", "submit"] as const;
/** RPP SupervisorScopes (approve, return): supervise or admin, never `curate:supervised` (Azure decides that). */
export const stagedSubmissionSupervisePermissions = ["supervise", "admin"] as const;
/** RPP commit-high-confidence: full curators only. */
export const stagedSubmissionBulkCommitPermissions = ["curate"] as const;

const forwardStatuses = [400, 401, 403, 404, 409, 412, 422, 428, 500];
const logName = "secure-staged-submissions-endpoint";
/** The write routes validate the item's ETag from If-Match (428 without it, 412 when stale). */
const ifMatch = ["If-Match"] as const;

function idSuffix(c: Auth0ActionContext, action?: string): string {
	const id = encodeURIComponent(c.req.param("id") ?? "");
	return action ? `/${id}/${action}` : `/${id}`;
}

export async function getStagedSubmissions(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { omitCacheControlHeader: true, methods: ["GET", "OPTIONS"] });
	return proxyToAzure(c, {
		permission: stagedSubmissionReadPermissions,
		endpoint: Endpoint.stagedSubmissions,
		method: "GET",
		appendRequestSearch: true,
		successStatuses: [200],
		forwardStatuses,
		logName
	});
}

export async function getStagedSubmission(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { omitCacheControlHeader: true, methods: ["GET", "OPTIONS"] });
	return proxyToAzure(c, {
		permission: stagedSubmissionReadPermissions,
		endpoint: Endpoint.stagedSubmissions,
		method: "GET",
		pathSuffix: idSuffix(c),
		successStatuses: [200],
		forwardStatuses,
		// Azure also sets the ETag header (same value as the body's `etag`).
		forwardResponseHeaders: ["ETag"],
		logName
	});
}

export async function postStagedSubmissionCommit(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: ["POST", "OPTIONS"] });
	return proxyJsonCommandToAzure(
		c,
		{
			permission: stagedSubmissionCommitPermissions,
			endpoint: Endpoint.stagedSubmissions,
			method: "POST",
			pathSuffix: idSuffix(c, "commit"),
			successStatuses: [202],
			forwardStatuses,
			forwardRequestHeaders: ifMatch,
			logName
		},
		"kind, parent? (omit for a Film), edits?, languageDecision?, identityDecision?"
	);
}

/**
 * Replaces the curator's choices for the episode a staged item creates (RPP #2253). A command: an empty 202. A body is
 * required, because Azure replaces the whole set and `{}` clears it. Does not depend on `submitStaging:Enabled`.
 */
export async function putStagedSubmissionChoices(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: ["PUT", "OPTIONS"] });
	return proxyJsonCommandToAzure(
		c,
		{
			permission: stagedSubmissionCommitPermissions,
			endpoint: Endpoint.stagedSubmissions,
			method: "PUT",
			pathSuffix: idSuffix(c, "choices"),
			successStatuses: [202],
			emptyAcknowledgement: true,
			forwardStatuses,
			forwardRequestHeaders: ifMatch,
			logName
		},
		"keepAsPodcast?, addSubjects?, removeSubjects?, searchTerms?, language?",
		{ requireBody: true }
	);
}

export async function postStagedSubmissionDiscard(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: ["POST", "OPTIONS"] });
	return proxyJsonCommandToAzure(
		c,
		{
			permission: stagedSubmissionDiscardPermissions,
			endpoint: Endpoint.stagedSubmissions,
			method: "POST",
			pathSuffix: idSuffix(c, "discard"),
			successStatuses: [202],
			// A command acknowledgement: an empty 202, never an upstream body.
			emptyAcknowledgement: true,
			forwardStatuses,
			logName
		},
		"reason?"
	);
}

export async function postStagedSubmissionApprove(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: ["POST", "OPTIONS"] });
	return proxyToAzure(c, {
		permission: stagedSubmissionSupervisePermissions,
		endpoint: Endpoint.stagedSubmissions,
		method: "POST",
		pathSuffix: idSuffix(c, "approve"),
		successStatuses: [202],
		forwardStatuses,
		forwardRequestHeaders: ifMatch,
		logName
	});
}

export async function postStagedSubmissionReturn(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: ["POST", "OPTIONS"] });
	return proxyJsonCommandToAzure(
		c,
		{
			permission: stagedSubmissionSupervisePermissions,
			endpoint: Endpoint.stagedSubmissions,
			method: "POST",
			pathSuffix: idSuffix(c, "return"),
			successStatuses: [202],
			forwardStatuses,
			forwardRequestHeaders: ifMatch,
			logName
		},
		"reason"
	);
}

/** "Add all high-confidence" (RPP #1686): commits every staged Discovery item with a High-confidence guess. No body. */
export async function postStagedSubmissionsCommitHighConfidence(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: ["POST", "OPTIONS"] });
	return proxyToAzure(c, {
		permission: stagedSubmissionBulkCommitPermissions,
		endpoint: Endpoint.stagedSubmissions,
		method: "POST",
		pathSuffix: "/commit-high-confidence",
		successStatuses: [200],
		forwardStatuses,
		logName
	});
}
