import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { corsOptions } from "../src/corsOptions";
import { cors } from "hono/cors";
import { homepage } from "../src/homepage";
import { searchSuggestions } from "../src/searchSuggestions";
import { AddResponseHeaders } from "../src/AddResponseHeaders";

// Api #184: browsers kept a purged /search-suggestions and /homepage for up to 4h because the zone
// Browser Cache TTL raised max-age on edge HITs. These routes now always revalidate (no-cache) with
// the R2 object's httpEtag, so a conditional request is answered 304.

const ETAG = '"abc123"';
const BODY = '{"hello":"world"}';

function memoryCache() {
	const store = new Map<string, Response>();
	return {
		store,
		async match(request: RequestInfo | URL) {
			const key = request instanceof Request ? request.url : String(request);
			const cached = store.get(key);
			return cached ? cached.clone() : undefined;
		},
		async put(request: RequestInfo | URL, response: Response) {
			const key = request instanceof Request ? request.url : String(request);
			store.set(key, response.clone());
		}
	};
}

function makeApp(r2Key: string, found = true) {
	const get = vi.fn(async () =>
		found
			? { body: new Response(BODY).body, etag: "abc123", httpEtag: ETAG }
			: null
	);
	const app = new Hono<{ Bindings: any }>();
	app.use("/*", cors(corsOptions as any));
	app.get("/search-suggestions", (c) => searchSuggestions(c as any));
	app.get("/homepage", (c) => homepage(c as any));
	app.get("/other", (c) => {
		AddResponseHeaders(c, { cacheControlMaxAge: 600, etag: "x", methods: ["GET"] });
		return c.body("ok");
	});
	const env = { Content: { get }, stagingHostSuffix: "x.pages.dev" };
	return { app, env, get };
}

const routes: Array<[string, string, string]> = [
	["/search-suggestions", "search-suggestions", "X-Search-Suggestions-Cache"],
	["/homepage", "homepage", "X-Homepage-Cache"]
];

describe.each(routes)("%s revalidates (Api #184)", (path, r2Key, cacheHeader) => {
	let cache: ReturnType<typeof memoryCache>;
	beforeEach(() => {
		cache = memoryCache();
		vi.stubGlobal("caches", { default: cache });
	});
	afterEach(() => vi.unstubAllGlobals());

	it("MISS sends Cache-Control no-cache and the R2 httpEtag", async () => {
		const { app, env } = makeApp(r2Key);
		const res = await app.request(`https://api.test${path}`, {}, env);
		expect(res.status).toBe(200);
		expect(res.headers.get(cacheHeader)).toBe("MISS");
		expect(res.headers.get("Cache-Control")).toBe("no-cache");
		expect(res.headers.get("ETag")).toBe(ETAG);
		expect(await res.text()).toBe(BODY);
	});

	it("HIT sends Cache-Control no-cache and the same ETag", async () => {
		const { app, env } = makeApp(r2Key);
		await app.request(`https://api.test${path}`, {}, env);
		const res = await app.request(`https://api.test${path}`, {}, env);
		expect(res.status).toBe(200);
		expect(res.headers.get(cacheHeader)).toBe("HIT");
		expect(res.headers.get("Cache-Control")).toBe("no-cache");
		expect(res.headers.get("ETag")).toBe(ETAG);
		expect(await res.text()).toBe(BODY);
	});

	it("still stores a positive edge TTL in the Workers cache", async () => {
		const { app, env } = makeApp(r2Key);
		await app.request(`https://api.test${path}`, {}, env);
		const stored = cache.store.get(`https://api.test${path}`)!;
		expect(stored.headers.get("Cache-Control")).toMatch(/^max-age=\d+$/);
	});

	it.each(["MISS", "HIT"])("If-None-Match matching returns 304 without body on %s", async (phase) => {
		const { app, env } = makeApp(r2Key);
		if (phase === "HIT") await app.request(`https://api.test${path}`, {}, env);
		const res = await app.request(
			`https://api.test${path}`,
			{ headers: { "If-None-Match": ETAG, Origin: "https://cultpodcasts.com" } },
			env
		);
		expect(res.status).toBe(304);
		expect(await res.text()).toBe("");
		expect(res.headers.get("ETag")).toBe(ETAG);
		expect(res.headers.get("Cache-Control")).toBe("no-cache");
		expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://cultpodcasts.com");
	});

	it("matches weak validators and lists, and *", async () => {
		const { app, env } = makeApp(r2Key);
		for (const inm of [`W/${ETAG}`, `"zzz", ${ETAG}`, "*"]) {
			const res = await app.request(`https://api.test${path}`, { headers: { "If-None-Match": inm } }, env);
			expect(res.status, inm).toBe(304);
		}
	});

	it("non-matching If-None-Match returns 200 with the body", async () => {
		const { app, env } = makeApp(r2Key);
		const res = await app.request(`https://api.test${path}`, { headers: { "If-None-Match": '"old"' } }, env);
		expect(res.status).toBe(200);
		expect(await res.text()).toBe(BODY);
		expect(res.headers.get("ETag")).toBe(ETAG);
	});

	it("missing R2 object is still 404", async () => {
		const { app, env } = makeApp(r2Key, false);
		const res = await app.request(`https://api.test${path}`, {}, env);
		expect(res.status).toBe(404);
	});

	it("exposes etag to browsers via CORS", () => {
		expect(corsOptions.exposeHeaders.map((h) => h.toLowerCase())).toContain("etag");
	});
});

describe("other routes keep their Cache-Control", () => {
	it("AddResponseHeaders still emits max-age for a non-revalidated route", async () => {
		vi.stubGlobal("caches", { default: memoryCache() });
		const { app, env } = makeApp("x");
		const res = await app.request("https://api.test/other", {}, env);
		expect(res.headers.get("Cache-Control")).toBe("max-age=600");
		expect(res.headers.get("ETag")).toBe("x");
		vi.unstubAllGlobals();
	});
});
