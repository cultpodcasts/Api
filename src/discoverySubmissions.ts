import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyJsonCommandToAzure } from "./proxyJsonCommandToAzure";
import { proxyToAzure } from "./proxyToAzure";

/** RPP DiscoverySubmissionsController ViewRoles. */
export const discoverySubmissionViewPermissions = ["supervise", "admin", "curate:supervised"] as const;
/** RPP DiscoverySubmissionsController SuperviseRoles. */
export const discoverySupervisePermissions = ["supervise", "admin"] as const;

const forwardStatuses = [400, 401, 403, 404, 409, 500];
const logName = "secure-discovery-submissions-endpoint";

function idSuffix(c: Auth0ActionContext, action?: string): string {
	const id = encodeURIComponent(c.req.param("id") ?? "");
	return action ? `/${id}/${action}` : `/${id}`;
}

export async function getDiscoverySubmissions(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { omitCacheControlHeader: true, methods: ["GET", "OPTIONS"] });
	return proxyToAzure(c, {
		permission: discoverySubmissionViewPermissions,
		endpoint: Endpoint.discoverySubmissions,
		method: "GET",
		successStatuses: [200],
		forwardStatuses,
		logName
	});
}

export async function getDiscoverySubmission(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { omitCacheControlHeader: true, methods: ["GET", "OPTIONS"] });
	return proxyToAzure(c, {
		permission: discoverySubmissionViewPermissions,
		endpoint: Endpoint.discoverySubmissions,
		method: "GET",
		pathSuffix: idSuffix(c),
		successStatuses: [200],
		forwardStatuses,
		logName
	});
}

export async function putDiscoverySubmissionReview(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: ["PUT", "OPTIONS"] });
	return proxyJsonCommandToAzure(c, {
		permission: discoverySupervisePermissions,
		endpoint: Endpoint.discoverySubmissions,
		method: "PUT",
		pathSuffix: idSuffix(c, "review"),
		successStatuses: [202],
		forwardStatuses,
		logName
	}, "see the API schema", { requireBody: true });
}

/**
 * Command (supervise or admin): remove one advisory subject suggestion (RPP #1995 / #1984).
 * Azure answers an empty 202 (also when the suggestion is already absent); the client re-GETs the submission.
 */
export async function deleteDiscoverySubmissionSubjectSuggestion(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: ["DELETE", "OPTIONS"] });
	c.header("Cache-Control", "no-store");
	const suggestionId = encodeURIComponent(c.req.param("suggestionId") ?? "");
	return proxyToAzure(c, {
		permission: discoverySupervisePermissions,
		endpoint: Endpoint.discoverySubmissions,
		method: "DELETE",
		pathSuffix: `${idSuffix(c, "subject-suggestions")}/${suggestionId}`,
		successStatuses: [202],
		emptyAcknowledgement: true,
		forwardStatuses,
		logName
	});
}

/**
 * Apply and retry answer 202 once the ingest is queued (RPP #1415); a preflight decision, a no-op or release is 200.
 * The submission document is the job status: poll GET /discovery-submissions/{id} until it leaves Applying.
 */
const commandSuccessStatuses: Record<"apply" | "retry" | "release", number[]> = {
	apply: [200, 202],
	retry: [200, 202],
	release: [200]
};

async function postSubmissionCommand(
	c: Auth0ActionContext,
	action: "apply" | "retry" | "release"
): Promise<Response> {
	AddResponseHeaders(c, { methods: ["POST", "OPTIONS"] });
	return proxyJsonCommandToAzure(c, {
		permission: discoverySupervisePermissions,
		endpoint: Endpoint.discoverySubmissions,
		method: "POST",
		pathSuffix: idSuffix(c, action),
		successStatuses: commandSuccessStatuses[action],
		forwardStatuses,
		logName
	}, "see the API schema", { requireBody: true });
}

export const postDiscoverySubmissionApply = (c: Auth0ActionContext) => postSubmissionCommand(c, "apply");
export const postDiscoverySubmissionRetry = (c: Auth0ActionContext) => postSubmissionCommand(c, "retry");
export const postDiscoverySubmissionRelease = (c: Auth0ActionContext) => postSubmissionCommand(c, "release");

/** Admin only: manually set a submission's status (audited as a StateChanged history entry). */
export async function postDiscoverySubmissionState(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: ["POST", "OPTIONS"] });
	return proxyJsonCommandToAzure(c, {
		permission: "admin",
		endpoint: Endpoint.discoverySubmissions,
		method: "POST",
		pathSuffix: idSuffix(c, "state"),
		successStatuses: [200],
		forwardStatuses,
		logName
	}, "see the API schema", { requireBody: true });
}

/**
 * Admin only: queue every held submission to be turned into staged items (RPP #2253). No body. Azure answers 202 with
 * the counts `queued`, `notQueued` and `needsAttention`, or 404 with `submitStaging` off.
 */
export async function postDiscoverySubmissionsConvertToStaged(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: ["POST", "OPTIONS"] });
	return proxyToAzure(c, {
		permission: "admin",
		endpoint: Endpoint.discoverySubmissions,
		method: "POST",
		pathSuffix: "/convert-to-staged",
		successStatuses: [202],
		forwardStatuses,
		logName
	});
}

/** Admin only: release a report stuck in PendingSupervisor with no live submission. */
export async function postDiscoveryReportRelease(c: Auth0ActionContext): Promise<Response> {
	AddResponseHeaders(c, { methods: ["POST", "OPTIONS"] });
	return proxyJsonCommandToAzure(c, {
		permission: "admin",
		endpoint: Endpoint.discoveryReports,
		method: "POST",
		pathSuffix: `/${encodeURIComponent(c.req.param("id") ?? "")}/release`,
		successStatuses: [200],
		forwardStatuses,
		logName: "secure-discovery-reports-endpoint"
	}, "see the API schema", { requireBody: true });
}
