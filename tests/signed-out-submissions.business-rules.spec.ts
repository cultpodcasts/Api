import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	getSignedOutSubmissions,
	postSignedOutSubmissionDismiss,
	postSignedOutSubmissionPromote,
	postSignedOutSubmissionPromotePreview
} from "../src/signedOutSubmissions";
import { signedOutSubmissionPromotePreviewSchema } from "../src/openapiSchemas";
import { signedOutLinkKey } from "../src/signedOutLinkKey";
import { appWithAuthPayload, appWithPermissions, authJsonHeaders, testEnv } from "./honoTestApp";

/** The signed-out queue promote (cultpodcasts/Api#353; RPP route POST StagedSubmissions/promote, RPP #2019). */

const azurePromoteUrl = "https://functions.example/api/StagedSubmissions/promote";
const root = join(__dirname, "..");

/** A D1 look-alike over real SQLite, built from the repo's apiDB migrations, so the SQL actually runs. */
function queueDb(options: { throughMigration?: string; failUpdates?: boolean } = {}) {
	const sqlite = new DatabaseSync(":memory:");
	const dir = join(root, "migrations");
	for (const file of readdirSync(dir).sort()) {
		if (options.throughMigration && file > options.throughMigration) continue;
		sqlite.exec(readFileSync(join(dir, file), "utf8"));
	}
	const d1 = {
		prepare(sql: string) {
			let values: (string | number | null)[] = [];
			const statement = {
				bind(...bound: (string | number | null)[]) {
					values = bound;
					return statement;
				},
				async first<T>() {
					return (sqlite.prepare(sql).get(...values) as T | undefined) ?? null;
				},
				async all<T>() {
					return { results: sqlite.prepare(sql).all(...values) as T[] };
				},
				async run() {
					if (options.failUpdates) throw new Error("D1_ERROR: update failed");
					sqlite.prepare(sql).run(...values);
					return { success: true };
				}
			};
			return statement;
		}
	} as unknown as D1Database;
	const add = (url: string, createdAt = "2026-12-20 10:11:12") => {
		sqlite
			.prepare('INSERT INTO "Submissions" (url, createdAt, ip_address, country, user_agent) VALUES (?, ?, ?, ?, ?)')
			.run(url, createdAt, "203.0.113.9", "GB", "test-agent");
		return Number((sqlite.prepare("SELECT last_insert_rowid() AS id").get() as { id: number }).id);
	};
	const promotedAt = (id: number) =>
		(sqlite.prepare('SELECT promotedAt FROM "Submissions" WHERE id = ?').get(id) as { promotedAt: string | null }).promotedAt;
	const row = (id: number) => sqlite.prepare('SELECT * FROM "Submissions" WHERE id = ?').get(id) as Record<string, unknown> | undefined;
	return { d1, add, promotedAt, row };
}

function stubAzure(status: number, body: unknown) {
	const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
		new Response(body === null ? null : JSON.stringify(body), { status }));
	vi.stubGlobal("fetch", fetchMock);
	return fetchMock;
}

function promote(db: D1Database, id: string | number, permissions: string[] = ["curate"]) {
	const app = appWithPermissions("/signed-out-submissions/:id/promote", "post", postSignedOutSubmissionPromote, permissions);
	return app.request(`/signed-out-submissions/${id}/promote`, { method: "POST", headers: authJsonHeaders }, testEnv({ apiDB: db }));
}

function list(db: D1Database, query = "", permissions: string[] = ["curate"]) {
	const app = appWithPermissions("/signed-out-submissions", "get", getSignedOutSubmissions, permissions);
	return app.request(`/signed-out-submissions${query}`, { headers: authJsonHeaders }, testEnv({ apiDB: db }));
}

function dismiss(db: D1Database, id: string | number, permissions: string[] = ["curate"]) {
	const app = appWithPermissions("/signed-out-submissions/:id/dismiss", "post", postSignedOutSubmissionDismiss, permissions);
	return app.request(`/signed-out-submissions/${id}/dismiss`, { method: "POST", headers: authJsonHeaders }, testEnv({ apiDB: db }));
}

const listedIds = async (db: D1Database) =>
	((await (await list(db)).json()) as { submissions: { id: number }[] }).submissions.map((s) => s.id);

const staged = { outcome: "Staged", staged: { id: "550e8400-e29b-41d4-a716-446655440000", kind: "Episode", confidence: "High" } };
const url = "https://open.spotify.com/episode/abc";

afterEach(() => vi.unstubAllGlobals());

