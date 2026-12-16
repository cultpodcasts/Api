import { Context } from "hono";

/**
 * Api #184: /search-suggestions and /homepage are R2 objects that change on publish. The edge copy keeps a
 * positive max-age (so the Workers cache holds it), but the response a browser or proxy receives is always
 * `Cache-Control: no-cache` with the R2 object's `httpEtag`, so it revalidates and a conditional request
 * is answered 304. The zone's Browser Cache TTL does not raise a no-cache response, so a purge reaches
 * visitors on their next request instead of up to 4 h later.
 */
export const REVALIDATE_CACHE_CONTROL = "no-cache";

/** True when an `If-None-Match` header (list, weak validators, or `*`) matches the entity tag. */
export function ifNoneMatchMatches(ifNoneMatch: string | null | undefined, etag: string | null | undefined): boolean {
	if (!ifNoneMatch || !etag) {
		return false;
	}
	const strip = (tag: string) => tag.trim().replace(/^W\//i, "");
	const current = strip(etag);
	return ifNoneMatch
		.split(",")
		.map((candidate) => candidate.trim())
		.some((candidate) => candidate === "*" || strip(candidate) === current);
}

/**
 * Turns the stored (edge-cacheable) response into what the client receives: `no-cache`, the ETag, and a 304
 * with no body when the request's `If-None-Match` matches.
 */
export function toRevalidatingResponse(c: Context<any>, stored: Response): Response {
	const headers = new Headers(stored.headers);
	headers.set("Cache-Control", REVALIDATE_CACHE_CONTROL);
	// Hono merges headers set with c.header over a returned Response, so set them on the context too.
	c.header("Cache-Control", REVALIDATE_CACHE_CONTROL);
	if (stored.status === 200 && ifNoneMatchMatches(c.req.header("If-None-Match"), headers.get("ETag"))) {
		for (const name of ["Content-Type", "Content-Length", "Content-Encoding"]) {
			headers.delete(name);
			c.header(name, undefined);
		}
		return new Response(null, { status: 304, headers });
	}
	return new Response(stored.body, { status: stored.status, headers });
}
