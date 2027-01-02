import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Auth0JwtPayload } from "../src/Auth0JwtPayload";
import { DISCOVERY_HOLD_BADGES_KEY, DISCOVERY_SUBMISSION_BADGES_KEY, getDiscoveryBadges, PENDING_SUBMISSION_BADGES_KEY } from "../src/getDiscoveryBadges";
import { discoveryBadgesResponseSchema } from "../src/openapiSchemas";
import { appWithAuthPayload, testEnv } from "./honoTestApp";

const hash = (subject: string) => createHash("sha256").update(subject, "utf8").digest("hex");
const me = "auth0|caller";
const other = "auth0|other-supervisor";
const someone = "auth0|submitter";

const submissions = {
	version: 1,
	publishedAt: "2027-01-01T09:30:00.1234567Z",
	entries: [
		{ submitter: hash(someone), count: 1 },
		{ submitter: hash(someone), supervisors: [hash(me), hash(other)], count: 2 },
		{ submitter: hash(someone), supervisors: [hash(other)], count: 4 },
		{ submitter: hash(me), count: 8 }
	]
};

const holds = {
	version: 1,
	publishedAt: "2027-01-01T09:30:00Z",
	expiresAt: ["2027-01-01T11:59:59Z", "2027-01-01T12:00:00Z", "2027-01-01T12:00:01Z", "2027-01-31T09:30:00Z"]
};

const staged = {
	version: 1,
	publishedAt: "2027-01-01T09:30:00Z",
	staged: ["2027-01-01T12:00:00Z", "2027-01-01T12:00:00.0000001Z", "2027-01-01T12:00:01.1234567Z", "2027-01-15T09:30:00Z"],
	awaitingSupervisorReview: ["2027-01-01T11:59:59Z", "2027-01-15T09:30:00Z"]
};

function bucket(objects: Record<string, unknown>) {
	const get = vi.fn(async (key: string) => {
		if (!(key in objects)) {
			return null;
		}
		const value = objects[key];
		const text = typeof value === "string" ? value : JSON.stringify(value);
		return { json: async () => JSON.parse(text) };
	});
	return { get, r2: { get } as unknown as R2Bucket };
}

const published = () => bucket({
	[DISCOVERY_SUBMISSION_BADGES_KEY]: submissions,
	[DISCOVERY_HOLD_BADGES_KEY]: holds,
	[PENDING_SUBMISSION_BADGES_KEY]: staged
});

async function request(permissions: string[] | null, content = published(), sub: string | undefined = me) {
	const payload = permissions === null
		? null
		: ({ sub, permissions, scope: "", azp: "test-client" } as Auth0JwtPayload);
	const app = appWithAuthPayload("/discovery-badges", "get", getDiscoveryBadges, payload);
	const fetchMock = vi.fn();
	vi.stubGlobal("fetch", fetchMock);
	const resp = await app.request("/discovery-badges", {}, testEnv({ Content: content.r2 }));
	expect(fetchMock).not.toHaveBeenCalled();
	return resp;
}

async function counts(permissions: string[], content = published()) {
	const resp = await request(permissions, content);
	expect(resp.status).toBe(200);
	return discoveryBadgesResponseSchema.parse(await resp.json());
}

