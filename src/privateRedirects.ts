/**
 * The website's redirect store, for the Azure Functions only (cultpodcasts/RedditPodcastPoster#2193). Azure used to
 * reach it through `api.cloudflare.com`, which sometimes blocked it.
 *
 * Locked down (Jon, 27 Dec 2026): the only credential is a Microsoft Entra app token from the Functions' managed
 * identity carrying `Redirects.ReadWrite`, checked on every call. No Auth0 token of any permission, no anonymous or
 * browser call. Refusals are logged. Two operations only, the two Azure's redirect service needs: read them all, and
 * write some. There is no delete.
 */
import type { Context } from "hono";
import { z } from "zod";
import type { Env } from "./Env";
import { authenticateEntraWriter } from "./entraWriterAuth";
import { ENTRA_REDIRECTS_ROLE } from "./entraWriterRoles";
import { LogCollector } from "./LogCollector";

export const PRIVATE_REDIRECTS_PATH = "/private/redirects";
export const MAX_REDIRECT_WRITES = 500;
/** KV's own limit on a key. */
const MAX_KEY_BYTES = 512;
const MAX_VALUE_CHARS = 1024;
/** The most keys one KV bulk read takes. */
const KV_BULK_READ = 100;

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
const text = z.string().min(1).refine((s) => !CONTROL.test(s), "control character");

export const redirectWriteSchema = z.strictObject({
	redirects: z
		.array(
			z.strictObject({
				key: text.refine(
					(s) => s !== "." && s !== ".." && new TextEncoder().encode(s).length <= MAX_KEY_BYTES,
					"not a key"
				),
				value: text.max(MAX_VALUE_CHARS)
			})
		)
		.min(1)
		.max(MAX_REDIRECT_WRITES)
		.refine((redirects) => new Set(redirects.map((r) => r.key)).size === redirects.length, "a key twice")
});

export async function privateRedirects(c: Context<{ Bindings: Env }>): Promise<Response> {
	const log = new LogCollector();
	log.collectRequest(c as any);
	log.add({ route: "privateRedirects" });
	const refuse = (status: 401 | 403 | 405, reason: string) => {
		log.addMessage(`reason=${reason} method=${c.req.method}`);
		log.emitError({ event: "redirects.refused", outcome: status === 401 ? "unauthorised" : "forbidden", status });
		return c.json({ error: status === 401 ? "Unauthorised" : status === 403 ? "Forbidden" : "Method not allowed" }, status);
	};

	// Only browsers send Origin, and no browser may call this.
	if (c.req.header("Origin") !== undefined) return refuse(403, "browser");
	const auth = await authenticateEntraWriter(c, ENTRA_REDIRECTS_ROLE);
	// authenticateEntraWriter logs why it refused a token from the tenant.
	if (auth instanceof Response) return refuse(auth.status === 403 ? 403 : 401, "entra_refused");
	// No Entra settings, no token, or a token from anyone else. Auth0 is never tried.
	if (auth !== "accepted") return refuse(401, "not_entra");

	const method = c.req.method;
	if (method !== "GET" && method !== "PUT") return refuse(405, "method");

	const store = c.env.redirects;
	if (!store) return fail(c, log, 503, "not_bound");
	return method === "GET" ? readAll(c, log, store) : write(c, log, store);
}

function fail(c: Context, log: LogCollector, status: 400 | 502 | 503, reason: string): Response {
	log.addMessage(`reason=${reason}`);
	log.emitError({ event: "redirects.failed", outcome: "error", status });
	return c.json({ error: status === 400 ? "Bad request" : "Redirect store unavailable" }, status);
}

/** Every redirect, or an error: never part of the list, which a caller could read as "no such redirect". */
async function readAll(c: Context, log: LogCollector, store: KVNamespace): Promise<Response> {
	const redirects: { key: string; value: string }[] = [];
	try {
		let cursor: string | undefined;
		do {
			const page = await store.list({ cursor });
			const names = page.keys.map((k) => k.name);
			for (let i = 0; i < names.length; i += KV_BULK_READ) {
				const batch = names.slice(i, i + KV_BULK_READ);
				const values = await store.get(batch);
				for (const key of batch) {
					const value = values.get(key);
					if (value === null || value === undefined) return fail(c, log, 502, "listed_key_without_value");
					redirects.push({ key, value });
				}
			}
			cursor = page.list_complete ? undefined : page.cursor;
		} while (cursor);
	} catch (e) {
		return fail(c, log, 502, `read ${e instanceof Error ? e.message : String(e)}`);
	}
	log.addMessage(`count=${redirects.length}`);
	log.emit({ event: "redirects.read", outcome: "success" });
	c.header("cache-control", "no-store");
	return c.json({ redirects });
}

async function write(c: Context, log: LogCollector, store: KVNamespace): Promise<Response> {
	const body = redirectWriteSchema.safeParse(await c.req.json().catch(() => undefined));
	if (!body.success) return fail(c, log, 400, "invalid_body");
	const { redirects } = body.data;
	try {
		for (const { key, value } of redirects) await store.put(key, value);
	} catch (e) {
		// Some may have been written; the caller treats the whole write as failed and may repeat it.
		return fail(c, log, 502, `write ${e instanceof Error ? e.message : String(e)}`);
	}
	log.addMessage(`count=${redirects.length} keys=${JSON.stringify(redirects.map((r) => r.key))}`);
	log.emit({ event: "redirects.written", outcome: "success" });
	return c.body(null, 202);
}
