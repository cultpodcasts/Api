import { Auth0ActionContext } from "./Auth0ActionContext";
import { Auth0JwtPayload } from "./Auth0JwtPayload";
import { buildFetchHeaders } from "./buildFetchHeaders";
import { Endpoint } from "./Endpoint";
import { getEndpoint } from "./endpoints";
import { hasPermission } from "./hasPermission";
import { LogCollector } from "./LogCollector";

/** Upstream result before this proxy rewrites non-forwarded statuses to Worker 500. */
export type AzureProxyAttempt = {
	/** HTTP status from `fetch`. Absent when `fetch` threw. */
	upstreamStatus?: number;
	/** True when `fetch` threw before an HTTP response. */
	fetchThrew: boolean;
	/**
	 * True when the status is in `forwardRetryableJsonStatuses` and the body is a small JSON object
	 * with `retryable === true`: the backend itself refused and said to retry. The proxy forwards
	 * it, so a caller must not treat it as a bare gateway failure.
	 */
	retryableRefusal?: boolean;
};

/** Largest upstream body read to decide whether a status is a retryable refusal. */
export const MAX_RETRYABLE_REFUSAL_BODY_BYTES = 16 * 1024;

/**
 * Reads at most `maxBytes` of the body. Returns null when it is larger, unreadable, or empty;
 * never throws.
 */
async function readBoundedText(resp: Response, maxBytes: number): Promise<string | null> {
	try {
		const declared = Number(resp.headers.get("content-length"));
		if (Number.isFinite(declared) && declared > maxBytes) {
			await resp.body?.cancel();
			return null;
		}
		if (!resp.body) {
			return null;
		}
		const reader = resp.body.getReader();
		const chunks: Uint8Array[] = [];
		let total = 0;
		for (;;) {
			const { done, value } = await reader.read();
			if (done) {
				break;
			}
			total += value.byteLength;
			if (total > maxBytes) {
				await reader.cancel();
				return null;
			}
			chunks.push(value);
		}
		if (total === 0) {
			return null;
		}
		const all = new Uint8Array(total);
		let offset = 0;
		for (const chunk of chunks) {
			all.set(chunk, offset);
			offset += chunk.byteLength;
		}
		return new TextDecoder().decode(all);
	} catch {
		return null;
	}
}

/** True only for a JSON object whose `retryable` is the boolean `true`. Never throws. */
function isRetryableRefusalBody(text: string): boolean {
	try {
		const parsed: unknown = JSON.parse(text);
		return (
			parsed !== null &&
			typeof parsed === "object" &&
			!Array.isArray(parsed) &&
			(parsed as { retryable?: unknown }).retryable === true
		);
	} catch {
		return false;
	}
}

export type ProxyToAzureOptions = {
	/** Required permission, or a list where any one suffices. Omit to allow any authenticated principal. */
	permission?: string | readonly string[];
	endpoint: Endpoint;
	method: "GET" | "POST" | "PUT" | "DELETE" | "PATCH";
	/** Appended to the endpoint base URL (e.g. `/${id}`). */
	pathSuffix?: string;
	/** Status codes that are returned to the client as-is (body forwarded). */
	forwardStatuses?: number[];
	/**
	 * Status codes forwarded (status + body unchanged) only when the upstream body is a small
	 * JSON object with `retryable === true` (only the boolean is trusted). Any other body at
	 * that status (HTML, empty, non-JSON, `retryable` false/missing/non-boolean, oversized)
	 * is not forwarded and follows the normal Worker 500 mapping.
	 */
	forwardRetryableJsonStatuses?: number[];
	/** Status codes treated as success (default: [200]). */
	successStatuses?: number[];
	/**
	 * Command acknowledgement. A success status is returned as 202 with an empty body.
	 * The upstream resource is not forwarded.
	 */
	emptyAcknowledgement?: boolean;
	/** If true, any non-success status is forwarded (body + status) instead of Worker 500. */
	passthroughOtherStatuses?: boolean;
	body?: string;
	appendRequestSearch?: boolean;
	/** Client request headers to forward to Azure when present (opt-in; only Authorization is sent otherwise), e.g. `If-Match`. */
	forwardRequestHeaders?: readonly string[];
	/** Upstream response headers to copy onto a success response when present (opt-in), e.g. `ETag`. */
	forwardResponseHeaders?: readonly string[];
	logName: string;
	/**
	 * Raw upstream result, invoked before success / forward / Worker-500 mapping.
	 * Not invoked when the call is denied before `fetch`.
	 * A thrown `fetch` is `{ fetchThrew: true }` with no status — that is not an upstream HTTP 500.
	 */
	observeAttempt?: (attempt: AzureProxyAttempt) => void;
};

/** proxyToAzure's gate: an authenticated principal holding `permission` (or any one of a list; none required when omitted). */
export function isPermittedForAzureProxy(
	auth0Payload: Auth0JwtPayload | null | undefined,
	permission: ProxyToAzureOptions["permission"]
): boolean {
	return (
		auth0Payload != null &&
		(permission == null ||
			(typeof permission === "string"
				? hasPermission(auth0Payload, permission)
				: permission.some((p) => hasPermission(auth0Payload, p))))
	);
}

