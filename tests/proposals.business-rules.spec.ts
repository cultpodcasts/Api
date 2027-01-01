import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));
vi.mock("@cfworker/jwt", () => ({ parseJwt: vi.fn() }));

import { parseJwt } from "@cfworker/jwt";
import worker from "../src/index";
import { MCP_PROPOSAL_TOOLS } from "../src/mcpProposalTools";
import { isSupervisedProposalRequest, markMcpProposalRequest } from "../src/mcpSupervisedSignIn";
import { MAX_PENDING_PROPOSALS } from "../src/proposals";
import { testEnv } from "./support/honoRoute";
import { d1, proposalsDatabase } from "./support/proposalsD1";

/** cultpodcasts/Api#569: an agent proposes episode changes; nothing changes until a person approves. */

const API = "https://api.cultpodcasts.com";
const API_AUD = "https://api.cultpodcasts.com/";
const MCP_AUD = "https://api.cultpodcasts.com/mcp";
const PODCAST = "1a000000-0000-4000-8000-000000000001";
const EPISODE = "2b000000-0000-4000-8000-000000000001";
const OTHER = "3c000000-0000-4000-8000-000000000001";
const SUPERVISORS_CLAIM = "https://api.cultpodcasts.com/supervisors";

const person = (sub: string, permissions: string[], extra: Record<string, unknown> = {}) =>
	({ sub, azp: "web", aud: API_AUD, permissions, scope: permissions.join(" "), ...extra });
const AGENT = person("auth0|agent", ["curate", "curate:supervised"]);
const ADMIN = person("auth0|admin", ["admin", "curate"]);
const SUPERVISOR = person("auth0|boss", ["supervise", "curate"]);
const AGENT_MCP = person("auth0|agent", ["use:mcp", "curate", "curate:supervised"], { aud: MCP_AUD, azp: "connector" });

let episodes: Record<string, Record<string, unknown>>;
let written: { path: string; body: unknown }[];
let patchStatus: number;
let backendApply: () => Response;
let applyCalls: { path: string; body: unknown; row: Record<string, any> }[];
let sqlite: DatabaseSync;

const env = () => testEnv({
	auth0Audience: API_AUD,
	apiDB: d1(sqlite),
	mcpAuditDB: { prepare: () => ({ bind: () => ({ run: async () => ({ meta: { changes: 1 } }) }) }) } as unknown as D1Database
});

/** As the real check does: a token is valid only for its own audience. */
function signedIn(payload: { aud: string }) {
	vi.mocked(parseJwt).mockImplementation(async (_token, _issuer, audience) =>
		(payload.aud === audience ? { valid: true, payload } : { valid: false }) as never);
}

