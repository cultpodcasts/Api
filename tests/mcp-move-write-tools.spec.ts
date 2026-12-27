import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));
vi.mock("@cfworker/jwt", () => ({ parseJwt: vi.fn() }));

import { parseJwt } from "@cfworker/jwt";
import worker from "../src/index";
import { testEnv } from "./support/honoRoute";

/** cultpodcasts/Api#412: the move, attach, kind and edit trial runs on /mcp, through Azure's look-only previews. */

const M2M = { gty: "client_credentials", sub: "abc@clients", azp: "abc", scope: "read:mcp", permissions: ["read:mcp"] };
const why = { reason: "tidy up", requestedBy: "ticket 412" };
const A = "5b1f2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const B = "6c2e3d4f-5a6b-4c7d-9e8f-0a1b2c3d4e5f";
const C = "7d3f4e5a-6b7c-4d8e-8f90-1b2c3d4e5f60";

const reportMove = {
	newsShowId: A, newsShowName: "Show", wouldBeAccepted: true, reportIdsToMove: [B], reportIdsChangingOrganisation: [],
	alreadyMovedReportIds: [], notFoundReportIds: [], conflictReportIds: []
};
const patch = {
	newsShowId: A, wouldBeAccepted: true, changes: [{ field: "titleRegex", before: "\"a\"", after: "\"b\"" }],
	reportsToRefresh: 0
};
const kind = {
	podcastId: A, podcastName: "P", targetKind: "TvShow", wouldBeAccepted: true, episodeCount: 3,
	resumesEarlierTransfer: false
};
const playable = {
	wouldBeAccepted: false, error: "Ambiguous", createsTarget: true, addedServices: ["youtube"],
	addedYouTubeAlternates: 1, addedSubjects: [],
	identityDecision: { target: "Film", query: "q", candidates: [{ key: "tmdb:1", title: "T", year: 2020, kind: "Film", source: "tmdb", tmdbId: 1 }] }
};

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

async function call(name: string, input: unknown, upstream: Record<string, unknown>) {
	const audit = auditDb();
	const fetchMock = vi.fn(async (_url: unknown, _init?: RequestInit) =>
		new Response(JSON.stringify({ ...upstream, internal: "x" }), { status: 200 }));
	vi.stubGlobal("fetch", fetchMock);
	const request = new Request("https://api.test/mcp", {
		method: "POST",
		headers: { "content-type": "application/json", Authorization: "Bearer m2m" },
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: input } })
	});
	const reply = (await (await worker.fetch(request, testEnv({ mcpAuditDB: audit.db }))).json()) as any;
	return { result: reply.result, fetchMock, audit };
}

beforeEach(() => {
	vi.mocked(parseJwt).mockImplementation(async () => ({ valid: true, payload: M2M }) as never);
	vi.spyOn(console, "log").mockImplementation(() => {});
	vi.spyOn(console, "warn").mockImplementation(() => {});
	vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

const film = { podcastId: A, episodeId: B };

describe("move and edit trial runs (cultpodcasts/Api#412)", () => {
	it.each([
		["newsreport_move", { newsShowId: A, reportIds: [B, B], ...why }, reportMove,
			`/api/newsshow/${A}/reports/move/preview`, { reportIds: [B] }],
		["newsshow_patch", { newsShowId: A, titleRegex: " b ", youTubePlaylistId: "", ...why }, patch,
			`/api/newsshow/${A}/preview`, { titleRegex: " b ", youTubePlaylistId: "" }],
		["podcast_kind_transfer", { podcastId: A, targetKind: "TvShow", ...why }, kind,
			`/api/podcast/${A}/kind/preview`, { targetKind: "TvShow" }],
		["episode_attach_youtube_alternate", { ...film, targetKind: "Film", targetId: C, ...why }, playable,
			`/api/episode/${A}/${B}/youtube-alternate/preview`, { targetKind: "Film", targetId: C }],
		["episode_move_to_film", { ...film, filmId: C, ...why }, playable,
			`/api/episode/${A}/${B}/film/preview`, { filmId: C }],
		["newsreport_move_to_film", { reportId: A, title: "T", ...why }, playable,
			`/api/newsreport/${A}/film/preview`, { title: "T" }]
	])("%s asks only its look-only preview and returns the named fields", async (name, input, preview, path, body) => {
		const { result, fetchMock, audit } = await call(name, input, preview);

		expect(fetchMock).toHaveBeenCalledOnce();
		const [url, init] = fetchMock.mock.calls[0] as [unknown, RequestInit];
		expect(new URL(String(url)).pathname).toBe(path);
		expect(init.method).toBe("POST");
		expect((init.headers as Record<string, string>).Authorization).toBe("Bearer m2m");
		expect(JSON.parse(String(init.body))).toEqual(body);
		const out = JSON.parse(result.content[0].text);
		expect(out).toMatchObject({ mode: "dry-run", status: "planned", counts: { items: 1 } });
		// An identity candidate's `key` comes back under the name of the argument that takes it.
		expect(out.plan).toEqual(JSON.parse(JSON.stringify(preview).replace('"key":', '"selectedIdentityKey":')));
		expect(audit.writes.length).toBe(2);
	});

	it.each([
		["apply", "podcast_kind_transfer", { podcastId: A, targetKind: "TvShow", apply: true }],
		["a kind that is not listed", "podcast_kind_transfer", { podcastId: A, targetKind: "Film" }],
		["an id that could change the path", "newsreport_move", { newsShowId: "../x", reportIds: [B] }],
		["too many reports", "newsreport_move", { newsShowId: A, reportIds: Array.from({ length: 101 }, (_, i) => `r${i}`) }],
		["a field that is not offered", "newsshow_patch", { newsShowId: A, removed: true }],
		["no field to change", "newsshow_patch", { newsShowId: A }],
		["a channel without an id", "newsshow_patch", { newsShowId: A, additionalYouTubeChannels: [{ youTubePlaylistId: "p" }] }],
		["a film id that is not a GUID", "episode_move_to_film", { ...film, filmId: "x" }],
		["a missing target", "episode_attach_youtube_alternate", { ...film, targetKind: "Film" }]
	])("refuses %s without calling Azure", async (_name, tool, input) => {
		const { result, fetchMock } = await call(tool, { ...input, ...why }, playable);

		expect(result.isError).toBe(true);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it.each(["newsreport_move", "newsshow_patch", "episode_move_to_film"])(
		"%s does not treat a body without the preview's shape as a plan", async (name) => {
			const input = name === "newsreport_move"
				? { newsShowId: A, reportIds: [B] }
				: name === "newsshow_patch" ? { newsShowId: A, publisher: "p" } : film;

			const { result } = await call(name, { ...input, ...why }, { everything: "of it" });

			expect(result.isError).toBe(true);
			expect(result.content[0].text).not.toContain("of it");
		});
});
