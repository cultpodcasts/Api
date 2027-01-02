import { afterEach, describe, expect, it, vi } from "vitest";
import { corsOptions } from "../src/corsOptions";
import { buildFetchHeaders } from "../src/buildFetchHeaders";
import {
	getStagedSubmission,
	getStagedSubmissions,
	postStagedSubmissionApprove,
	postStagedSubmissionCommit,
	postStagedSubmissionDiscard,
	postStagedSubmissionReturn,
	postStagedSubmissionsCommitHighConfidence,
	putStagedSubmissionChoices
} from "../src/stagedSubmissions";
import {
	stagedSubmissionBulkResponseSchema,
	stagedSubmissionChoicesSchema,
	stagedSubmissionCommitOutcomeSchema,
	stagedSubmissionCommitRequestSchema,
	stagedSubmissionListResponseSchema,
	stagedSubmissionDiscardRequestSchema,
	stagedSubmissionReasonRequestSchema,
	stagedSubmissionSchema
} from "../src/openapiSchemas";
import { getDiscoverySubmission } from "../src/discoverySubmissions";
import { appWithAuthPayload, appWithPermissions, authJsonHeaders, testEnv } from "./honoTestApp";

const id = "550e8400-e29b-41d4-a716-446655440000";
const parentId = "7d1b9c40-2f6e-4a8b-9c3d-1e2f3a4b5c6d";
const etag = "\"0000a1b2-0000-0000-0000-65abc0000000\"";
const azureBase = "https://functions.example/api/StagedSubmissions";

type Handler = typeof getStagedSubmissions;
type Route = {
	label: string;
	method: "get" | "post" | "put";
	path: string;
	url: string;
	azureUrl: string;
	handler: Handler;
	allowed: string[];
	denied: string[];
	body?: unknown;
	success: number;
};

const commitBody = { kind: "Episode", parent: { mode: "existing", id: parentId }, edits: { title: "T" } };

const routes: Route[] = [
	{
		label: "list", method: "get", path: "/staged-submissions", url: "/staged-submissions", azureUrl: azureBase,
		handler: getStagedSubmissions, allowed: ["curate", "curate:supervised", "submit", "supervise"], denied: ["admin", "read:mcp"], success: 200
	},
	{
		label: "get", method: "get", path: "/staged-submissions/:id", url: `/staged-submissions/${id}`, azureUrl: `${azureBase}/${id}`,
		handler: getStagedSubmission, allowed: ["curate", "curate:supervised", "submit", "supervise"], denied: ["admin"], success: 200
	},
	{
		label: "commit", method: "post", path: "/staged-submissions/:id/commit", url: `/staged-submissions/${id}/commit`, azureUrl: `${azureBase}/${id}/commit`,
		handler: postStagedSubmissionCommit, allowed: ["curate", "curate:supervised"], denied: ["submit", "supervise", "admin"], body: commitBody, success: 202
	},
	{
		label: "choices", method: "put", path: "/staged-submissions/:id/choices", url: `/staged-submissions/${id}/choices`, azureUrl: `${azureBase}/${id}/choices`,
		handler: putStagedSubmissionChoices, allowed: ["curate", "curate:supervised"], denied: ["submit", "supervise", "admin"], body: { keepAsPodcast: true }, success: 202
	},
	{
		label: "discard", method: "post", path: "/staged-submissions/:id/discard", url: `/staged-submissions/${id}/discard`, azureUrl: `${azureBase}/${id}/discard`,
		handler: postStagedSubmissionDiscard, allowed: ["curate", "curate:supervised", "submit"], denied: ["supervise", "admin"], body: { reason: "dup" }, success: 202
	},
	{
		label: "approve", method: "post", path: "/staged-submissions/:id/approve", url: `/staged-submissions/${id}/approve`, azureUrl: `${azureBase}/${id}/approve`,
		handler: postStagedSubmissionApprove, allowed: ["supervise", "admin"], denied: ["curate", "curate:supervised", "submit"], success: 202
	},
	{
		label: "return", method: "post", path: "/staged-submissions/:id/return", url: `/staged-submissions/${id}/return`, azureUrl: `${azureBase}/${id}/return`,
		handler: postStagedSubmissionReturn, allowed: ["supervise", "admin"], denied: ["curate", "curate:supervised", "submit"], body: { reason: "needs work" }, success: 202
	},
	{
		label: "commit-high-confidence", method: "post", path: "/staged-submissions/commit-high-confidence", url: "/staged-submissions/commit-high-confidence", azureUrl: `${azureBase}/commit-high-confidence`,
		handler: postStagedSubmissionsCommitHighConfidence, allowed: ["curate"], denied: ["curate:supervised", "submit", "supervise", "admin"], success: 200
	}
];