async function call(as: ReturnType<typeof person>, path: string, body?: unknown) {
	signedIn(as);
	return worker.fetch(new Request(`${API}${path}`, {
		method: body === undefined ? "GET" : "POST",
		headers: { Authorization: "Bearer token", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
		body: body === undefined ? undefined : JSON.stringify(body)
	}), env(), { waitUntil: () => {} } as unknown as ExecutionContext);
}

const item = (changes: Record<string, unknown>, episodeId = EPISODE) =>
	({ podcastId: PODCAST, episodeId, reason: "Wrong on the card", changes });

async function submit(as: ReturnType<typeof person>, items: unknown[], key = "run-1") {
	const response = await call(as, "/proposals", { idempotencyKey: key, items });
	return { status: response.status, body: await response.json() as { results: any[] } };
}

async function held(changes: Record<string, unknown>, as = AGENT, key = "run-1"): Promise<string> {
	const { body } = await submit(as, [item(changes)], key);
	expect(body.results[0].status).toBe("held");
	return body.results[0].proposalId;
}

const row = (id: string) => sqlite.prepare('SELECT * FROM "proposals" WHERE id = ?').get(id) as Record<string, any>;

beforeEach(() => {
	sqlite = proposalsDatabase();
	backendApply = () => new Response(null, { status: 202 });
	applyCalls = [];
	// The backend's supervised read (RPP#2260), plus one field of the full read that must not reach a proposal.
	const episode = {
		podcastId: PODCAST, podcastName: "A show", contentKind: "Episode", title: "Old title", description: "Old",
		subjects: ["One"], searchTerms: null, ignored: false, removed: false, tweeted: true
	};
	episodes = { [EPISODE]: { id: EPISODE, ...episode }, [OTHER]: { id: OTHER, ...episode } };
	written = [];
	patchStatus = 202;
	vi.stubGlobal("fetch", vi.fn(async (input: URL | string, init?: RequestInit) => {
		const path = new URL(String(input)).pathname;
		const id = path.split("/").pop()!;
		if (path.startsWith("/api/proposal/")) {
			applyCalls.push({ path, body: init?.body, row: row(path.split("/")[3]) });
			return backendApply();
		}
		if (init?.method === "PATCH") {
			written.push({ path, body: JSON.parse(String(init.body)) });
			return new Response(patchStatus === 202 ? "{}" : "no", { status: patchStatus });
		}
		return episodes[id] ? Response.json(episodes[id]) : new Response(null, { status: 404 });
	}));
});

afterEach(() => vi.unstubAllGlobals());

describe("submitting", () => {
	it("holds the change with the backend's own current value and writes nothing", async () => {
		const id = await held({ title: "New title" });
		expect(JSON.parse(row(id).changes)).toEqual({ title: { before: "Old title", after: "New title" } });
		expect(row(id).status).toBe("pending");
		expect(written).toEqual([]);
	});

	it("is for supervised curators only", async () => {
		expect((await submit(ADMIN, [item({ title: "x" })])).status).toBe(403);
	});

	it("refuses a field outside the allow-list, an empty title and a change that changes nothing, item by item", async () => {
		const { body } = await submit(AGENT, [
			item({ posted: true }), item({ title: " " }), item({ title: "Old title" }), item({ ignored: true }, OTHER)
		]);
		expect(body.results.map((r) => r.status)).toEqual(["refused", "refused", "refused", "held"]);
		expect(sqlite.prepare('SELECT COUNT(*) AS n FROM "proposals"').get()).toEqual({ n: 1 });
	});

	it.each(["NewsReport", "TvShowEpisode", "Film", undefined])("refuses an item whose kind is %s", async (contentKind) => {
		episodes[EPISODE].contentKind = contentKind;
		const { body } = await submit(AGENT, [item({ title: "New title" })]);
		expect(body.results[0]).toMatchObject({ status: "refused", error: "Not a podcast episode" });
		expect(sqlite.prepare('SELECT COUNT(*) AS n FROM "proposals"').get()).toEqual({ n: 0 });
	});

	it("takes at most 20 items", async () => {
		expect((await submit(AGENT, Array.from({ length: 21 }, () => item({ ignored: true })))).status).toBe(400);
	});

	it("returns the same proposal for the same key and item, and refuses the key for another item", async () => {
		const id = await held({ title: "New title" });
		expect(await held({ title: "New title" })).toBe(id);
		const { body } = await submit(AGENT, [item({ title: "Another" })]);
		expect(body.results[0].status).toBe("refused");
	});

	it("replaces the submitter's own pending proposal for the same field, and no one else's", async () => {
		const first = await held({ title: "A", ignored: true });
		const theirs = await held({ title: "B" }, person("auth0|other", ["curate", "curate:supervised"]), "theirs");
		const { body } = await submit(AGENT, [item({ title: "C" })], "run-2");
		expect(body.results[0].superseded).toEqual([{ id: first, fields: ["title", "ignored"] }]);
		expect(row(first).status).toBe("superseded");
		expect(row(theirs).status).toBe("pending");
	});

	it("stops at the cap of waiting proposals", async () => {
		const insert = sqlite.prepare(
			'INSERT INTO "proposals" (id, type, parent_id, target_id, changes, reason, submitter, idempotency_key, item_index, item_hash, status, created_at) ' +
			"VALUES (?, 'episode', 'p', 't', '{}', 'r', 's', 'k', ?, 'h', 'pending', 'now')");
		for (let i = 0; i < MAX_PENDING_PROPOSALS; i++) insert.run(`r${i}`, i);
		const { body } = await submit(AGENT, [item({ title: "x" })]);
		expect(body.results[0].status).toBe("refused");
	});
});

describe("who may decide", () => {
	const approve = async (as: ReturnType<typeof person>, id: string) => (await call(as, `/proposals/${id}/approve`, {})).status;
	const named = person("auth0|agent", ["curate", "curate:supervised"], { [SUPERVISORS_CLAIM]: ["auth0|named"] });

	it("an admin always may", async () => {
		expect(await approve(ADMIN, await held({ title: "n" }, named))).toBe(202);
	});

	it("any supervisor may when none are named", async () => {
		expect(await approve(SUPERVISOR, await held({ title: "n" }))).toBe(202);
	});

	it("only a named supervisor may when some are named", async () => {
		const id = await held({ title: "n" }, named);
		expect(await approve(SUPERVISOR, id)).toBe(404);
		expect(await approve(person("auth0|named", ["supervise", "curate"]), id)).toBe(202);
	});

	it("never the submitter's own, a supervised curator, a plain curator or a machine", async () => {
		const id = await held({ title: "n" });
		expect(await approve(person("auth0|agent", ["supervise", "curate"]), id)).toBe(404);
		expect(await approve(person("auth0|x", ["supervise", "curate", "curate:supervised"]), id)).toBe(404);
		expect(await approve(person("auth0|x", ["admin", "curate", "curate:supervised"]), id)).toBe(404);
		expect(await approve(person("auth0|x", ["curate"]), id)).toBe(403);
		expect(await approve(person("client@clients", ["admin", "curate"], { gty: "client-credentials" }), id)).toBe(404);
		expect(written).toEqual([]);
	});

});

/** cultpodcasts/Api#603: a supervisor without curate sends the id; the backend reads the claim and writes. */
describe("approving without curate", () => {
	const BOSS = person("auth0|boss", ["supervise"]);
	const approve = (id: string, body: unknown = {}, as = BOSS) => call(as, `/proposals/${id}/approve`, body);
	const stored = () => held({ title: "New title", removed: true });

	it("sends the backend the id alone, with the claim naming the approver, and records it applied", async () => {
		const id = await stored();
		expect((await approve(id)).status).toBe(202);
		expect(applyCalls).toHaveLength(1);
		expect(applyCalls[0].path).toBe(`/api/proposal/${id}/apply`);
		expect(applyCalls[0].body).toBeUndefined();
		expect(applyCalls[0].row).toMatchObject({ status: "applying", decided_by: "auth0|boss" });
		expect(row(id)).toMatchObject({ status: "applied", decided_by: "auth0|boss" });
		expect(JSON.parse(row(id).applied)).toEqual({ title: "New title", removed: true });
		expect(written).toEqual([]);
	});

	it.each([{ title: "Mine" }, {}, null])("cannot change the values (changes %j)", async (changes) => {
		const id = await stored();
		expect((await approve(id, { changes })).status).toBe(403);
		expect(row(id).status).toBe("pending");
		expect(applyCalls).toEqual([]);
	});

	it.each<[string, ReturnType<typeof person>, number]>([
		["the submitter", person("auth0|agent", ["supervise"]), 404],
		["a supervised curator", person("auth0|x", ["supervise", "curate:supervised"]), 404],
		["a machine", person("client@clients", ["admin", "supervise"], { gty: "client-credentials" }), 404],
		["a plain signed-in caller", person("auth0|x", []), 403]
	])("is not open to %s", async (_who, as, status) => {
		const id = await stored();
		expect((await approve(id, {}, as)).status).toBe(status);
		expect(row(id).status).toBe("pending");
		expect(applyCalls).toEqual([]);
	});

	it("is not open to a supervisor who was not named", async () => {
		const id = await held({ title: "n" }, person("auth0|agent", ["curate", "curate:supervised"], { [SUPERVISORS_CLAIM]: ["auth0|named"] }));
		expect((await approve(id)).status).toBe(404);
		expect(applyCalls).toEqual([]);
	});

	it("marks it stale with the proposed fields the backend found, and nothing else", async () => {
		const id = await stored();
		backendApply = () => Response.json({ status: "stale", current: { title: "Moved", removed: false, tweeted: true } }, { status: 409 });
		const response = await approve(id);
		expect(response.status).toBe(409);
		expect(await response.json()).toEqual({ status: "stale", current: { title: "Moved", removed: false } });
		expect(row(id).status).toBe("stale");
	});

	it.each([400, 401, 403, 404, 409])("leaves it waiting when the backend answers %i", async (status) => {
		const id = await stored();
		backendApply = () => new Response("no", { status });
		expect((await approve(id)).status).toBe(status === 400 || status === 404 ? 502 : status);
		expect(row(id)).toMatchObject({ status: "pending", claimed_at: null, decided_by: null, applied: null });
	});

	it.each([[422, 422], [500, 502], [503, 502]])("records a backend %i as failed", async (status, answered) => {
		const id = await stored();
		backendApply = () => new Response("no", { status });
		expect((await approve(id)).status).toBe(answered);
		expect(row(id).status).toBe("failed");
	});

	it("leaves a later claim alone when its own request is overtaken", async () => {
		const id = await stored();
		backendApply = () => {
			sqlite.prepare('UPDATE "proposals" SET claimed_at = ?, decided_by = ? WHERE id = ?').run("2999-01-01T00:00:00.000Z", "auth0|later", id);
			return new Response(null, { status: 404 });
		};
		await approve(id);
		expect(row(id)).toMatchObject({ status: "applying", decided_by: "auth0|later" });
	});

	it("does not name an approver on a claim the Worker applies itself", async () => {
		const id = await held({ title: "n" });
		vi.mocked(fetch).mockImplementationOnce(async () => {
			expect(row(id)).toMatchObject({ status: "applying", decided_by: null });
			return new Response(null, { status: 403 });
		});
		expect((await call(ADMIN, `/proposals/${id}/approve`, {})).status).toBe(403);
	});
});

describe("approving", () => {
	it("applies only the proposed fields through the episode update, once", async () => {
		const id = await held({ title: "New title", removed: true });
		expect((await call(ADMIN, `/proposals/${id}/approve`, {})).status).toBe(202);
		expect(written).toEqual([{ path: `/api/episode/${PODCAST}/${EPISODE}`, body: { title: "New title", removed: true } }]);
		expect((await call(ADMIN, `/proposals/${id}/approve`, {})).status).toBe(409);
		expect(written).toHaveLength(1);
	});

	it("writes the approver's edit and keeps the suggestion", async () => {
		const id = await held({ title: "Suggested" });
		expect((await call(ADMIN, `/proposals/${id}/approve`, { changes: { title: "Edited" } })).status).toBe(202);
		expect(written[0].body).toEqual({ title: "Edited" });
		expect(JSON.parse(row(id).changes).title.after).toBe("Suggested");
		expect(JSON.parse(row(id).applied)).toEqual({ title: "Edited" });
	});

	it("refuses an edit to a field that was not proposed or is not allowed", async () => {
		const id = await held({ title: "Suggested" });
		expect((await call(ADMIN, `/proposals/${id}/approve`, { changes: { removed: true } })).status).toBe(400);
		expect((await call(ADMIN, `/proposals/${id}/approve`, { changes: { posted: true } })).status).toBe(400);
		expect(row(id).status).toBe("pending");
		expect(written).toEqual([]);
	});

	it("writes nothing and marks it stale when a field moved meanwhile", async () => {
		const id = await held({ title: "New title" });
		episodes[EPISODE].title = "Changed by someone";
		const response = await call(ADMIN, `/proposals/${id}/approve`, {});
		expect(response.status).toBe(409);
		expect(await response.json()).toEqual({ status: "stale", current: { title: "Changed by someone" } });
		expect(row(id).status).toBe("stale");
		expect(written).toEqual([]);
	});

	it("records a refused update as failed", async () => {
		const id = await held({ title: "New title" });
		patchStatus = 409;
		expect((await call(ADMIN, `/proposals/${id}/approve`, {})).status).toBe(422);
		expect(row(id).status).toBe("failed");
	});

	it("rejects with a note and writes nothing", async () => {
		const id = await held({ title: "New title" });
		expect((await call(ADMIN, `/proposals/${id}/reject`, { note: "No" })).status).toBe(202);
		expect(row(id)).toMatchObject({ status: "rejected", note: "No" });
		expect(written).toEqual([]);
	});
});

describe("listing", () => {
	it("shows the submitter their own, flags removal and counts what the caller can decide", async () => {
		await held({ removed: true });
		const mine = await (await call(AGENT, "/proposals")).json() as any;
		expect(mine.proposals).toHaveLength(1);
		expect(mine.pendingCount).toBe(0);
		const admins = await (await call(ADMIN, "/proposals")).json() as any;
		expect(admins.pendingCount).toBe(1);
		expect(admins.proposals[0]).toMatchObject({ removesEpisode: true, canDecide: true, podcastName: "A show" });
		const other = await (await call(person("auth0|other", ["curate", "curate:supervised"]), "/proposals")).json() as any;
		expect(other.proposals).toEqual([]);
	});
});

describe("the MCP sign-in", () => {
	async function rpc(method: string, params?: unknown) {
		const response = await call(AGENT_MCP, "/mcp", { jsonrpc: "2.0", id: 1, method, params });
		return (await response.json() as { result: any }).result;
	}

	it("offers the three proposal tools and no way to decide", async () => {
		const names = (await rpc("tools/list")).tools.map((t: { name: string }) => t.name);
		for (const tool of MCP_PROPOSAL_TOOLS) expect(names).toContain(tool.name);
		expect(names.filter((n: string) => /approve|reject/.test(n))).toEqual([]);
	});

	it("submits and reads through the tools, returning proposable fields only", async () => {
		const fields = await rpc("tools/call", { name: "get_episode_edit_fields", arguments: { podcastId: PODCAST, episodeId: EPISODE } });
		expect(JSON.parse(fields.content[0].text)).not.toHaveProperty("tweeted");
		const submitted = await rpc("tools/call", {
			name: "proposal_submit", arguments: { idempotencyKey: "k", items: [item({ title: "New title" })] }
		});
		expect(JSON.parse(submitted.content[0].text).results[0].status).toBe("held");
		const listed = await rpc("tools/call", { name: "proposals_list", arguments: {} });
		expect(JSON.parse(listed.content[0].text).proposals).toHaveLength(1);
	});

	it("cannot reach the routes directly, and its marked calls never include approve or reject", async () => {
		expect((await call(AGENT_MCP, "/proposals")).status).toBe(401);
		for (const path of [`/proposals/${EPISODE}/approve`, `/proposals/${EPISODE}/reject`]) {
			const request = markMcpProposalRequest(new Request(`${API}${path}`, { method: "POST" }));
			expect(isSupervisedProposalRequest(request, path)).toBe(false);
		}
	});
});
