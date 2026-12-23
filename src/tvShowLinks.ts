import { AddResponseHeaders } from "./AddResponseHeaders";
import { ActionContext } from "./ActionContext";
import { LogCollector } from "./LogCollector";
import { toRevalidatingResponse } from "./revalidatedR2Response";

/**
 * Public TV show watch links (RPP #1895) from R2 key `tvshow-links`, for the "Watch on ..." buttons on /tv/{name}.
 * Not edge-cached, so a publish needs no purge; clients revalidate with the R2 ETag.
 */
export async function tvShowLinks(c: ActionContext): Promise<Response> {
	const logCollector = new LogCollector();
	logCollector.collectRequest(c);
	logCollector.add({ route: "tvShowLinks" });

	let object: R2ObjectBody | null = null;
	try {
		object = await c.env.Content.get("tvshow-links");
	} catch {
		logCollector.add({ event: "tvshow_links.r2_error" });
	}
	if (object === null) {
		logCollector.emitError({ event: "tvshow_links.not_found", outcome: "not_found" });
		return c.notFound();
	}
	AddResponseHeaders(c, { omitCacheControlHeader: true, etag: object.httpEtag, methods: ["GET", "OPTIONS"] });
	c.header("Content-Type", "application/json");
	logCollector.emit({ event: "tvshow_links.r2_hit", outcome: "success" });

	return toRevalidatingResponse(c, new Response(object.body, { status: 200, headers: new Headers(c.res.headers) }));
}
