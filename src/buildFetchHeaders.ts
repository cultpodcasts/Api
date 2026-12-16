import { HonoRequest } from "hono";

/**
 * Headers for the Azure call. Only Authorization is forwarded unless the caller opts in with `forwardRequestHeaders`
 * (names of client headers to pass on when present, e.g. `If-Match`); no existing proxy opts in.
 */
export function buildFetchHeaders(
	request: HonoRequest,
	downstream: URL,
	forwardRequestHeaders: readonly string[] = []
): HeadersInit {
	const auth = request.header("Authorization");
	if (!auth) {
		throw new Error("Missing auth-header");
	}
	const forwarded: Record<string, string> = {};
	for (const name of forwardRequestHeaders) {
		const value = request.header(name);
		if (value) {
			forwarded[name] = value;
		}
	}
	return {
		...forwarded,
		'Accept': "*/*",
		'Authorization': auth,
		"Content-type": "application/json",
		"Cache-Control": "no-cache",
		"User-Agent": "cult-podcasts-api",
		"Host": downstream.host
	};
}
