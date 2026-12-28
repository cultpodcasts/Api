import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));
import worker from "../src/index";
import { getNewsOrganisation } from "../src/getNewsOrganisation";
import { getNewsReport } from "../src/getNewsReport";
import {
	ambiguousCatalogueNameConflict,
	ambiguousNewsOrganisationNameConflict
} from "../src/openapiRouteFactory";
import {
	GetNewsOrganisationRoute,
	GetNewsReportRoute,
	UpdateNewsOrganisationRoute,
	UpdateNewsReportRoute
} from "../src/openapiRoutes";
import {
	episodeUpdateResponseSchema,
	newsOrganisationChangeRequestSchema,
	newsReportChangeRequestSchema,
	serviceIdConflictSchema,
	staleAdditionalYouTubeConflictSchema
} from "../src/openapiSchemas";
import { updateNewsOrganisation } from "../src/updateNewsOrganisation";
import { updateNewsReport } from "../src/updateNewsReport";
import { appWithAuthPayload, appWithPermissions, authJsonHeaders, testEnv } from "./honoTestApp";
import { testEnv as auth0TestEnv } from "./support/honoRoute";

// Synthetic ids and names only.
const id = "550e8400-e29b-41d4-a716-446655440000";
const orgName = "Synthetic News Org";
const slashName = "Synthetic Desk 24/7";
const ambiguousIds = [
	"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
	"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
];

const getRoutes = [
	["/newsorganisation/:identifier{.+}", `/newsorganisation/${id}`, getNewsOrganisation, "/api/newsorganisation/"],
	["/newsreport/:id", `/newsreport/${id}`, getNewsReport, "/api/newsreport/"]
] as const;

const patchRoutes = [
	["/newsorganisation/:id", `/newsorganisation/${id}`, updateNewsOrganisation, "/api/newsorganisation/", { searchTerms: "", language: "fr", youTubeChannelId: "UCsyntheticChannel0000001", youTubePlaylistId: "", spotifyId: "", nullAppleId: true }],
	["/newsreport/:id", `/newsreport/${id}`, updateNewsReport, "/api/newsreport/", { release: "2026-10-03", subjects: ["Synthetic Subject"] }]
] as const;

function stubFetch(status: number, body: unknown) {
	const fetchMock = vi.fn(
		async (_url: URL | string, _init?: RequestInit) =>
			new Response(body === null ? null : JSON.stringify(body), { status })
	);
	vi.stubGlobal("fetch", fetchMock);
	return fetchMock;
}

