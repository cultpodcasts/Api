import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));
vi.mock("@cfworker/jwt", () => ({ parseJwt: vi.fn() }));

import { parseJwt } from "@cfworker/jwt";
import worker from "../src/index";
import { testEnv } from "./support/honoRoute";

/** cultpodcasts/Api#538: Discovery curation on /mcp, for supervised curators only. */

const REPORT = "1a000000-0000-4000-8000-000000000001";
const NEW_REPORT = "1a000000-0000-4000-8000-000000000002";
const FIRST = "2b000000-0000-4000-8000-000000000001";
const SECOND = "2b000000-0000-4000-8000-000000000002";
const SUBMISSION = "3c000000-0000-4000-8000-000000000001";

const perms = ["read:mcp", "curate", "curate:supervised"];
const SUPERVISED = { gty: "client_credentials", sub: "bot@clients", azp: "bot", scope: perms.join(" "), permissions: perms };

const card = (id: string, name: string) => ({
	id,
	showName: "Synthetic Show",
	episodeName: name,
	episodeDescription: "A long description",
	released: "2026-01-02T03:04:05Z",
	urls: { spotify: "https://open.spotify.com/episode/x" },
	subjects: ["A Subject"],
	matchingPodcasts: [{ id: REPORT, name: "Synthetic Show", visible: true, visibleEpisodes: 3, defaultSubject: "A Subject", language: "es" }]
});
const curation = { ids: [REPORT], results: [card(FIRST, "One"), card(SECOND, "Two")], hiddenCount: 1, awaitingReview: [] };
const room = {
	pendingDocumentIds: [NEW_REPORT],
	votesByResultId: { [FIRST]: { votes: [{ userId: "auth0|someone", role: "curate", at: "2026-01-02T00:00:00Z" }] } }
};

type Sent = { path: string; method: string; body?: any };

function auditDb() {
	const writes: unknown[][] = [];
	const db = {
		prepare: () => ({
			bind: (...values: unknown[]) => ({
				run: async () => {
					writes.push(values);
					return { meta: { changes: 1 } };
				}
			})
		})
	} as unknown as D1Database;
	return { db, writes };
}

async function call(
	name: string,
	input: unknown,
	options: { payload?: object; status?: number; reply?: unknown; db?: D1Database | null } = {}
) {
	vi.mocked(parseJwt).mockImplementation(async () => ({ valid: true, payload: options.payload ?? SUPERVISED }) as never);
	const audit = auditDb();
	const sent: Sent[] = [];
	vi.stubGlobal("fetch", vi.fn(async (url: unknown, init?: RequestInit) => {
		const { pathname, search } = new URL(String(url));
		sent.push({ path: pathname + search, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : undefined });
		return new Response(JSON.stringify(options.reply ?? curation), { status: options.status ?? 200 });
	}));
	const durable = {
		idFromName: () => "room",
		get: () => ({ fetch: async () => new Response(JSON.stringify(room)) })
	};
	const env = testEnv({
		...(options.db === null ? {} : { mcpAuditDB: options.db ?? audit.db }),
		DISCOVERY_CURATION_DURABLE_OBJECT: durable as never
	});
	const request = new Request("https://api.test/mcp", {
		method: "POST",
		headers: { "content-type": "application/json", Authorization: "Bearer m2m" },
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: input } })
	});
	const response = await worker.fetch(request, env);
	const reply = (await response.json()) as any;
	const text: string = reply.result?.content[0].text ?? "";
	return { result: reply.result, text, json: () => JSON.parse(text), sent, audit, status: response.status };
}

const submit = {
	reportIds: [REPORT],
	resultIds: [FIRST],
	idempotencyKey: "run-1",
	submissionNote: "Checked the transcripts",
	items: [{ resultId: FIRST, confidence: "keep", note: "On topic", languageCode: "es", nonCanonicalSubjects: ["A Group"] }],
	subjectSuggestions: [{ resultId: FIRST, subject: "A Subject", reason: "Named", matchedTerms: [] }]
};
const held = { status: 202, reply: { submissionId: SUBMISSION, status: "Pending" } };