function stubAzure(status: number, body: unknown = {}, headers: Record<string, string> = {}) {
	const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
		new Response(body === null ? null : JSON.stringify(body), { status, headers }));
	vi.stubGlobal("fetch", fetchMock);
	return fetchMock;
}

function request(route: Route, app: ReturnType<typeof appWithPermissions>, headers: Record<string, string> = authJsonHeaders) {
	return app.request(
		route.url,
		{ method: route.method.toUpperCase(), headers, body: route.body === undefined ? undefined : JSON.stringify(route.body) },
		testEnv()
	);
}

describe("staged-submissions proxy", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	describe.each(routes)("$label auth", (route) => {
		it("answers 401 with no token and never calls Azure", async () => {
			const fetchMock = stubAzure(route.success);
			const app = appWithAuthPayload(route.path, route.method, route.handler, null);

			const resp = await request(route, app as never);

			expect(resp.status).toBe(401);
			expect(fetchMock).not.toHaveBeenCalled();
		});

		it.each(route.allowed)("reaches Azure for %s alone", async (permission) => {
			const fetchMock = stubAzure(route.success, route.success === 202 && route.label !== "discard" ? { outcome: "Committed", parentCreated: false } : []);
			const app = appWithPermissions(route.path, route.method, route.handler, [permission]);

			const resp = await request(route, app);

			expect(resp.status).toBe(route.success);
			expect(fetchMock).toHaveBeenCalledTimes(1);
			expect(String(fetchMock.mock.calls[0][0])).toBe(route.azureUrl);
			expect(fetchMock.mock.calls[0][1]?.method).toBe(route.method.toUpperCase());
		});

		it.each(["", ...route.denied])("answers 403 for [%s] and never calls Azure", async (permission) => {
			const fetchMock = stubAzure(route.success);
			const app = appWithPermissions(route.path, route.method, route.handler, permission ? [permission] : []);

			const resp = await request(route, app);

			expect(resp.status).toBe(403);
			expect(fetchMock).not.toHaveBeenCalled();
		});
	});

	describe("list", () => {
		it("passes state and mine through and the Authorization header on", async () => {
			const fetchMock = stubAzure(200, []);
			const app = appWithPermissions("/staged-submissions", "get", getStagedSubmissions, ["curate"]);

			await app.request("/staged-submissions?state=Staged&mine=true", { headers: authJsonHeaders }, testEnv());

			const [url, init] = fetchMock.mock.calls[0];
			expect(String(url)).toBe(`${azureBase}?state=Staged&mine=true`);
			expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer test-token");
		});

		it("passes the body, including the etag property, through", async () => {
			const items = [{ id, state: "Staged", source: "Website", submittedUrl: "https://x", normalisedUrls: ["https://x"], etag, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z", expiresAt: "2026-12-15T00:00:00Z", returns: [] }];
			stubAzure(200, items);
			const app = appWithPermissions("/staged-submissions", "get", getStagedSubmissions, ["curate"]);

			const resp = await app.request("/staged-submissions", { headers: authJsonHeaders }, testEnv());

			expect(await resp.json()).toEqual(items);
			expect(stagedSubmissionListResponseSchema.safeParse(items).success).toBe(true);
		});
	});

	describe("get", () => {
		it("url-encodes the id", async () => {
			const fetchMock = stubAzure(404, {});
			const app = appWithPermissions("/staged-submissions/:id", "get", getStagedSubmission, ["curate"]);

			await app.request("/staged-submissions/a%2Fb", { headers: authJsonHeaders }, testEnv());

			expect(String(fetchMock.mock.calls[0][0])).toBe(`${azureBase}/a%2Fb`);
		});

		it("passes the etag body property and exposes the ETag response header", async () => {
			const item = { id, state: "Staged", etag, returns: [] };
			stubAzure(200, item, { ETag: etag });
			const app = appWithPermissions("/staged-submissions/:id", "get", getStagedSubmission, ["curate"]);

			const resp = await app.request(`/staged-submissions/${id}`, { headers: authJsonHeaders }, testEnv());

			expect(resp.headers.get("ETag")).toBe(etag);
			expect(await resp.json()).toEqual(item);
		});

		it("sends no ETag header when Azure sent none", async () => {
			stubAzure(200, { id });
			const app = appWithPermissions("/staged-submissions/:id", "get", getStagedSubmission, ["curate"]);

			const resp = await app.request(`/staged-submissions/${id}`, { headers: authJsonHeaders }, testEnv());

			expect(resp.headers.get("ETag")).toBeNull();
		});

		it("lets a submitter through to Azure, which decides ownership (another subject's item is Azure's 404)", async () => {
			stubAzure(404, null);
			const app = appWithPermissions("/staged-submissions/:id", "get", getStagedSubmission, ["submit"]);

			const resp = await app.request(`/staged-submissions/${id}`, { headers: authJsonHeaders }, testEnv());

			expect(resp.status).toBe(404);
		});
	});

	describe("If-Match", () => {
		const withIfMatch = { ...authJsonHeaders, "If-Match": etag };

		it.each([
			["commit", postStagedSubmissionCommit, "/staged-submissions/:id/commit", "curate", commitBody],
			["approve", postStagedSubmissionApprove, "/staged-submissions/:id/approve", "supervise", undefined],
			["return", postStagedSubmissionReturn, "/staged-submissions/:id/return", "supervise", { reason: "r" }]
		] as const)("is forwarded on %s", async (label, handler, path, permission, body) => {
			const fetchMock = stubAzure(202, { outcome: "Committed", parentCreated: false });
			const app = appWithPermissions(path, "post", handler, [permission]);

			await app.request(path.replace(":id", id), { method: "POST", headers: withIfMatch, body: body === undefined ? undefined : JSON.stringify(body) }, testEnv());

			expect((fetchMock.mock.calls[0][1]?.headers as Record<string, string>)["If-Match"], label).toBe(etag);
		});

		it("is absent upstream when the client sends none, so Azure answers 428", async () => {
			const fetchMock = stubAzure(428, { Message: "If-Match with the item's ETag is required." });
			const app = appWithPermissions("/staged-submissions/:id/commit", "post", postStagedSubmissionCommit, ["curate"]);

			const resp = await app.request(`/staged-submissions/${id}/commit`, { method: "POST", headers: authJsonHeaders, body: JSON.stringify(commitBody) }, testEnv());

			expect(resp.status).toBe(428);
			expect(Object.keys(fetchMock.mock.calls[0][1]?.headers as Record<string, string>)).not.toContain("If-Match");
		});

		it("is not forwarded by an existing proxy (discovery submissions)", async () => {
			const fetchMock = stubAzure(200, {});
			const app = appWithPermissions("/discovery-submissions/:id", "get", getDiscoverySubmission, ["supervise"]);

			await app.request(`/discovery-submissions/${id}`, { headers: withIfMatch }, testEnv());

			expect(Object.keys(fetchMock.mock.calls[0][1]?.headers as Record<string, string>)).not.toContain("If-Match");
		});

		it("buildFetchHeaders forwards only the opted-in header names", () => {
			const req = { header: (n: string) => ({ Authorization: "Bearer t", "If-Match": etag, "X-Other": "no" } as Record<string, string>)[n] };
			const plain = buildFetchHeaders(req as never, new URL("https://h.example/x")) as Record<string, string>;
			const opted = buildFetchHeaders(req as never, new URL("https://h.example/x"), ["If-Match"]) as Record<string, string>;
			expect(plain["If-Match"]).toBeUndefined();
			expect(opted["If-Match"]).toBe(etag);
			expect(opted["X-Other"]).toBeUndefined();
		});
	});

	describe("request bodies", () => {
		it("forwards the commit body exactly", async () => {
			const fetchMock = stubAzure(202, { outcome: "Committed", parentCreated: true });
			const app = appWithPermissions("/staged-submissions/:id/commit", "post", postStagedSubmissionCommit, ["curate"]);
			const body = { kind: "NewsReport", parent: { mode: "new", draft: { name: "BBC" } }, languageDecision: "continue", identityDecision: "select" };

			await app.request(`/staged-submissions/${id}/commit`, { method: "POST", headers: authJsonHeaders, body: JSON.stringify(body) }, testEnv());

			expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual(body);
		});

		it("forwards the return reason and sends no body on approve and commit-high-confidence", async () => {
			const ret = stubAzure(202, { outcome: "Returned", parentCreated: false });
			await appWithPermissions("/staged-submissions/:id/return", "post", postStagedSubmissionReturn, ["admin"])
				.request(`/staged-submissions/${id}/return`, { method: "POST", headers: authJsonHeaders, body: JSON.stringify({ reason: "why" }) }, testEnv());
			expect(JSON.parse(String(ret.mock.calls[0][1]?.body))).toEqual({ reason: "why" });

			const approve = stubAzure(202, { outcome: "Committed", parentCreated: false });
			await appWithPermissions("/staged-submissions/:id/approve", "post", postStagedSubmissionApprove, ["admin"])
				.request(`/staged-submissions/${id}/approve`, { method: "POST", headers: authJsonHeaders, body: JSON.stringify({ ignored: true }) }, testEnv());
			expect(approve.mock.calls[0][1]?.body).toBeUndefined();

			const bulk = stubAzure(200, []);
			await appWithPermissions("/staged-submissions/commit-high-confidence", "post", postStagedSubmissionsCommitHighConfidence, ["curate"])
				.request("/staged-submissions/commit-high-confidence", { method: "POST", headers: authJsonHeaders }, testEnv());
			expect(bulk.mock.calls[0][1]?.body).toBeUndefined();
		});

		it.each([
			["commit", postStagedSubmissionCommit, "/staged-submissions/:id/commit", "curate"],
			["discard", postStagedSubmissionDiscard, "/staged-submissions/:id/discard", "curate"],
			["return", postStagedSubmissionReturn, "/staged-submissions/:id/return", "supervise"]
		] as const)("answers 400 for a %s body that is not JSON, only for a permitted caller", async (_label, handler, path, permission) => {
			const fetchMock = stubAzure(202, {});
			const permitted = appWithPermissions(path, "post", handler, [permission]);
			const denied = appWithPermissions(path, "post", handler, ["read:mcp"]);

			const bad = await permitted.request(path.replace(":id", id), { method: "POST", headers: authJsonHeaders, body: "not json" }, testEnv());
			const refused = await denied.request(path.replace(":id", id), { method: "POST", headers: authJsonHeaders, body: "not json" }, testEnv());

			expect(bad.status).toBe(400);
			expect(refused.status).toBe(403);
			expect(fetchMock).not.toHaveBeenCalled();
		});
	});

	describe("discard reason is optional (cultpodcasts/Api#618)", () => {
		const discard = (body: string | undefined) =>
			appWithPermissions("/staged-submissions/:id/discard", "post", postStagedSubmissionDiscard, ["curate"])
				.request(`/staged-submissions/${id}/discard`, { method: "POST", headers: authJsonHeaders, body }, testEnv());

		it.each([
			["no body", undefined, {}],
			["an empty object", "{}", {}],
			["an empty reason", JSON.stringify({ reason: "" }), { reason: "" }],
			["a given reason", JSON.stringify({ reason: "dup" }), { reason: "dup" }]
		])("a discard with %s reaches Azure", async (_name, body, forwarded) => {
			const fetchMock = stubAzure(202);

			const resp = await discard(body);

			expect(resp.status).toBe(202);
			expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual(forwarded);
		});

		it("the discard schema takes no reason; return's still requires one", () => {
			expect(stagedSubmissionDiscardRequestSchema.safeParse({}).success).toBe(true);
			expect(stagedSubmissionDiscardRequestSchema.safeParse({ reason: "dup" }).success).toBe(true);
			expect(stagedSubmissionReasonRequestSchema.safeParse({}).success).toBe(false);
		});
	});

	describe("curator choices (cultpodcasts/RedditPodcastPoster#2253)", () => {
		const choices = { keepAsPodcast: true, addSubjects: ["A"], removeSubjects: ["B"], searchTerms: ["term"], language: "en" };
		const put = (body: string | undefined, headers: Record<string, string> = { "If-Match": etag }) =>
			appWithPermissions("/staged-submissions/:id/choices", "put", putStagedSubmissionChoices, ["curate"])
				.request(`/staged-submissions/${id}/choices`, { method: "PUT", headers: { ...authJsonHeaders, ...headers }, body }, testEnv());

		it.each([["the whole set", choices], ["an empty set, which clears it", {}]])("forwards %s with If-Match and answers an empty 202", async (_name, body) => {
			const fetchMock = stubAzure(202, { unexpected: "body" });
			const resp = await put(JSON.stringify(body));
			expect(resp.status).toBe(202);
			expect(await resp.text()).toBe("");
			const [url, init] = fetchMock.mock.calls[0];
			expect(String(url)).toBe(`${azureBase}/${id}/choices`);
			expect(init?.method).toBe("PUT");
			expect(JSON.parse(init?.body as string)).toEqual(body);
			expect(new Headers(init?.headers).get("If-Match")).toBe(etag);
		});

		it("refuses a missing body, so nothing is cleared by accident", async () => {
			const fetchMock = stubAzure(202);
			expect((await put(undefined)).status).toBe(400);
			expect(fetchMock).not.toHaveBeenCalled();
		});

		it.each([400, 403, 404, 409, 412, 428])("passes Azure's %i through", async (status) => {
			stubAzure(status, { Message: "no" });
			const resp = await put(JSON.stringify(choices));
			expect(resp.status).toBe(status);
		});

		it("describes the choices, on the command and on the item", () => {
			expect(stagedSubmissionChoicesSchema.parse(choices)).toEqual(choices);
			expect(stagedSubmissionSchema.shape.choices.safeParse(choices).success).toBe(true);
			expect(stagedSubmissionSchema.shape.choices.safeParse(undefined).success).toBe(true);
		});
	});

	describe("Film and claimant passthrough (cultpodcasts/Api#398)", () => {
		const commit = (body: unknown, permissions = ["curate"]) =>
			appWithPermissions("/staged-submissions/:id/commit", "post", postStagedSubmissionCommit, permissions)
				.request(`/staged-submissions/${id}/commit`, { method: "POST", headers: { ...authJsonHeaders, "If-Match": etag }, body: JSON.stringify(body) }, testEnv());

		it("forwards a Film commit with no parent exactly, adding none", async () => {
			const fetchMock = stubAzure(202, { outcome: "Committed", kind: "Film", childId: id, parentCreated: false });
			const body = { kind: "Film", edits: { title: "T" }, identityDecision: "continue" };

			const resp = await commit(body);

			expect(resp.status).toBe(202);
			expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual(body);
			expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).not.toHaveProperty("parent");
		});

		it("forwards a Film that carries a parent and passes RPP's 400 InvalidDecision refusal through unchanged", async () => {
			const refusal = { outcome: "InvalidDecision", message: "A film has no parent.", parentCreated: false };
			const fetchMock = stubAzure(400, refusal);
			const body = { kind: "Film", parent: { mode: "existing", id: parentId } };

			const resp = await commit(body);

			expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual(body);
			expect(resp.status).toBe(400);
			expect(await resp.json()).toEqual(refusal);
		});

		it("forwards a non-Film commit with no parent and passes RPP's 400 InvalidDecision refusal through unchanged", async () => {
			const refusal = { outcome: "InvalidDecision", message: "A parent is required: an existing id or a new draft name.", parentCreated: false };
			const fetchMock = stubAzure(400, refusal);

			const resp = await commit({ kind: "TvShowEpisode" });

			expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ kind: "TvShowEpisode" });
			expect(resp.status).toBe(400);
			expect(await resp.json()).toEqual(refusal);
			expect(stagedSubmissionCommitOutcomeSchema.safeParse(refusal).success).toBe(true);
		});

		it.each(["Podcast", "TvShow", "NewsOrganisation", "NewsShow"])("passes the 422 Rejected outcome with claimantId and claimantKind %s through unchanged", async (claimantKind) => {
			const rejected = { outcome: "Rejected", parentCreated: false, message: "That owner already belongs to a show.", claimantId: parentId, claimantKind };
			stubAzure(422, rejected);

			const resp = await commit({ kind: "TvShowEpisode", parent: { mode: "new", draft: { name: "Show" } } });

			expect(resp.status).toBe(422);
			expect(await resp.json()).toEqual(rejected);
			expect(stagedSubmissionCommitOutcomeSchema.safeParse(rejected).success).toBe(true);
		});
	});

	describe("responses", () => {
		it("passes a commit outcome with all four per-URL outcomes through unchanged", async () => {
			const outcome = {
				outcome: "Committed", kind: "Film", parentId, childId: id, parentCreated: true, message: "ok",
				urls: [
					{ url: "https://a", outcome: "Attached" },
					{ url: "https://b", outcome: "Conflict", message: "elsewhere" },
					{ url: "https://c", outcome: "NotMatched" },
					{ url: "https://d", outcome: "Failed", message: "boom" }
				]
			};
			stubAzure(202, outcome);
			const app = appWithPermissions("/staged-submissions/:id/commit", "post", postStagedSubmissionCommit, ["curate"]);

			const resp = await app.request(`/staged-submissions/${id}/commit`, { method: "POST", headers: authJsonHeaders, body: JSON.stringify(commitBody) }, testEnv());

			expect(resp.status).toBe(202);
			expect(await resp.json()).toEqual(outcome);
			expect(stagedSubmissionCommitOutcomeSchema.safeParse(outcome).success).toBe(true);
		});

		it("passes a supervised commit's AwaitingSupervisorReview outcome through", async () => {
			const outcome = { outcome: "AwaitingSupervisorReview", parentCreated: false };
			stubAzure(202, outcome);
			const app = appWithPermissions("/staged-submissions/:id/commit", "post", postStagedSubmissionCommit, ["curate:supervised"]);

			const resp = await app.request(`/staged-submissions/${id}/commit`, { method: "POST", headers: authJsonHeaders, body: JSON.stringify(commitBody) }, testEnv());

			expect(resp.status).toBe(202);
			expect(await resp.json()).toEqual(outcome);
		});

		it("discard answers an empty 202 even when Azure sends a body", async () => {
			stubAzure(202, { leaked: "document" });
			const app = appWithPermissions("/staged-submissions/:id/discard", "post", postStagedSubmissionDiscard, ["submit"]);

			const resp = await app.request(`/staged-submissions/${id}/discard`, { method: "POST", headers: authJsonHeaders, body: JSON.stringify({ reason: "dup" }) }, testEnv());

			expect(resp.status).toBe(202);
			expect(await resp.text()).toBe("");
		});

		it("passes the commit-high-confidence rows through", async () => {
			const rows = [{ stagedSubmissionId: id, outcome: "Committed", committed: true, skipped: false, kind: "Episode", parentId, childId: id, parentCreated: true }, { stagedSubmissionId: parentId, committed: false, skipped: true, reason: "Low confidence" }];
			stubAzure(200, rows);
			const app = appWithPermissions("/staged-submissions/commit-high-confidence", "post", postStagedSubmissionsCommitHighConfidence, ["curate"]);

			const resp = await app.request("/staged-submissions/commit-high-confidence", { method: "POST", headers: authJsonHeaders }, testEnv());

			expect(await resp.json()).toEqual(rows);
			// parse strips unpublished fields, so equality proves the ids are in the schema.
			expect(stagedSubmissionBulkResponseSchema.parse(rows)).toEqual(rows);
		});
	});

	describe.each([
		["commit", postStagedSubmissionCommit, "/staged-submissions/:id/commit", "curate", [400, 403, 404, 409, 412, 422, 428]],
		["approve", postStagedSubmissionApprove, "/staged-submissions/:id/approve", "supervise", [403, 404, 409, 412, 428]],
		["return", postStagedSubmissionReturn, "/staged-submissions/:id/return", "supervise", [400, 403, 404, 409, 412, 428]],
		["discard", postStagedSubmissionDiscard, "/staged-submissions/:id/discard", "curate", [400, 404, 409, 412]]
	] as const)("%s error mapping", (_label, handler, path, permission, statuses) => {
		const send = (app: ReturnType<typeof appWithPermissions>) =>
			app.request(path.replace(":id", id), { method: "POST", headers: { ...authJsonHeaders, "If-Match": etag }, body: JSON.stringify({ reason: "r", ...commitBody }) }, testEnv());

		it.each(statuses)("forwards %i with its body", async (status) => {
			stubAzure(status, { outcome: "Conflict", parentCreated: false, message: "m" });
			const resp = await send(appWithPermissions(path, "post", handler, [permission]));
			expect(resp.status).toBe(status);
			expect(await resp.json()).toEqual({ outcome: "Conflict", parentCreated: false, message: "m" });
		});

		it("forwards a 500 from Azure", async () => {
			stubAzure(500, { error: "x" });
			expect((await send(appWithPermissions(path, "post", handler, [permission]))).status).toBe(500);
		});

		it("answers 500 when fetch throws", async () => {
			vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("down"); }));
			const resp = await send(appWithPermissions(path, "post", handler, [permission]));
			expect(resp.status).toBe(500);
			expect(await resp.json()).toEqual({ error: "An error occurred" });
		});

		it("maps an unlisted upstream status to a Worker 500", async () => {
			stubAzure(502, "bad gateway");
			expect((await send(appWithPermissions(path, "post", handler, [permission]))).status).toBe(500);
		});
	});

	it("forwards Azure's 404 when the flag is off, for a permitted caller", async () => {
		stubAzure(404, null);
		const app = appWithPermissions("/staged-submissions", "get", getStagedSubmissions, ["curate"]);

		const resp = await app.request("/staged-submissions", { headers: authJsonHeaders }, testEnv());

		expect(resp.status).toBe(404);
	});

	it("forwards Azure's 400 for an unknown state", async () => {
		stubAzure(400, { Message: "Unknown staged submission state." });
		const app = appWithPermissions("/staged-submissions", "get", getStagedSubmissions, ["curate"]);

		const resp = await app.request("/staged-submissions?state=Nope", { headers: authJsonHeaders }, testEnv());

		expect(resp.status).toBe(400);
	});
});

