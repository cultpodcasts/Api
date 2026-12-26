import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));
vi.mock("@cfworker/jwt", () => ({ parseJwt: vi.fn() }));

import { parseJwt } from "@cfworker/jwt";
import worker from "../src/index";
import { testEnv } from "./support/honoRoute";

/** cultpodcasts/Api#501: the move-to-news and news show trial runs on /mcp, through Azure's look-only previews. */

const PODCAST = "5b1f2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const EPISODE = "6c2e3d4f-5a6b-4c7d-9e8f-0a1b2c3d4e5f";
const ORG = "7d3f4e5a-6b7c-4d8e-8f90-1b2c3d4e5f60";
const M2M = { gty: "client_credentials", sub: "abc@clients", azp: "abc", scope: "read:mcp", permissions: ["read:mcp"] };
const why = { reason: "split the podcast", requestedBy: "ticket 501" };

const move = { podcastId: PODCAST, episodeId: EPISODE, newsOrganisationName: "Synthetic News", createOrganisation: true, ...why };
const show = { name: "Synthetic Show", newsOrganisationId: ORG, ...why };

const movePreview = {
	wouldBeAccepted: true,
	podcastId: PODCAST,
	episodeId: EPISODE,
	newsOrganisationName: "Synthetic News",
	wouldCreateOrganisation: true,
	alreadyMoved: false,
	episode: { title: "Synthetic episode", release: "2026-01-02T03:04:05Z", removed: false, ignored: false, internal: "x" },
	warnings: ["Released in the last 3 days"],
	internal: "x"
};
const showPreview = { wouldBeAccepted: true, name: "Synthetic Show", newsOrganisationId: ORG, newsOrganisationName: "Synthetic News", internal: "x" };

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

async function call(name: string, input: unknown, upstream: unknown, status = 200) {
	const audit = auditDb();
	const fetchMock = vi.fn(async (_url: unknown, _init?: RequestInit) => new Response(JSON.stringify(upstream), { status }));
	vi.stubGlobal("fetch", fetchMock);
	const request = new Request("https://api.test/mcp", {
		method: "POST",
		headers: { "content-type": "application/json", Authorization: "Bearer m2m" },
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: input } })
	});
	const reply = (await (await worker.fetch(request, testEnv({ mcpAuditDB: audit.db }))).json()) as any;
	return { result: reply.result, fetchMock, audit };
}

const sent = (fetchMock: { mock: { calls: unknown[][] } }) => {
	const [url, init] = fetchMock.mock.calls[0] as [unknown, RequestInit];
	return { path: new URL(String(url)).pathname, body: JSON.parse(String(init.body)), init };
};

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

describe("episode_move_to_news trial run", () => {
	it("asks only the look-only preview route, with the organisation fields, and returns named fields", async () => {
		const { result, fetchMock, audit } = await call("episode_move_to_news", move, movePreview);

		expect(fetchMock).toHaveBeenCalledOnce();
		const { path, body, init } = sent(fetchMock);
		expect(path).toBe(`/api/episode/${PODCAST}/${EPISODE}/news/preview`);
		expect((init.headers as Record<string, string>).Authorization).toBe("Bearer m2m");
		expect(body).toEqual({ newsOrganisationName: "Synthetic News", createOrganisation: true });
		const out = JSON.parse(result.content[0].text);
		expect(out).toMatchObject({ mode: "dry-run", status: "planned", counts: { items: 1 } });
		const { internal: _internal, episode: { internal: _inner, ...episode }, ...plan } = movePreview;
		expect(out.plan).toEqual({ ...plan, episode });
		expect(audit.writes.length).toBe(2);
	});

	it.each([
		["apply", { ...move, apply: true }],
		["an id that is not a GUID, so it cannot change the path", { ...move, episodeId: "../publish" }],
		["a missing podcast id", { ...move, podcastId: undefined }],
		["a list of episodes", { ...move, episodeId: [EPISODE, EPISODE] }],
		["an unknown argument", { ...move, episodeIds: [EPISODE] }],
		["createOrganisation as text", { ...move, createOrganisation: "yes" }]
	])("refuses %s without calling Azure", async (_name, input) => {
		const { result, fetchMock } = await call("episode_move_to_news", input, movePreview);

		expect(result.isError).toBe(true);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("never passes on the downstream body of a failed preview", async () => {
		const { result } = await call("episode_move_to_news", move, { error: "secret detail" }, 500);

		expect(result).toEqual({ content: [{ type: "text", text: "HTTP 500: the preview failed" }], isError: true });
	});
});

describe("newsshow_create trial run", () => {
	it("asks only the look-only preview route and returns named fields", async () => {
		const { result, fetchMock } = await call("newsshow_create", show, showPreview);

		const { path, body } = sent(fetchMock);
		expect(path).toBe("/api/newsshow/preview");
		expect(body).toEqual({ name: "Synthetic Show", newsOrganisationId: ORG });
		const { internal: _internal, ...plan } = showPreview;
		expect(JSON.parse(result.content[0].text).plan).toEqual(plan);
	});

	it("passes on why a show that exists would be refused", async () => {
		const refused = { wouldBeAccepted: false, existingNewsShowId: ORG, error: "A news show with this name already exists" };

		const { result } = await call("newsshow_create", show, refused);

		expect(JSON.parse(result.content[0].text).plan).toEqual(refused);
	});

	it("refuses a request without an organisation", async () => {
		const { result, fetchMock } = await call("newsshow_create", { name: "Synthetic Show", ...why }, showPreview);

		expect(result.content[0].text).toBe("newsOrganisationId is required.");
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