describe("news curation Azure proxies", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it.each(getRoutes)("GET %s returns 403 without curate and does not call Azure", async (route, path, handler) => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions(route, "get", handler, ["submit"]);
		const resp = await app.request(path, { method: "GET", headers: authJsonHeaders }, testEnv());
		expect(resp.status).toBe(403);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it.each(patchRoutes)("PATCH %s returns 403 without curate and does not call Azure", async (route, path, handler, _p, body) => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions(route, "patch", handler, ["submit"]);
		const resp = await app.request(
			path,
			{ method: "PATCH", headers: authJsonHeaders, body: JSON.stringify(body) },
			testEnv()
		);
		expect(resp.status).toBe(403);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it.each(getRoutes)("GET %s returns 401 without a token payload and does not call Azure", async (route, path, handler) => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithAuthPayload(route, "get", handler, null);
		const resp = await app.request(path, { method: "GET" }, testEnv());
		expect(resp.status).toBe(401);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it.each(getRoutes)("GET %s forwards the curator bearer token to Azure %s{id}", async (route, path, handler, azurePrefix) => {
		const fetchMock = stubFetch(200, { id });
		const app = appWithPermissions(route, "get", handler, ["curate"]);
		await app.request(path, { method: "GET", headers: authJsonHeaders }, testEnv());
		const [url, init] = fetchMock.mock.calls[0];
		expect(String(url)).toBe(`https://functions.example${azurePrefix}${encodeURIComponent(id)}`);
		expect(init?.method).toBe("GET");
		expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer test-token");
	});

	it("GET /newsorganisation/:identifier passes 200, 401, 404, 409 (ambiguous ids) and 500 bodies through", async () => {
		const app = appWithPermissions("/newsorganisation/:identifier{.+}", "get", getNewsOrganisation, ["curate"]);
		for (const [status, body] of [
			[200, { id, name: orgName, removed: false, twitterHandle: "" }],
			[401, { Message: "Unauthorised" }],
			[404, { error: "Unable to retrieve news organisation" }],
			[409, ambiguousIds],
			[500, { error: "Unable to retrieve news organisation" }]
		] as const) {
			stubFetch(status, body);
			const resp = await app.request(`/newsorganisation/${id}`, { method: "GET", headers: authJsonHeaders }, testEnv());
			expect(resp.status).toBe(status);
			expect(await resp.json()).toEqual(body);
			vi.unstubAllGlobals();
		}
	});

	it("GET /newsorganisation/:identifier encodes a route-form name into the Azure path", async () => {
		const fetchMock = stubFetch(409, ambiguousIds);
		const app = appWithPermissions("/newsorganisation/:identifier{.+}", "get", getNewsOrganisation, ["curate"]);
		const resp = await app.request(
			`/newsorganisation/${encodeURIComponent(orgName)}`,
			{ method: "GET", headers: authJsonHeaders },
			testEnv()
		);
		expect(resp.status).toBe(409);
		expect(await resp.json()).toEqual(ambiguousIds);
		const [url] = fetchMock.mock.calls[0];
		expect(String(url)).toBe(`https://functions.example/api/newsorganisation/${encodeURIComponent(orgName)}`);
	});

	it("GET /newsorganisation/:identifier{.+} keeps a slash in the name (Hono decodes %2F before routing)", async () => {
		const fetchMock = stubFetch(200, { id, name: slashName, removed: false });
		const app = appWithPermissions("/newsorganisation/:identifier{.+}", "get", getNewsOrganisation, ["curate"]);
		const resp = await app.request(
			`/newsorganisation/${encodeURIComponent(slashName)}`,
			{ method: "GET", headers: authJsonHeaders },
			testEnv()
		);
		expect(resp.status).toBe(200);
		expect(await resp.json()).toEqual({ id, name: slashName, removed: false });
		const [url] = fetchMock.mock.calls[0];
		expect(String(url)).toBe(`https://functions.example/api/newsorganisation/${encodeURIComponent(slashName)}`);
	});

	it("GET /newsreport/:id passes 200, 401, 404 and 500 through and maps an unexpected 409 to 500", async () => {
		const app = appWithPermissions("/newsreport/:id", "get", getNewsReport, ["curate"]);
		for (const [status, body] of [
			[200, { id, newsOrganisationId: id, title: "Synthetic report", release: "2026-10-03", duration: "0:06:30" }],
			[401, { Message: "Unauthorised" }],
			[404, { error: "Unable to retrieve news report" }],
			[500, { error: "Unable to retrieve news report" }]
		] as const) {
			stubFetch(status, body);
			const resp = await app.request(`/newsreport/${id}`, { method: "GET", headers: authJsonHeaders }, testEnv());
			expect(resp.status).toBe(status);
			expect(await resp.json()).toEqual(body);
			vi.unstubAllGlobals();
		}
		stubFetch(409, ambiguousIds);
		const clash = await app.request(`/newsreport/${id}`, { method: "GET", headers: authJsonHeaders }, testEnv());
		expect(clash.status).toBe(500);
	});

	it.each(patchRoutes)(
		"PATCH %s returns 202, forwards the token and body to Azure %s{id}",
		async (route, path, handler, azurePrefix, body) => {
			const fetchMock = stubFetch(202, null);
			const app = appWithPermissions(route, "patch", handler, ["curate"]);
			const resp = await app.request(
				path,
				{ method: "PATCH", headers: authJsonHeaders, body: JSON.stringify(body) },
				testEnv()
			);
			expect(resp.status).toBe(202);
			const [url, init] = fetchMock.mock.calls[0];
			expect(String(url)).toBe(`https://functions.example${azurePrefix}${encodeURIComponent(id)}`);
			expect(init?.method).toBe("PATCH");
			expect(JSON.parse(String(init?.body))).toEqual(body);
			expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer test-token");
		}
	);

	it("PATCH /newsorganisation/:id acknowledges with an empty 202 while PATCH /newsreport/:id passes the episode-style outcome through", async () => {
		const outcome = { tweetDeleted: true, blueskyPostDeleted: null, searchIndexerState: null };
		const [orgRoute, orgPath, orgHandler] = patchRoutes[0];
		const [reportRoute, reportPath, reportHandler] = patchRoutes[1];
		stubFetch(202, outcome);
		const org = await appWithPermissions(orgRoute, "patch", orgHandler, ["curate"]).request(
			orgPath,
			{ method: "PATCH", headers: authJsonHeaders, body: JSON.stringify({ removed: true }) },
			testEnv()
		);
		expect(org.status).toBe(202);
		expect(await org.text()).toBe("");
		vi.unstubAllGlobals();
		stubFetch(202, outcome);
		const report = await appWithPermissions(reportRoute, "patch", reportHandler, ["curate"]).request(
			reportPath,
			{ method: "PATCH", headers: authJsonHeaders, body: JSON.stringify({ tweeted: false, unBluesky: true, posted: true }) },
			testEnv()
		);
		expect(report.status).toBe(202);
		expect(await report.json()).toEqual(outcome);
	});

	it.each(patchRoutes)("PATCH %s passes 400, 401, 404 and 500 bodies through", async (route, path, handler, _p, body) => {
		const app = appWithPermissions(route, "patch", handler, ["curate"]);
		for (const [status, upstream] of [
			[400, { message: "Invalid release '2026-10-03T10:00': expected a calendar date yyyy-MM-dd." }],
			[401, { Message: "Unauthorised" }],
			[404, { id }],
			[500, { error: "Unable to update" }]
		] as const) {
			stubFetch(status, upstream);
			const resp = await app.request(
				path,
				{ method: "PATCH", headers: authJsonHeaders, body: JSON.stringify(body) },
				testEnv()
			);
			expect(resp.status).toBe(status);
			expect(await resp.json()).toEqual(upstream);
			vi.unstubAllGlobals();
		}
	});

	it("PATCH /newsorganisation/:id passes the RPP #1053 service-id 409 {message, ids} through, and PATCH /newsreport/:id passes 409 through", async () => {
		const conflict = { message: "youTubeChannelId UCsyntheticChannel0000001 is already used", ids: [ambiguousIds[0]] };
		stubFetch(409, conflict);
		const orgApp = appWithPermissions("/newsorganisation/:id", "patch", updateNewsOrganisation, ["curate"]);
		const org = await orgApp.request(
			`/newsorganisation/${id}`,
			{ method: "PATCH", headers: authJsonHeaders, body: JSON.stringify({ youTubeChannelId: "UCsyntheticChannel0000001" }) },
			testEnv()
		);
		expect(org.status).toBe(409);
		expect(await org.json()).toEqual(conflict);
		vi.unstubAllGlobals();

		stubFetch(409, conflict);
		const reportApp = appWithPermissions("/newsreport/:id", "patch", updateNewsReport, ["curate"]);
		const report = await reportApp.request(
			`/newsreport/${id}`,
			{ method: "PATCH", headers: authJsonHeaders, body: JSON.stringify({ release: "2026-10-03" }) },
			testEnv()
		);
		expect(report.status).toBe(409);
		expect(await report.json()).toEqual(conflict);
	});

	it.each(patchRoutes)("PATCH %s does not forward a resource-returning 200 (only 202 acknowledges)", async (route, path, handler, _p, body) => {
		// Only 202 is the acknowledgement; a resource-returning 200 is a CQRS breach and is not forwarded.
		stubFetch(200, { id });
		const app = appWithPermissions(route, "patch", handler, ["curate"]);
		const resp = await app.request(
			path,
			{ method: "PATCH", headers: authJsonHeaders, body: JSON.stringify(body) },
			testEnv()
		);
		expect(resp.status).toBe(500);
	});
});

describe("news curation OpenAPI contracts", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	type JsonContent = { content?: { "application/json"?: { schema?: unknown } } };
	const bodySchema = (Route: { openApiSchema: { request?: unknown } }) =>
		(Route.openApiSchema.request as { body?: JsonContent } | undefined)?.body?.content?.["application/json"]?.schema;

	it.each([
		["GET", "/newsorganisation/", GetNewsOrganisationRoute],
		["PATCH", "/newsorganisation/", UpdateNewsOrganisationRoute],
		["GET", "/newsreport/", GetNewsReportRoute],
		["PATCH", "/newsreport/", UpdateNewsReportRoute]
	] as const)("the Worker app routes %s %s{id} behind curate auth (401 without a token, not 404)", async (method, prefix, Route) => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		const resp = await worker.fetch(
			new Request(`https://api.example${prefix}${id}`, {
				method,
				...(method === "PATCH" ? { body: "{}", headers: { "Content-Type": "application/json" } } : {})
			}),
			auth0TestEnv(),
			{} as ExecutionContext
		);
		expect(resp.status).toBe(401);
		expect(fetchMock).not.toHaveBeenCalled();
		expect(Route.requiresAuth).toBe(true);
		expect(Route.openApiSchema.security).toEqual([{ bearerAuth: [] }]);
		expect(Route.openApiSchema.description).toMatch(/`curate`/);
		expect(Route.openApiSchema.responses?.[403]?.description).toMatch(/without `curate`/);
	});

	it("the Worker app routes GET /newsorganisation/{identifier} with an encoded slash name (401 without a token, not 404)", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);
		const resp = await worker.fetch(
			new Request(`https://api.example/newsorganisation/${encodeURIComponent(slashName)}`, { method: "GET" }),
			auth0TestEnv(),
			{} as ExecutionContext
		);
		expect(resp.status).toBe(401);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it.each([
		["no token", null, 401],
		["no curate", ["submit"], 403],
		["curate", ["curate"], 400]
	] as const)("PATCH /newsorganisation/:id with a body that is not JSON and %s is judged on permission first, without calling Azure (Api #358)", async (_who, permissions, status) => {
		const fetchMock = stubFetch(202, null);
		const route = "/newsorganisation/:id";
		const app = permissions === null
			? appWithAuthPayload(route, "patch", updateNewsOrganisation, null)
			: appWithPermissions(route, "patch", updateNewsOrganisation, [...permissions]);
		const resp = await app.request(`/newsorganisation/${id}`, { method: "PATCH", headers: authJsonHeaders, body: "{not json" }, testEnv());
		expect(resp.status).toBe(status);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("PATCH /newsorganisation/:id forwards additionalYouTubeChannelIds verbatim and passes its 400 and 409 refusals through (RPP #1370)", async () => {
		const app = appWithPermissions("/newsorganisation/:id", "patch", updateNewsOrganisation, ["curate"]);
		for (const body of [
			{ additionalYouTubeChannelIds: ["UCsyntheticChannel0000002", "UCsyntheticChannel0000003"] },
			{ additionalYouTubeChannelIds: [] }
		]) {
			const fetchMock = stubFetch(202, null);
			const resp = await app.request(
				`/newsorganisation/${id}`,
				{ method: "PATCH", headers: authJsonHeaders, body: JSON.stringify(body) },
				testEnv()
			);
			expect(resp.status).toBe(202);
			expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual(body);
			vi.unstubAllGlobals();
		}
		for (const [status, upstream] of [
			[400, { message: "Additional YouTube channel ids must be YouTube channel ids.", code: "invalidAdditionalYouTubeChannelId" }],
			[400, { message: "An additional YouTube channel is the main channel.", code: "additionalYouTubeChannelIsMainChannel" }],
			[400, { message: "A channel-wide TV show or podcast already claims an additional YouTube channel.", code: "channelWideYouTubeConflict" }],
			[409, { message: "additionalYouTubeChannelIds UCsyntheticChannel0000002 is already used", ids: [ambiguousIds[0]] }]
		] as const) {
			stubFetch(status, upstream);
			const resp = await app.request(
				`/newsorganisation/${id}`,
				{ method: "PATCH", headers: authJsonHeaders, body: JSON.stringify({ additionalYouTubeChannelIds: ["UCsyntheticChannel0000002"] }) },
				testEnv()
			);
			expect(resp.status).toBe(status);
			expect(await resp.json()).toEqual(upstream);
			vi.unstubAllGlobals();
		}
	});

	it("PATCH /newsorganisation/:id forwards additionalYouTubeChannels with optional playlists verbatim and passes the additional playlist 400s and the 503 lookup failure through (RPP #1370)", async () => {
		const app = appWithPermissions("/newsorganisation/:id", "patch", updateNewsOrganisation, ["curate"]);
		const body = {
			additionalYouTubeChannels: [
				{ youTubeChannelId: "UCsyntheticChannel0000002" },
				{ youTubeChannelId: "UCsyntheticChannel0000003", youTubePlaylistId: "PLsyntheticPlaylist0000001" }
			]
		};
		const fetchMock = stubFetch(202, null);
		const accepted = await app.request(
			`/newsorganisation/${id}`,
			{ method: "PATCH", headers: authJsonHeaders, body: JSON.stringify(body) },
			testEnv()
		);
		expect(accepted.status).toBe(202);
		expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual(body);
		vi.unstubAllGlobals();
		for (const [status, upstream] of [
			[400, { message: "Additional YouTube channel 'UCsyntheticChannel0000003': the playlist was not found.", code: "youTubePlaylistNotFound" }],
			[400, { message: "Additional YouTube channel 'UCsyntheticChannel0000003': the playlist id is invalid.", code: "youTubePlaylistIdInvalid" }],
			[400, { message: "Additional YouTube channel 'UCsyntheticChannel0000003': the playlist is on another channel.", code: "youTubePlaylistChannelMismatch" }],
			[400, { message: "Send additionalYouTubeChannels or additionalYouTubeChannelIds, not both.", code: "invalidAdditionalYouTubeChannelId" }],
			[503, { message: "Additional YouTube channel 'UCsyntheticChannel0000003': the playlist could not be checked.", code: "youTubePlaylistLookupFailed" }]
		] as const) {
			stubFetch(status, upstream);
			const resp = await app.request(
				`/newsorganisation/${id}`,
				{ method: "PATCH", headers: authJsonHeaders, body: JSON.stringify(body) },
				testEnv()
			);
			expect(resp.status).toBe(status);
			expect(await resp.json()).toEqual(upstream);
			vi.unstubAllGlobals();
		}
	});

	it("documents additionalYouTubeChannels with per-channel playlists, the playlist codes and the 503 on the organisation PATCH (RPP #1370)", () => {
		const description = UpdateNewsOrganisationRoute.openApiSchema.description ?? "";
		for (const text of [
			"additionalYouTubeChannels",
			"youTubePlaylistId?",
			"youTubePlaylistNotFound",
			"youTubePlaylistIdInvalid",
			"youTubePlaylistChannelMismatch",
			"youTubePlaylistLookupFailed",
			"sending both is a 400"
		]) {
			expect(description).toContain(text);
		}
		const unavailable = UpdateNewsOrganisationRoute.openApiSchema.responses?.[503] as { description?: string } | undefined;
		expect(unavailable?.description).toMatch(/youTubePlaylistLookupFailed/);
	});

	it("documents additionalYouTubeChannelIds and its refusal codes on the organisation PATCH (RPP #1370)", () => {
		const description = UpdateNewsOrganisationRoute.openApiSchema.description ?? "";
		for (const text of ["additionalYouTubeChannelIds", "invalidAdditionalYouTubeChannelId", "additionalYouTubeChannelIsMainChannel", "channelWideYouTubeConflict"]) {
			expect(description).toContain(text);
		}
		expect(description).toMatch(/already stored keeps its playlist and flags/);
		expect(description).toMatch(/only `additionalYouTubeChannels` can set or clear a playlist/);
		expect(description).not.toMatch(/each stored channel-wide|clears any stored playlist/);
		const conflict = UpdateNewsOrganisationRoute.openApiSchema.responses?.[409] as { description?: string } | undefined;
		expect(conflict?.description).toMatch(/additional YouTube channel/);
	});

	it("uses a news-specific 409 only on GET news organisation", () => {
		expect(ambiguousNewsOrganisationNameConflict).not.toBe(ambiguousCatalogueNameConflict);
		expect(ambiguousNewsOrganisationNameConflict.description).toMatch(/news organisation/i);
		expect(GetNewsOrganisationRoute.openApiSchema.responses?.[409]).toBe(ambiguousNewsOrganisationNameConflict);
		expect(GetNewsReportRoute.openApiSchema.responses?.[409]).toBeUndefined();
	});

	it("documents the editable discovery flags, stored explicit false and the saved news defaults on the organisation PATCH", () => {
		const description = UpdateNewsOrganisationRoute.openApiSchema.description ?? "";
		for (const field of ["bypassShortEpisodeChecking", "alwaysPromoteAsHero", "ignoreAllEpisodes", "minimumDuration", "episodeIncludeTitleRegex"]) {
			expect(description).toContain(field);
		}
		expect(description).toMatch(/explicit `false` is stored/);
		expect(description).toMatch(/created with .* saved as `true`/);
		expect(description).toMatch(/no read-time default/);
	});

	it("documents an empty 202 for the organisation PATCH and an outcome 202 for the report PATCH", () => {
		expect(bodySchema(UpdateNewsOrganisationRoute)).toBe(newsOrganisationChangeRequestSchema);
		expect(bodySchema(UpdateNewsReportRoute)).toBe(newsReportChangeRequestSchema);
		const orgAccepted = UpdateNewsOrganisationRoute.openApiSchema.responses?.[202] as JsonContent & { description?: string };
		expect(orgAccepted?.description).toMatch(/empty body/);
		expect(orgAccepted?.content).toBeUndefined();
		const reportAccepted = UpdateNewsReportRoute.openApiSchema.responses?.[202] as JsonContent & { description?: string };
		expect(reportAccepted?.description).toMatch(/social-retraction outcome/);
		expect(reportAccepted?.content?.["application/json"]?.schema).toBe(episodeUpdateResponseSchema);
	});

	it("documents the service-id 409 and a retryable 500 on the organisation PATCH, and the additional-YouTube 409 on the report PATCH", () => {
		const responses = UpdateNewsOrganisationRoute.openApiSchema.responses;
		const conflict = responses?.[409] as (JsonContent & { description?: string }) | undefined;
		expect(conflict?.content?.["application/json"]?.schema).toBe(serviceIdConflictSchema);
		expect(conflict?.description).toMatch(/youTubeChannelId/);
		expect(responses?.[500]?.description).toMatch(/retry/i);
		const reportConflict = UpdateNewsReportRoute.openApiSchema.responses?.[409] as (JsonContent & { description?: string }) | undefined;
		expect(reportConflict?.description).toMatch(/unexpectedAdditionalYouTubeIds/);
		expect(reportConflict?.content?.["application/json"]?.schema).toBe(staleAdditionalYouTubeConflictSchema);
		expect(serviceIdConflictSchema.parse({ message: "m", ids: [id] })).toEqual({ message: "m", ids: [id] });
		expect(() => serviceIdConflictSchema.parse({ ids: ["not-a-guid"] })).toThrow();
	});
});