describe("staged-submissions submittedBy pass-through (RPP #1867)", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});
	const stamp = "2026-12-01T00:00:00Z";
	const base = { id, state: "Staged", source: "Website", submittedUrl: "https://x", normalisedUrls: ["https://x"], createdAt: stamp, updatedAt: stamp, expiresAt: stamp, returns: [] };
	const withBy = { ...base, submittedBy: { subject: "auth0|abc", permission: "submit" } };

	it.each(["curate", "curate:supervised", "supervise"])("list forwards submittedBy verbatim for [%s]", async (permission) => {
		stubAzure(200, [withBy, base]);
		const app = appWithPermissions("/staged-submissions", "get", getStagedSubmissions, [permission]);

		const resp = await app.request("/staged-submissions", { headers: authJsonHeaders }, testEnv());

		expect(resp.status).toBe(200);
		expect(await resp.json()).toEqual([withBy, base]);
	});

	it("GET forwards a body without submittedBy untouched (a submit-only caller gets none, and the Worker adds none)", async () => {
		stubAzure(200, base);
		const app = appWithPermissions("/staged-submissions/:id", "get", getStagedSubmission, ["submit"]);

		const resp = await app.request(`/staged-submissions/${id}`, { headers: authJsonHeaders }, testEnv());

		const body = await resp.json() as Record<string, unknown>;
		expect(body).toEqual(base);
		expect("submittedBy" in body).toBe(false);
	});

	it("GET forwards submittedBy verbatim for a supervise-only caller", async () => {
		stubAzure(200, withBy);
		const app = appWithPermissions("/staged-submissions/:id", "get", getStagedSubmission, ["supervise"]);

		const resp = await app.request(`/staged-submissions/${id}`, { headers: authJsonHeaders }, testEnv());

		expect(await resp.json()).toEqual(withBy);
	});
});