describe("GET /discovery-badges", () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	const atNoon = () => vi.useFakeTimers({ now: new Date("2027-01-01T12:00:00Z"), toFake: ["Date"] });

	it("returns only the caller's numbers, uncached: nothing of the stored objects or their hashes", async () => {
		atNoon();
		const resp = await request(["curate", "supervise"]);

		const text = await resp.text();
		expect(JSON.parse(text)).toEqual({ pendingSubmissions: 3, openHolds: 2, pendingStagedSubmissions: 3 });
		expect(text).not.toContain(hash(me));
		expect(resp.headers.get("Cache-Control")).toBe("no-store");
	});

	it("an admin counts every submission, their own and those mapped to other supervisors", async () => {
		expect((await counts(["admin"])).pendingSubmissions).toBe(15);
	});

	it("a supervisor counts others' submissions that are unmapped or name them, never their own", async () => {
		expect((await counts(["supervise"])).pendingSubmissions).toBe(3);
	});

	it.each([
		["curate"],
		["curate", "curate:supervised", "supervise"],
		["curate", "curate:supervised", "admin"]
	])("has no submission badge for %s and does not read that object", async (...permissions) => {
		const content = published();
		const body = await counts(permissions, content);

		expect(body).not.toHaveProperty("pendingSubmissions");
		expect(content.get.mock.calls.map(([key]) => key)).not.toContain(DISCOVERY_SUBMISSION_BADGES_KEY);
	});

	it("has no hold badge without curate", async () => {
		expect(await counts(["supervise"])).not.toHaveProperty("openHolds");
	});

	it("counts only holds that expire after now", async () => {
		atNoon();
		expect((await counts(["curate"])).openHolds).toBe(2);
	});

	it.each([["curate"], ["supervise"], ["admin"]])(
		"%s sees the unexpired staged and awaiting-review submissions, summed",
		async (permission) => {
			atNoon();
			expect((await counts([permission])).pendingStagedSubmissions).toBe(3);
		});

	it.each([
		["curate", "curate:supervised"],
		["curate", "curate:supervised", "supervise"],
		["curate", "curate:supervised", "admin"]
	])("has no staged submission badge for %s and does not read that object", async (...permissions) => {
		const content = published();
		const body = await counts(permissions, content);

		expect(body).not.toHaveProperty("pendingStagedSubmissions");
		expect(content.get.mock.calls.map(([key]) => key)).toEqual([DISCOVERY_HOLD_BADGES_KEY]);
	});

	it("staged submissions not yet published are zero, unlike the Discovery counts", async () => {
		expect(await counts(["curate", "admin"], bucket({})))
			.toEqual({ pendingSubmissions: null, openHolds: null, pendingStagedSubmissions: 0 });
	});

	it.each([
		["not JSON", "<html>"],
		["another version", { ...staged, version: 2 }],
		["the wrong shape", { version: 1, staged: ["soon"], awaitingSupervisorReview: [] }]
	])("a staged submission object that is %s is unknown, not zero", async (_name, value) => {
		const content = bucket({ [PENDING_SUBMISSION_BADGES_KEY]: value });
		expect((await counts(["curate"], content)).pendingStagedSubmissions).toBeNull();
	});

	it("an empty published queue is zero", async () => {
		const content = bucket({
			[DISCOVERY_SUBMISSION_BADGES_KEY]: { version: 1, entries: [] },
			[DISCOVERY_HOLD_BADGES_KEY]: { version: 1, expiresAt: [] },
			[PENDING_SUBMISSION_BADGES_KEY]: { version: 1, staged: [], awaitingSupervisorReview: [] }
		});
		expect(await counts(["curate", "admin"], content))
			.toEqual({ pendingSubmissions: 0, openHolds: 0, pendingStagedSubmissions: 0 });
	});

	it.each([
		["missing", {}],
		["not JSON", { [DISCOVERY_SUBMISSION_BADGES_KEY]: "<html>", [DISCOVERY_HOLD_BADGES_KEY]: "" }],
		["another version", {
			[DISCOVERY_SUBMISSION_BADGES_KEY]: { ...submissions, version: 2 },
			[DISCOVERY_HOLD_BADGES_KEY]: { ...holds, version: 2 }
		}],
		["the wrong shape", {
			[DISCOVERY_SUBMISSION_BADGES_KEY]: { version: 1, entries: [{ submitter: "x", count: "1" }] },
			[DISCOVERY_HOLD_BADGES_KEY]: { version: 1, expiresAt: ["soon"] }
		}]
	])("an object that is %s is unknown, not zero", async (_name, objects) => {
		const body = await counts(["curate", "admin"], bucket(objects));
		expect(body).toMatchObject({ pendingSubmissions: null, openHolds: null });
	});

	it("a failing storage read is unknown", async () => {
		const content = published();
		content.get.mockRejectedValue(new Error("r2 down"));
		expect(await counts(["curate", "admin"], content))
			.toEqual({ pendingSubmissions: null, openHolds: null, pendingStagedSubmissions: null });
	});

	it("a supervisor token without a subject gets unknown, never a count that includes their own", async () => {
		const resp = await request(["supervise"], published(), "");
		expect(await resp.json()).toMatchObject({ pendingSubmissions: null });
	});

	it.each([
		[null, 401],
		[[], 403],
		[["submit"], 403],
		[["curate:supervised", "supervise"], 403]
	])("refuses %j with %i before reading storage", async (permissions, status) => {
		const content = published();
		const resp = await request(permissions as string[] | null, content);

		expect(resp.status).toBe(status);
		expect(content.get).not.toHaveBeenCalled();
	});
});