beforeEach(() => {
	vi.mocked(parseJwt).mockReset();
	vi.spyOn(console, "log").mockImplementation(() => {});
	vi.spyOn(console, "warn").mockImplementation(() => {});
	vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("who may use the discovery tools", () => {
	const without = (permission: string) => {
		const left = perms.filter((p) => p !== permission);
		return { ...SUPERVISED, permissions: left, scope: left.join(" ") };
	};

	it.each(["discovery_room", "discovery_submissions", "discovery_submit"])("%s refuses a plain curator", async (name) => {
		const { result, sent } = await call(name, name === "discovery_submit" ? submit : {}, { payload: without("curate:supervised") });

		expect(result.isError).toBe(true);
		expect(sent).toEqual([]);
	});

	it("refuses a caller without curate", async () => {
		const { result, sent } = await call("discovery_room", {}, { payload: without("curate") });

		expect(result.isError).toBe(true);
		expect(sent).toEqual([]);
	});

	it("refuses a person's sign-in, whose token the discovery routes do not take", async () => {
		const person = { sub: "auth0|person", aud: "https://api.cultpodcasts.com/mcp", permissions: ["use:mcp", "admin", "curate", "curate:supervised"] };
		vi.mocked(parseJwt).mockReset();
		const { result, sent } = await call("discovery_submit", submit, { payload: person });

		expect(result?.isError ?? true).toBe(true);
		expect(sent).toEqual([]);
	});

	it("offers no review, apply or merge tool", async () => {
		vi.mocked(parseJwt).mockImplementation(async () => ({ valid: true, payload: SUPERVISED }) as never);
		const response = await worker.fetch(new Request("https://api.test/mcp", {
			method: "POST",
			headers: { "content-type": "application/json", Authorization: "Bearer m2m" },
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" })
		}), testEnv());
		const names = ((await response.json()) as any).result.tools.map((t: { name: string }) => t.name);

		expect(names.filter((n: string) => n.startsWith("discovery_"))).toEqual(["discovery_room", "discovery_submissions", "discovery_submit"]);
	});
});

describe("discovery_room", () => {
	it("returns the cards, hidden ones included, with report ids, ticks and newer reports", async () => {
		const { result, json, sent } = await call("discovery_room", {});

		expect(result.isError).toBe(false);
		expect(sent).toEqual([{ path: "/api/DiscoveryCuration?includeHidden=true", method: "GET", body: undefined }]);
		const out = json();
		expect(out).toMatchObject({ reportIds: [REPORT], newerReportIds: [NEW_REPORT], total: 2, hiddenCount: 1, nextOffset: null });
		expect(out.cards[0]).toEqual({ ...card(FIRST, "One"), ticks: ["curate"] });
		expect(result.content[0].text).not.toContain("auth0|someone");
	});

	it("pages, and in compact mode leaves out descriptions but keeps the podcast's subject and language", async () => {
		const { json } = await call("discovery_room", { compact: true, limit: 1 });

		const out = json();
		expect(out.nextOffset).toBe(1);
		expect(out.cards).toHaveLength(1);
		expect(out.cards[0].episodeDescription).toBeUndefined();
		expect(out.cards[0].matchingPodcasts[0]).toMatchObject({ defaultSubject: "A Subject", language: "es" });
	});

	it("needs the first page's report ids for a later page, and refuses one once the reports have changed", async () => {
		expect((await call("discovery_room", { offset: 1 })).sent).toEqual([]);
		expect((await call("discovery_room", { offset: 1, reportIds: [REPORT] })).json().cards[0].id).toBe(SECOND);

		const changed = await call("discovery_room", { offset: 1, reportIds: [NEW_REPORT] });

		expect(changed.result.isError).toBe(true);
		expect(changed.text).toContain("offset 0");
	});
});

describe("discovery_room, by report (Api#554)", () => {
	const OTHER_REPORT = "1a000000-0000-4000-8000-000000000003";
	const byReport = {
		...curation,
		ids: [REPORT, OTHER_REPORT],
		results: [
			{ ...card(FIRST, "One"), reportId: REPORT },
			{ ...card(SECOND, "Two"), reportId: OTHER_REPORT }
		]
	};

	it("gives each card its report, compact or not, and counts the cards of every open report", async () => {
		const { json } = await call("discovery_room", { compact: true }, { reply: byReport });

		expect(json().cards.map((c: any) => c.reportId)).toEqual([REPORT, OTHER_REPORT]);
		expect(json().reports).toEqual([{ reportId: REPORT, cards: 1 }, { reportId: OTHER_REPORT, cards: 1 }]);
	});

	it("reads only the cards of the reports asked for, while reportIds still lists every open report", async () => {
		const { json } = await call("discovery_room", { cardsOfReports: [OTHER_REPORT] }, { reply: byReport });

		expect(json()).toMatchObject({ reportIds: [REPORT, OTHER_REPORT], total: 1, nextOffset: null });
		expect(json().cards.map((c: any) => c.id)).toEqual([SECOND]);
	});

	it("refuses a report that is not open", async () => {
		const { result, text } = await call("discovery_room", { cardsOfReports: [NEW_REPORT] }, { reply: byReport });

		expect(result.isError).toBe(true);
		expect(text).toContain("not open");
	});

	it("says so, and returns no cards, while the backend does not give a card's report", async () => {
		expect((await call("discovery_room", {})).json().reports).toBeUndefined();

		const { result, text } = await call("discovery_room", { cardsOfReports: [REPORT] });

		expect(result.isError).toBe(true);
		expect(text).toContain("does not yet say");
	});
});

describe("discovery_submit", () => {
	it("always sends the idempotency key with the notes, and answers a command outcome", async () => {
		const { result, json, sent } = await call("discovery_submit", submit, held);

		expect(result.isError).toBe(false);
		expect(sent).toHaveLength(1);
		expect(sent[0]).toEqual({
			path: "/api/DiscoveryCuration",
			method: "POST",
			body: {
				ids: [REPORT],
				resultIds: [FIRST],
				idempotencyKey: "run-1",
				submissionNote: submit.submissionNote,
				submitterItems: submit.items,
				subjectSuggestions: submit.subjectSuggestions
			}
		});
		expect(json()).toEqual({
			status: "held",
			submissionId: SUBMISSION,
			counts: { reports: 1, accepted: 1, notes: 1, subjectSuggestions: 1 }
		});
	});

	it("answers each card's outcome when the picks were staged, without an error's text", async () => {
		const reply = {
			message: "Success",
			errorsOccurred: true,
			results: [
				{ discoveryItemId: FIRST, message: "Staged", stagedSubmissionId: SUBMISSION, podcastId: null, error: null },
				{ discoveryItemId: REPORT, message: "NeedsCurator", error: "The podcast is removed." },
				{ discoveryItemId: SUBMISSION, message: "Error", error: "SomeException: internal detail" }
			]
		};

		const { result, json, text, audit } = await call("discovery_submit", submit, { status: 200, reply });

		expect(result.isError).toBe(false);
		expect(json()).toEqual({
			status: "staged",
			counts: { reports: 1, accepted: 1, notes: 1, subjectSuggestions: 1 },
			errorsOccurred: true,
			results: [
				{ resultId: FIRST, outcome: "Staged", stagedSubmissionId: SUBMISSION },
				{ resultId: REPORT, outcome: "NeedsCurator", reason: "The podcast is removed." },
				{ resultId: SUBMISSION, outcome: "Error" }
			]
		});
		expect(text).not.toContain("internal detail");
		expect(JSON.stringify(audit)).toContain("stagedSubmissionIds");
	});

	it("is an error when no picked card could be staged", async () => {
		const reply = { errorsOccurred: true, results: [{ discoveryItemId: FIRST, message: "Error" }] };

		const { result, json } = await call("discovery_submit", submit, { status: 200, reply });

		expect(result.isError).toBe(true);
		expect(json().status).toBe("staged");
	});

	it("does not take another 200 answer for a staged one", async () => {
		const reply = { errorsOccurred: false, results: [{ discoveryItemId: FIRST, message: "Success" }] };

		const { result, json } = await call("discovery_submit", submit, { status: 200, reply });

		expect(result.isError).toBe(true);
		expect(json().status).toBe("unknown");
	});

	it("closes an empty round only when asked to, still with a key", async () => {
		const bare = { reportIds: [REPORT], resultIds: [], idempotencyKey: "empty-1" };
		expect((await call("discovery_submit", bare, held)).sent).toEqual([]);

		const closed = await call("discovery_submit", { ...bare, emptyRound: true }, held);

		expect(closed.sent[0].body).toEqual({ ids: [REPORT], resultIds: [], idempotencyKey: "empty-1" });
	});

	it.each([
		["no key", { ...submit, idempotencyKey: undefined }],
		["no report ids", { ...submit, reportIds: [] }],
		["an id that is not a GUID", { ...submit, resultIds: ["one"] }],
		["an argument the tool does not have", { ...submit, apply: true }]
	])("sends nothing for %s", async (_name, input) => {
		const { result, sent } = await call("discovery_submit", input, held);

		expect(result.isError).toBe(true);
		expect(sent).toEqual([]);
	});

	it("passes on the reason and the caller's own submissions for reports already held", async () => {
		const { result, json } = await call("discovery_submit", submit, {
			status: 409,
			reply: { message: "One or more reports are not available for curation.", documentIds: [REPORT], submissionIds: [SUBMISSION], other: "x" }
		});

		expect(result.isError).toBe(true);
		expect(json()).toMatchObject({ status: "conflict", documentIds: [REPORT], submissionIds: [SUBMISSION] });
		expect(result.content[0].text).not.toContain("other");
	});

	it("does not pass on a failure's body, and says the outcome is not known", async () => {
		const { json, result } = await call("discovery_submit", submit, { status: 500, reply: { error: "secret detail" } });

		expect(json().status).toBe("unknown");
		expect(result.content[0].text).not.toContain("secret detail");
	});

	it("is recorded with the ids and without the notes, and does not run when it cannot be recorded", async () => {
		const { audit } = await call("discovery_submit", submit, held);
		const stored = JSON.stringify(audit.writes);
		expect(stored).toContain(FIRST);
		expect(stored).not.toContain(submit.submissionNote);
		expect(stored).not.toContain("On topic");

		const unrecorded = await call("discovery_submit", submit, { ...held, db: null });

		expect(unrecorded.result.isError).toBe(true);
		expect(unrecorded.sent).toEqual([]);
	});
});

describe("discovery_submissions", () => {
	it("lists the newest first, as the backend orders them, up to the limit", async () => {
		const reply = { view: "submitter", pendingCount: 1, submissions: [{ id: SUBMISSION }, { id: REPORT }] };
		const { json, sent } = await call("discovery_submissions", { limit: 1 }, { reply });

		expect(sent[0].path).toBe("/api/DiscoverySubmissions");
		expect(json()).toEqual({ view: "submitter", pendingCount: 1, total: 2, submissions: [{ id: SUBMISSION }] });
	});

	it("shows one submission with the cards accepted or written about, without the review token", async () => {
		const reply = {
			id: SUBMISSION,
			status: "Pending",
			etag: "\"1\"",
			canReview: false,
			submitterAcceptedResultIds: [FIRST],
			submissionNote: "n",
			reports: [{ id: REPORT, state: "PendingSupervisor", results: [card(FIRST, "One"), card(SECOND, "Two")] }]
		};
		const { json, sent } = await call("discovery_submissions", { id: SUBMISSION }, { reply });

		expect(sent[0].path).toBe(`/api/DiscoverySubmissions/${SUBMISSION}`);
		const out = json();
		expect(out.etag).toBeUndefined();
		expect(out.submissionNote).toBe("n");
		expect(out.reports[0].results).toHaveLength(1);
		expect(out.reports[0].results[0]).toMatchObject({ id: FIRST, accepted: true });
	});
});
