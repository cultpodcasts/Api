import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { tvShowChangeRequestSchema, tvShowDtoSchema, tvShowLinksResponseSchema } from "../src/openapiSchemas";
import { tvShowLinks } from "../src/tvShowLinks";

// RPP #1895: the public TV show page reads watch links from R2, without signing in.

const ETAG = '"abc123"';
const BODY = JSON.stringify({ shows: [{ name: "Invented Docuseries", urls: { netflix: "https://www.netflix.com/title/81000001" } }] });

function makeApp(found = true) {
	const get = vi.fn(async () => (found ? { body: new Response(BODY).body, httpEtag: ETAG } : null));
	const app = new Hono<{ Bindings: any }>();
	app.get("/tvshow-links", (c) => tvShowLinks(c as any));
	return { app, env: { Content: { get }, stagingHostSuffix: "x.pages.dev" }, get };
}

describe("GET /tvshow-links", () => {
	it("serves the R2 object to an anonymous caller with no-cache and the ETag", async () => {
		const { app, env, get } = makeApp();
		const res = await app.request("https://api.test/tvshow-links", {}, env);
		expect(res.status).toBe(200);
		expect(get).toHaveBeenCalledWith("tvshow-links");
		expect(res.headers.get("Cache-Control")).toBe("no-cache");
		expect(res.headers.get("ETag")).toBe(ETAG);
		expect(tvShowLinksResponseSchema.parse(await res.json()).shows).toHaveLength(1);
	});

	it("answers a matching If-None-Match with 304", async () => {
		const { app, env } = makeApp();
		const res = await app.request("https://api.test/tvshow-links", { headers: { "If-None-Match": ETAG } }, env);
		expect(res.status).toBe(304);
	});

	it("is 404 before the first publish", async () => {
		const { app, env } = makeApp(false);
		const res = await app.request("https://api.test/tvshow-links", {}, env);
		expect(res.status).toBe(404);
	});
});

describe("TV show services OpenAPI", () => {
	it("keeps services on the PATCH body and the curator GET", () => {
		const services = { netflix: { url: "https://www.netflix.com/title/81000001" } };
		expect(tvShowChangeRequestSchema.parse({ services }).services).toEqual(services);
		const dto = tvShowDtoSchema.parse({ id: "00112233-4455-4677-8899-aabbccddeeff", name: "Invented", services });
		expect(dto.services?.netflix).toBeDefined();
	});
});
