import { afterEach, describe, expect, it, vi } from "vitest";
import { catalogueIdentityLookup } from "../src/catalogueIdentityLookup";
import { appWithPermissions, authJsonHeaders, testEnv } from "./honoTestApp";

describe("POST /catalogue/identity/lookup", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("forwards a 200 matched body to Azure with curate", async () => {
		const payload = {
			status: "Matched",
			ids: { imdbId: "tt0000001", tmdbId: 42, tvdbId: null }
		};
		const fetchMock = vi.fn(async () => new Response(JSON.stringify(payload), { status: 200 }));
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/catalogue/identity/lookup", "post", catalogueIdentityLookup, ["curate"]);
		const resp = await app.request(
			"/catalogue/identity/lookup",
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({ kind: "Film", title: "Synthetic Title", year: 2020 })
			},
			testEnv()
		);

		expect(resp.status).toBe(200);
		expect(await resp.json()).toEqual(payload);
		expect(fetchMock).toHaveBeenCalledOnce();
		const [url, init] = fetchMock.mock.calls[0] as [RequestInfo | URL, RequestInit];
		expect(String(url)).toContain("/api/catalogue/identity/lookup");
		expect(init.method).toBe("POST");
		expect(JSON.parse(String(init.body))).toEqual({
			kind: "Film",
			title: "Synthetic Title",
			year: 2020
		});
	});

	it("forwards a 200 Ambiguous body with candidate shape unchanged", async () => {
		const payload = {
			status: "Ambiguous",
			identityDecision: {
				target: "Film",
				query: "Synthetic Title",
				candidates: [
					{
						key: "tmdb:42",
						title: "Synthetic Title",
						year: 2020,
						kind: "Film",
						source: "tmdb",
						tmdbId: 42,
						tvdbId: null,
						pageUrl: "https://www.themoviedb.org/movie/42",
						thumbnailUrl: "https://image.tmdb.org/t/p/w185/synthetic.jpg",
						description: "Synthetic overview"
					}
				]
			}
		};
		const fetchMock = vi.fn(async () => new Response(JSON.stringify(payload), { status: 200 }));
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/catalogue/identity/lookup", "post", catalogueIdentityLookup, ["curate"]);
		const resp = await app.request(
			"/catalogue/identity/lookup",
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({ kind: "Film", title: "Synthetic Title", year: 2020 })
			},
			testEnv()
		);

		expect(resp.status).toBe(200);
		expect(await resp.json()).toEqual(payload);
		expect(fetchMock).toHaveBeenCalledOnce();
	});

	it("forwards identityDecision=select with selectedIdentityKey to Azure", async () => {
		const payload = {
			status: "Matched",
			ids: { imdbId: "tt0000001", tmdbId: 42, tvdbId: null }
		};
		const fetchMock = vi.fn(async () => new Response(JSON.stringify(payload), { status: 200 }));
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/catalogue/identity/lookup", "post", catalogueIdentityLookup, ["curate"]);
		const requestBody = {
			kind: "Film",
			title: "Synthetic Title",
			year: 2020,
			identityDecision: "select",
			selectedIdentityKey: "tmdb:42"
		};
		const resp = await app.request(
			"/catalogue/identity/lookup",
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify(requestBody)
			},
			testEnv()
		);

		expect(resp.status).toBe(200);
		expect(await resp.json()).toEqual(payload);
		const [, init] = fetchMock.mock.calls[0] as [RequestInfo | URL, RequestInit];
		expect(JSON.parse(String(init.body))).toEqual(requestBody);
	});

	it("forwards Azure 400", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => new Response(JSON.stringify({ error: "bad" }), { status: 400 }))
		);
		const app = appWithPermissions("/catalogue/identity/lookup", "post", catalogueIdentityLookup, ["curate"]);
		const resp = await app.request(
			"/catalogue/identity/lookup",
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({ kind: "Film", title: "x" })
			},
			testEnv()
		);
		expect(resp.status).toBe(400);
	});

	const lookup = async (body: unknown, upstream: Response) => {
		const fetchMock = vi.fn(async () => upstream);
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/catalogue/identity/lookup", "post", catalogueIdentityLookup, ["curate"]);
		const resp = await app.request(
			"/catalogue/identity/lookup",
			{ method: "POST", headers: authJsonHeaders, body: JSON.stringify(body) },
			testEnv()
		);
		return { resp, fetchMock };
	};

	it.each([{ kind: "Film", imdbId: "tt0000001" }, { kind: "Film", tmdbId: 42 }])(
		"passes an id-only film lookup to Azure and returns its title (RPP#2121): %o",
		async (body) => {
			const payload = { status: "Matched", title: "Synthetic Title", ids: { imdbId: "tt0000001", tmdbId: null } };

			const { resp, fetchMock } = await lookup(body, new Response(JSON.stringify(payload), { status: 200 }));

			expect(resp.status).toBe(200);
			expect(await resp.json()).toEqual(payload);
			const [, init] = fetchMock.mock.calls[0] as unknown as [RequestInfo | URL, RequestInit];
			expect(JSON.parse(String(init.body))).toEqual(body);
		});

	it("keeps Azure's retryable 503 (TMDB could not be read)", async () => {
		const payload = { message: "TMDB could not be read: send the request again shortly", retryable: true };

		const { resp } = await lookup({ kind: "Film", tmdbId: 42 }, new Response(JSON.stringify(payload), { status: 503 }));

		expect(resp.status).toBe(503);
		expect(await resp.json()).toEqual(payload);
	});

	it("does not forward a bare gateway 503", async () => {
		const { resp } = await lookup({ kind: "Film", tmdbId: 42 }, new Response("<html/>", { status: 503 }));

		expect(resp.status).toBe(500);
	});

	it("returns 403 without curate and does not call Azure", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/catalogue/identity/lookup", "post", catalogueIdentityLookup, []);
		const resp = await app.request(
			"/catalogue/identity/lookup",
			{
				method: "POST",
				headers: authJsonHeaders,
				body: JSON.stringify({ kind: "Film", title: "x" })
			},
			testEnv()
		);
		expect(resp.status).toBe(403);
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