describe("staged-submissions CORS", () => {
	it("allows If-Match in preflight and exposes ETag to browsers", () => {
		expect(corsOptions.allowHeaders).toContain("if-match");
		expect(corsOptions.exposeHeaders).toEqual(expect.arrayContaining(["etag", "X-Origin"]));
	});
});

describe("staged-submissions schemas", () => {
	const stamp = "2026-12-01T00:00:00Z";
	const item = { id, state: "Staged", source: "Discovery", submittedUrl: "https://x", normalisedUrls: ["https://x"], etag, createdAt: stamp, updatedAt: stamp, expiresAt: stamp, returns: [{ returnedAt: stamp, reason: "r" }] };

	it("parses a read model with and without an etag", () => {
		expect(stagedSubmissionSchema.safeParse(item).success).toBe(true);
		const { etag: _etag, ...withoutEtag } = item;
		expect(stagedSubmissionSchema.safeParse(withoutEtag).success).toBe(true);
	});

	it("documents submittedBy as optional {subject, permission}: omitted for a submitter, present for a curator", () => {
		const submittedBy = { subject: "auth0|abc", permission: "curate:supervised" };
		const parsed = stagedSubmissionSchema.safeParse({ ...item, submittedBy });
		expect(parsed.success).toBe(true);
		expect(parsed.success && parsed.data.submittedBy).toEqual(submittedBy);
		expect(stagedSubmissionSchema.safeParse(item).success).toBe(true);
		expect(stagedSubmissionSchema.safeParse({ ...item, submittedBy: { subject: "auth0|abc" } }).success).toBe(false);
		expect(stagedSubmissionSchema.safeParse({ ...item, submittedBy: null }).success).toBe(false);
	});

	it("parses an outcome with and without urls and rejects an unknown url outcome", () => {
		expect(stagedSubmissionCommitOutcomeSchema.safeParse({ outcome: "Committed", parentCreated: false }).success).toBe(true);
		expect(stagedSubmissionCommitOutcomeSchema.safeParse({ outcome: "Committed", parentCreated: false, urls: [{ url: "https://a", outcome: "Attached" }] }).success).toBe(true);
		expect(stagedSubmissionCommitOutcomeSchema.safeParse({ outcome: "Committed", parentCreated: false, urls: [{ url: "https://a", outcome: "Weird" }] }).success).toBe(false);
	});

	it("keeps the command outcome free of read-model fields (CQRS)", () => {
		const keys = Object.keys(stagedSubmissionCommitOutcomeSchema.shape);
		for (const readModelField of ["state", "normalisedUrls", "etag", "submittedUrl", "returns"]) {
			expect(keys).not.toContain(readModelField);
		}
	});

	it("accepts a Film commit with no parent (a Film takes no parent, RPP #1861)", () => {
		expect(stagedSubmissionCommitRequestSchema.safeParse({ kind: "Film" }).success).toBe(true);
		expect(stagedSubmissionCommitRequestSchema.safeParse({ kind: "Film", edits: { title: "T" }, languageDecision: "continue", identityDecision: "continue" }).success).toBe(true);
	});

	it("keeps parent optional for every kind on the wire, as RPP does (RPP refuses a missing parent with 400 InvalidDecision)", () => {
		for (const kind of ["Episode", "TvShowEpisode", "NewsReport"]) {
			expect(stagedSubmissionCommitRequestSchema.safeParse({ kind }).success).toBe(true);
		}
		expect(stagedSubmissionCommitRequestSchema.shape.parent.isOptional()).toBe(true);
	});

	it("accepts a Film that carries a parent so RPP's refusal reaches the client (the Worker does not pre-judge it)", () => {
		expect(stagedSubmissionCommitRequestSchema.safeParse({ kind: "Film", parent: { mode: "existing", id: parentId } }).success).toBe(true);
	});

	it("takes identityDecision values exactly as RPP defines: select, continue, cancel", () => {
		for (const identityDecision of ["select", "continue", "cancel"]) {
			expect(stagedSubmissionCommitRequestSchema.safeParse({ kind: "Film", identityDecision }).success).toBe(true);
		}
		expect(stagedSubmissionCommitRequestSchema.safeParse({ kind: "Film", identityDecision: "maybe" }).success).toBe(false);
	});

	it("does not accept selectedIdentityKey on commit (deferred in RPP #1861)", () => {
		expect(Object.keys(stagedSubmissionCommitRequestSchema.shape)).not.toContain("selectedIdentityKey");
	});

	it("parses the claimed-owner Rejected outcome with claimantId and claimantKind, and keeps them in the schema", () => {
		for (const claimantKind of ["Podcast", "TvShow", "NewsOrganisation", "NewsShow"]) {
			expect(stagedSubmissionCommitOutcomeSchema.safeParse({ outcome: "Rejected", parentCreated: false, message: "owned", claimantId: parentId, claimantKind }).success).toBe(true);
		}
		expect(stagedSubmissionCommitOutcomeSchema.safeParse({ outcome: "Rejected", parentCreated: false, claimantId: "nope" }).success).toBe(false);
		expect(Object.keys(stagedSubmissionCommitOutcomeSchema.shape)).toEqual(expect.arrayContaining(["claimantId", "claimantKind"]));
	});

	it("validates commit requests: existing needs an id, new needs a draft name, no auto-index field", () => {
		const ok = { kind: "TvShowEpisode", parent: { mode: "existing", id: parentId } };
		expect(stagedSubmissionCommitRequestSchema.safeParse(ok).success).toBe(true);
		expect(stagedSubmissionCommitRequestSchema.safeParse({ kind: "NewsReport", parent: { mode: "new", draft: { name: "BBC" } } }).success).toBe(true);
		expect(stagedSubmissionCommitRequestSchema.safeParse({ kind: "Episode", parent: { mode: "existing" } }).success).toBe(false);
		expect(stagedSubmissionCommitRequestSchema.safeParse({ kind: "Movie", parent: ok.parent }).success).toBe(false);
		expect(Object.keys(stagedSubmissionCommitRequestSchema.shape)).not.toContain("indexAllEpisodes");
		expect(stagedSubmissionReasonRequestSchema.safeParse({ reason: "" }).success).toBe(false);
	});
});