describe("promoting a signed-out submission", () => {
	it("sends only the row's url to Azure with the curator's token, passes the outcome through and marks the row", async () => {
		const queue = queueDb();
		const id = queue.add(url);
		const fetchMock = stubAzure(200, staged);

		const response = await promote(queue.d1, id);

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual(staged);
		expect(fetchMock).toHaveBeenCalledTimes(1);
		const [target, init] = fetchMock.mock.calls[0];
		expect(String(target)).toBe(azurePromoteUrl);
		expect(init!.method).toBe("POST");
		expect(JSON.parse(init!.body as string)).toEqual({ url });
		expect((init!.headers as Record<string, string>).Authorization).toBe("Bearer test-token");
		expect(JSON.stringify(init)).not.toMatch(/203\.0\.113\.9|test-agent/);
		expect(queue.promotedAt(id)).not.toBeNull();
	});

	it.each(["AlreadyStaged", "AlreadyInCatalogue"])("marks the row on a 200 %s", async (outcome) => {
		const queue = queueDb();
		const id = queue.add(url);
		stubAzure(200, { outcome });

		expect((await promote(queue.d1, id)).status).toBe(200);
		expect(queue.promotedAt(id)).not.toBeNull();
	});

	it.each([
		[422, { outcome: "Rejected", message: "BBC news links are not accepted" }],
		[409, { outcome: "InProgress", message: "retry" }],
		[404, null],
		[400, { message: "bad" }],
		[401, null],
		[403, null]
	])("forwards a %i and leaves the row unpromoted", async (status, body) => {
		const queue = queueDb();
		const id = queue.add(url);
		stubAzure(status, body);

		const response = await promote(queue.d1, id);

		expect(response.status).toBe(status);
		if (body) expect(await response.json()).toEqual(body);
		expect(queue.promotedAt(id)).toBeNull();
	});

	it.each([500, 502])("answers 500 to an upstream %i and leaves the row unpromoted", async (status) => {
		const queue = queueDb();
		const id = queue.add(url);
		stubAzure(status, { secret: "stack" });

		const response = await promote(queue.d1, id);

		expect(response.status).toBe(500);
		expect(queue.promotedAt(id)).toBeNull();
	});

	it("leaves the row when a 200 carries no promoted outcome", async () => {
		const queue = queueDb();
		const id = queue.add(url);
		stubAzure(200, { outcome: "Rejected" });

		await promote(queue.d1, id);

		expect(queue.promotedAt(id)).toBeNull();
	});

	it("does not call Azure again for a promoted row", async () => {
		const queue = queueDb();
		const id = queue.add(url);
		const fetchMock = stubAzure(200, staged);
		await promote(queue.d1, id);

		const again = await promote(queue.d1, id);

		expect(again.status).toBe(200);
		expect(await again.json()).toEqual({ outcome: "AlreadyPromoted" });
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it("still answers the outcome when the row cannot be marked, so a retry can mark it", async () => {
		const queue = queueDb({ failUpdates: true });
		const id = queue.add(url);
		stubAzure(200, staged);

		const response = await promote(queue.d1, id);

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual(staged);
		expect(queue.promotedAt(id)).toBeNull();
	});

	it("is 404 for an unknown row and 400 for an id that is not a positive integer, without calling Azure", async () => {
		const queue = queueDb();
		const fetchMock = stubAzure(200, staged);

		expect((await promote(queue.d1, 999)).status).toBe(404);
		for (const bad of ["abc", "0", "-1", "1.5", "99999999999999999999"]) {
			expect((await promote(queue.d1, bad)).status).toBe(400);
		}
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("is 503 and calls nothing while the migration is not applied", async () => {
		const queue = queueDb({ throughMigration: "0001_init.sql" });
		const fetchMock = stubAzure(200, staged);

		expect((await promote(queue.d1, 1)).status).toBe(503);
		expect((await list(queue.d1)).status).toBe(503);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("needs curate: 403 without it and 401 unauthenticated, before the queue is read", async () => {
		const unread = { prepare: vi.fn() } as unknown as D1Database;
		const fetchMock = stubAzure(200, staged);

		for (const permissions of [["submit"], ["supervise"], ["admin"], ["curate:supervised"]]) {
			expect((await promote(unread, 1, permissions)).status).toBe(403);
			expect((await list(unread, "", permissions)).status).toBe(403);
		}
		const anonymous = appWithAuthPayload("/signed-out-submissions/:id/promote", "post", postSignedOutSubmissionPromote, null);
		const response = await anonymous.request(
			"/signed-out-submissions/1/promote", { method: "POST" }, testEnv({ apiDB: unread }));
		expect(response.status).toBe(401);
		expect(unread.prepare).not.toHaveBeenCalled();
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

describe("listing the signed-out queue", () => {
	it("lists unpromoted rows, newest first, with UTC dates and nothing about the submitter", async () => {
		const queue = queueDb();
		const first = queue.add("https://example.com/1");
		const promoted = queue.add("https://example.com/2");
		const last = queue.add("https://example.com/3", "2026-12-21T09:00:00.000+00:00");
		stubAzure(200, staged);
		await promote(queue.d1, promoted);

		const response = await list(queue.d1);

		expect(response.status).toBe(200);
		expect(response.headers.get("cache-control")).toBe("no-store");
		expect(await response.json()).toEqual({
			submissions: [
				{ id: last, url: "https://example.com/3", createdAt: "2026-12-21T09:00:00.000Z", count: 1, firstCreatedAt: "2026-12-21T09:00:00.000Z" },
				{ id: first, url: "https://example.com/1", createdAt: "2026-12-20T10:11:12.000Z", count: 1, firstCreatedAt: "2026-12-20T10:11:12.000Z" }
			],
			hasMore: false
		});
	});

	it("pages with limit and before", async () => {
		const queue = queueDb();
		const ids = [1, 2, 3].map((n) => queue.add(`https://example.com/${n}`));

		const page = await (await list(queue.d1, "?limit=2")).json() as { submissions: { id: number }[]; hasMore: boolean };
		const next = await (await list(queue.d1, `?limit=2&before=${ids[1]}`)).json() as typeof page;

		expect(page.submissions.map((s) => s.id)).toEqual([ids[2], ids[1]]);
		expect(page.hasMore).toBe(true);
		expect(next.submissions.map((s) => s.id)).toEqual([ids[0]]);
		expect(next.hasMore).toBe(false);
	});

	it.each(["?limit=0", "?limit=201", "?limit=x", "?before=0", "?before=x"])("refuses %s", async (query) => {
		expect((await list(queueDb().d1, query)).status).toBe(400);
	});
});

describe("dismissing a signed-out submission (Api#488)", () => {
	const beforeDismiss = "0002_submissions_promoted_at.sql";

	it("answers an empty 202, hides the row from the list and keeps it, without calling Azure", async () => {
		const queue = queueDb();
		const kept = queue.add("https://example.com/1");
		const dismissed = queue.add("https://example.com/2");
		const fetchMock = stubAzure(200, staged);

		const response = await dismiss(queue.d1, dismissed);

		expect(response.status).toBe(202);
		expect(await response.text()).toBe("");
		expect(await listedIds(queue.d1)).toEqual([kept]);
		expect(queue.row(dismissed)).toMatchObject({ url: "https://example.com/2", promotedAt: null });
		expect(queue.row(dismissed)!.dismissedAt).not.toBeNull();
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("is idempotent and keeps the first dismissal time", async () => {
		const queue = queueDb();
		const id = queue.add(url);
		await dismiss(queue.d1, id);
		const first = queue.row(id)!.dismissedAt;

		expect((await dismiss(queue.d1, id)).status).toBe(202);
		expect(queue.row(id)!.dismissedAt).toBe(first);
	});

	it("pages over the rows that are left", async () => {
		const queue = queueDb();
		const ids = [1, 2, 3].map((n) => queue.add(`https://example.com/${n}`));
		await dismiss(queue.d1, ids[1]);

		const page = (await (await list(queue.d1, "?limit=2")).json()) as { submissions: { id: number }[]; hasMore: boolean };

		expect(page.submissions.map((s) => s.id)).toEqual([ids[2], ids[0]]);
		expect(page.hasMore).toBe(false);
	});

	it("is 404 for an unknown row and 400 for an id that is not a positive integer", async () => {
		const queue = queueDb();

		expect((await dismiss(queue.d1, 999)).status).toBe(404);
		for (const bad of ["abc", "0", "-1", "1.5"]) {
			expect((await dismiss(queue.d1, bad)).status).toBe(400);
		}
	});

	it("needs curate: 403 without it and 401 unauthenticated, before the queue is read", async () => {
		const unread = { prepare: vi.fn() } as unknown as D1Database;

		for (const permissions of [["submit"], ["admin"], ["curate:supervised"]]) {
			expect((await dismiss(unread, 1, permissions)).status).toBe(403);
		}
		const anonymous = appWithAuthPayload("/signed-out-submissions/:id/dismiss", "post", postSignedOutSubmissionDismiss, null);
		const response = await anonymous.request("/signed-out-submissions/1/dismiss", { method: "POST" }, testEnv({ apiDB: unread }));
		expect(response.status).toBe(401);
		expect(unread.prepare).not.toHaveBeenCalled();
	});

	it("still lists and promotes before the dismiss migration is applied, and dismiss is 503", async () => {
		const queue = queueDb({ throughMigration: beforeDismiss });
		const id = queue.add(url);
		stubAzure(200, { outcome: "Rejected" });

		expect(await listedIds(queue.d1)).toEqual([id]);
		expect((await promote(queue.d1, id)).status).toBe(200);
		expect((await dismiss(queue.d1, id)).status).toBe(503);
		expect(await listedIds(queue.d1)).toEqual([id]);
	});

	it("does not fall back to the unfiltered list on any other database error", async () => {
		const prepare = vi.fn(() => {
			const statement = {
				bind: () => statement,
				all: async () => {
					throw new Error("D1_ERROR: database is overloaded");
				}
			};
			return statement;
		});

		expect((await list({ prepare } as unknown as D1Database)).status).toBe(503);
		expect(prepare).toHaveBeenCalledTimes(1);
	});

	it("is 503 when the row cannot be updated", async () => {
		const queue = queueDb({ failUpdates: true });
		const id = queue.add(url);

		expect((await dismiss(queue.d1, id)).status).toBe(503);
	});
});

describe("one row per link (cultpodcasts/website#880)", () => {
	const video = "https://www.youtube.com/watch?v=aBcDeF12345";
	const copies = ["https://youtu.be/aBcDeF12345?si=share", "http://m.youtube.com/watch?v=aBcDeF12345&t=30s"];

	function queued() {
		const queue = queueDb();
		const oldest = queue.add(video, "2026-12-01 00:00:00");
		const other = queue.add("https://www.youtube.com/watch?v=abcdef12345");
		const newer = queue.add(copies[0], "2026-12-02 00:00:00");
		const newest = queue.add(copies[1], "2026-12-03 00:00:00");
		return { queue, oldest, other, newer, newest };
	}

	it("Business rule: the same link is one entry with a count, under its newest submission", async () => {
		const { queue, other, newest } = queued();

		const body = (await (await list(queue.d1)).json()) as { submissions: unknown[] };

		expect(body.submissions).toEqual([
			{ id: newest, url: copies[1], createdAt: "2026-12-03T00:00:00.000Z", count: 3, firstCreatedAt: "2026-12-01T00:00:00.000Z" },
			expect.objectContaining({ id: other, count: 1 })
		]);
	});

	it("Business rule: pages count links, not submissions", async () => {
		const { queue, other, newest } = queued();

		const page = (await (await list(queue.d1, "?limit=1")).json()) as { submissions: { id: number }[]; hasMore: boolean };
		const next = (await (await list(queue.d1, `?limit=1&before=${newest}`)).json()) as typeof page;

		expect(page.submissions.map((s) => s.id)).toEqual([newest]);
		expect(page.hasMore).toBe(true);
		expect(next.submissions.map((s) => s.id)).toEqual([other]);
		expect(next.hasMore).toBe(false);
	});

	it("Business rule: dismissing it dismisses every copy and nothing else", async () => {
		const { queue, oldest, other, newer, newest } = queued();

		expect((await dismiss(queue.d1, newest)).status).toBe(202);

		for (const id of [oldest, newer, newest]) expect(queue.row(id)!.dismissedAt).not.toBeNull();
		expect(await listedIds(queue.d1)).toEqual([other]);
	});

	it("Business rule: promoting it sends one url and marks every copy", async () => {
		const { queue, oldest, other, newer, newest } = queued();
		const fetchMock = stubAzure(200, staged);

		await promote(queue.d1, newest);

		expect(fetchMock).toHaveBeenCalledTimes(1);
		for (const id of [oldest, newer, newest]) expect(queue.promotedAt(id)).not.toBeNull();
		expect(queue.promotedAt(other)).toBeNull();
	});

	it("Business rule: a refused promotion leaves every copy", async () => {
		const { queue, newest } = queued();
		stubAzure(422, { outcome: "Rejected", message: "no" });

		await promote(queue.d1, newest);

		expect(((await (await list(queue.d1)).json()) as { submissions: { count: number }[] }).submissions[0].count).toBe(3);
	});

	it.each([
		["https://open.spotify.com/episode/abc?si=1", "https://open.spotify.com/intl-de/episode/abc/"],
		["https://example.com/a?b=2&a=1&utm_source=x", "http://www.example.com/a/?a=1&b=2&fbclid=y"]
	])("Business rule: %s and %s are the same link", (a, b) => {
		expect(signedOutLinkKey(a)).toBe(signedOutLinkKey(b));
	});

	it.each([
		["https://podcasts.apple.com/us/podcast/x/id1?i=2", "https://podcasts.apple.com/us/podcast/x/id1?i=3"],
		["https://example.com/A", "https://example.com/a"],
		["https://example.com/#/one", "https://example.com/#/two"],
		["https://example.com/a?si=1", "https://example.com/a?si=2"],
		["https://youtube.com/playlist?list=a", "https://youtube.com/playlist?list=b"],
		["https://www.youtube.com/embed/videoseries?list=PLa", "https://www.youtube.com/embed/videoseries?list=PLb"],
		["https://www.youtube.com/embed/live_stream?channel=UCa", "https://www.youtube.com/embed/live_stream?channel=UCb"],
		["https://youtube.com/watch?v=short&list=a", "https://youtube.com/watch?v=short&list=b"],
		["not a url", "not a url either"]
	])("Business rule: %s and %s are different links", (a, b) => {
		expect(signedOutLinkKey(a)).not.toBe(signedOutLinkKey(b));
	});
});

describe("previewing a signed-out submission (website#880)", () => {
	const route = "/signed-out-submissions/:id/promote/preview";
	const found = {
		outcome: "NewItem", readable: true, title: "T", publisher: "P", thumbnail: "https://img.example/a.jpg",
		contentKind: "Episode", submitWouldAddLink: false, parent: { mode: "New", kind: "Podcast", name: "P" }, needsAnswers: ["language"]
	};

	function preview(db: D1Database, id: string | number, permissions: string[] = ["curate"]) {
		const app = appWithPermissions(route, "post", postSignedOutSubmissionPromotePreview, permissions);
		return app.request(`/signed-out-submissions/${id}/promote/preview`, { method: "POST", headers: authJsonHeaders }, testEnv({ apiDB: db }));
	}

	it("sends only the row's url to the look-only route, passes the answer through and writes nothing", async () => {
		const queue = queueDb({ failUpdates: true });
		const id = queue.add(url);
		const before = queue.row(id);
		const fetchMock = stubAzure(200, found);

		const response = await preview(queue.d1, id);

		expect(response.status).toBe(200);
		expect(response.headers.get("cache-control")).toBe("no-store");
		expect(await response.json()).toEqual(found);
		expect(fetchMock).toHaveBeenCalledTimes(1);
		const [target, init] = fetchMock.mock.calls[0];
		expect(String(target)).toBe(`${azurePromoteUrl}/preview`);
		expect(JSON.parse(init!.body as string)).toEqual({ url });
		expect(JSON.stringify(init)).not.toMatch(/203\.0\.113\.9|test-agent/);
		expect(queue.row(id)).toEqual(before);
	});

	it.each([400, 404])("forwards a %i", async (status) => {
		const queue = queueDb();
		const id = queue.add(url);
		stubAzure(status, { message: "why" });

		expect((await preview(queue.d1, id)).status).toBe(status);
	});

	it("answers 500 to an upstream failure without its body", async () => {
		const queue = queueDb();
		const id = queue.add(url);
		stubAzure(500, { secret: "stack" });

		const response = await preview(queue.d1, id);

		expect(response.status).toBe(500);
		expect(await response.text()).not.toContain("stack");
	});

	it("needs curate, a known row and a numeric id, and calls Azure for none of the refusals", async () => {
		const queue = queueDb();
		const id = queue.add(url);
		const fetchMock = stubAzure(200, found);

		expect((await preview(queue.d1, id, ["submit"])).status).toBe(403);
		expect((await preview(queue.d1, 999)).status).toBe(404);
		expect((await preview(queue.d1, "abc")).status).toBe(400);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("documents the RPP response shape", () => {
		expect(signedOutSubmissionPromotePreviewSchema.parse(found)).toEqual(found);
	});
});

describe("signed-out submit while the migration is not applied", () => {
	// Prisma returns every column in its model from a create, so a column it knows but D1 does not have breaks the submit.
	it("keeps promotedAt out of the Prisma model", () => {
		expect(readFileSync(join(root, "prisma", "schema.prisma"), "utf8")).not.toMatch(/^\s*(promotedAt|dismissedAt)\b/m);
	});
});