/**
 * Shared Azure Functions proxy: auth/permission gate + fetch + status mapping.
 * Success and `forwardStatuses` passthrough; other non-success become Worker 500
 * unless `passthroughOtherStatuses` is set.
 */
export async function proxyToAzure(
	c: Auth0ActionContext,
	opts: ProxyToAzureOptions
): Promise<Response> {
	const auth0Payload: Auth0JwtPayload = c.var.auth0("payload");
	const logCollector = new LogCollector();
	logCollector.collectRequest(c);
	logCollector.add({ route: opts.logName });

	const successStatuses = opts.successStatuses ?? [200];
	const forwardStatuses = opts.forwardStatuses ?? [];
	const forwardRetryableJsonStatuses = opts.forwardRetryableJsonStatuses ?? [];

	const permitted = isPermittedForAzureProxy(auth0Payload, opts.permission);

	try {
		if (permitted) {
			let url = getEndpoint(opts.endpoint, c.env);
			if (opts.pathSuffix) {
				const base = url.toString().replace(/\/$/, "");
				const suffix = opts.pathSuffix.startsWith("/")
					? opts.pathSuffix
					: `/${opts.pathSuffix}`;
				url = new URL(`${base}${suffix}`);
			}
			if (opts.appendRequestSearch) {
				const reqUrl = new URL(c.req.url);
				if (reqUrl.search) {
					url = new URL(url.toString() + reqUrl.search);
				}
			}

			const init: RequestInit = {
				headers: buildFetchHeaders(c.req, url, opts.forwardRequestHeaders),
				method: opts.method
			};
			if (opts.body !== undefined) {
				init.body = opts.body;
			}

			let resp: Response;
			try {
				resp = await fetch(url, init);
			} catch {
				opts.observeAttempt?.({ fetchThrew: true });
				logCollector.emitError({
					event: "proxy.exception",
					outcome: "error"
				});
				return c.json({ error: "An error occurred" }, 500);
			}
			let retryableRefusalBody: string | null = null;
			// A status already in successStatuses / forwardStatuses keeps that behaviour and its
			// untouched stream: the retryable-refusal read is never applied to it.
			if (
				forwardRetryableJsonStatuses.includes(resp.status) &&
				!successStatuses.includes(resp.status) &&
				!forwardStatuses.includes(resp.status)
			) {
				const text = await readBoundedText(resp, MAX_RETRYABLE_REFUSAL_BODY_BYTES);
				if (text !== null && isRetryableRefusalBody(text)) {
					retryableRefusalBody = text;
				}
			}
			opts.observeAttempt?.({
				fetchThrew: false,
				upstreamStatus: resp.status,
				...(retryableRefusalBody !== null ? { retryableRefusal: true } : {})
			});
			logCollector.add({ status: resp.status });

			if (successStatuses.includes(resp.status)) {
				logCollector.emit({
					event: "proxy.success",
					outcome: "success"
				});
				if (opts.emptyAcknowledgement) {
					return c.newResponse(null, 202);
				}
				for (const name of opts.forwardResponseHeaders ?? []) {
					const value = resp.headers.get(name);
					if (value) {
						c.header(name, value);
					}
				}
				return c.newResponse(resp.body, resp.status as Parameters<typeof c.newResponse>[1]);
			}

			if (forwardStatuses.includes(resp.status)) {
				logCollector.emit({
					event: "proxy.forwarded",
					outcome: "passthrough"
				});
				return c.newResponse(resp.body, resp.status as Parameters<typeof c.newResponse>[1]);
			}

			if (retryableRefusalBody !== null) {
				logCollector.emit({
					event: "proxy.forwarded_retryable",
					outcome: "passthrough"
				});
				return new Response(retryableRefusalBody, {
					status: resp.status,
					// The body was validated as a JSON object, so label it so; never echo the upstream header.
					headers: { "Content-Type": "application/json" }
				});
			}

			if (opts.passthroughOtherStatuses) {
				logCollector.emit({
					event: "proxy.passthrough",
					outcome: "passthrough"
				});
				return c.newResponse(resp.body, resp.status as Parameters<typeof c.newResponse>[1]);
			}

			logCollector.emitError({
				event: "proxy.upstream_error",
				outcome: "error"
			});
			return c.json({ error: "Error" }, 500);
		}
	} catch {
		logCollector.emitError({
			event: "proxy.exception",
			outcome: "error"
		});
		return c.json({ error: "An error occurred" }, 500);
	}

	if (!auth0Payload) {
		logCollector.emitError({
			event: "proxy.unauthorised",
			outcome: "unauthorised"
		});
		return c.json({ error: "Unauthorised" }, 401);
	}

	logCollector.emitError({
		event: "proxy.forbidden",
		outcome: "forbidden"
	});
	return c.json({ error: "Forbidden" }, 403);
}
