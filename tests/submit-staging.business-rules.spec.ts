import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { submit } from "../src/submit";
import { submitLookup } from "../src/submitLookup";
import {
	submitUrlLookupResponseSchema,
	submitUrlStagedConflictSchema,
	submitUrlStagedResponseSchema
} from "../src/openapiSchemas";
import { handlerApp, invokeRoute, jwtPayload, testEnv } from "./support/honoRoute";
import {
	SUBMIT_STAGING_HEADER,
	azureSubmitCreated,
	azureSubmitStaged,
	lookupKnownUnique,
	lookupStaged,
	lookupUnknownSpotifyOwner,
	lookupUnknownYouTubeOwner,
	stagedConflictMessage,
	stagedIds,
	submitUrlIds,
	submitUrlUrls
} from "./fixtures/submit-url-contract";

const submissionsCreate = vi.hoisted(() => vi.fn());

vi.mock("@prisma/adapter-d1", () => ({
	PrismaD1: class {
		constructor(_db: unknown) {}
	}
}));

vi.mock("@prisma/client", () => {
	class PrismaClientKnownRequestError extends Error {}
	return {
		PrismaClient: class {
			submissions = { create: submissionsCreate };
		},
		Prisma: { PrismaClientKnownRequestError }
	};
});

function azureJson(status: number, body: unknown): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" }
	});
}

async function postSubmit(
	permissions: string[] | null,
	headers: Record<string, string>,
	body: unknown = { url: submitUrlUrls.general }
) {
	const auth = permissions ? jwtPayload({ permissions }) : null;
	const app = handlerApp("post", "/submit", submit, auth);
	return invokeRoute(
		app,
		"https://api.test/submit",
		{
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				...(permissions ? { Authorization: "Bearer token" } : {}),
				...headers
			},
			body: JSON.stringify(body)
		},
		testEnv()
	);
}

describe("submit staging passthrough (Api #352, RPP #1211)", () => {
	const fetchMock = vi.fn();

	beforeEach(() => {
		submissionsCreate.mockReset();
		submissionsCreate.mockResolvedValue({ id: 1 });
		fetchMock.mockReset();
		vi.stubGlobal("fetch", fetchMock);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("without X-Submit-Staging the Azure request carries no staging header and the old body passes through", async () => {
		fetchMock.mockResolvedValue(azureJson(200, azureSubmitCreated(submitUrlIds.pageId)));
		const res = await postSubmit(["curate"], {});
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual(azureSubmitCreated(submitUrlIds.pageId));
		expect(new Headers(fetchMock.mock.calls[0][1].headers).get(SUBMIT_STAGING_HEADER)).toBeNull();
	});

	for (const value of ["0", "true", "", " ", "11", "yes"]) {
		it(`X-Submit-Staging: '${value}' is not forwarded (only exactly 1 opts in)`, async () => {
			fetchMock.mockResolvedValue(azureJson(200, azureSubmitCreated(submitUrlIds.pageId)));
			const res = await postSubmit(["curate"], { [SUBMIT_STAGING_HEADER]: value });
			expect(res.status).toBe(200);
			expect(new Headers(fetchMock.mock.calls[0][1].headers).get(SUBMIT_STAGING_HEADER)).toBeNull();
		});
	}

	it("a staging request cannot be made from the body: a `staged`/header-like body field is not turned into the header", async () => {
		fetchMock.mockResolvedValue(azureJson(200, azureSubmitCreated(submitUrlIds.pageId)));
		await postSubmit(["curate"], {}, { url: submitUrlUrls.general, [SUBMIT_STAGING_HEADER]: "1", stage: true });
		expect(new Headers(fetchMock.mock.calls[0][1].headers).get(SUBMIT_STAGING_HEADER)).toBeNull();
	});

	it("X-Submit-Staging: 1 is forwarded as exactly 1 and the staged acknowledgement is returned with no resource", async () => {
		fetchMock.mockResolvedValue(azureJson(200, azureSubmitStaged(stagedIds.stagedId, "Film", "Low")));
		const res = await postSubmit(["submit"], { [SUBMIT_STAGING_HEADER]: " 1 " });
		expect(res.status).toBe(200);
		expect(res.headers.get("X-Origin")).toBe("true");
		const body = await res.json();
		expect(body).toEqual({ staged: { id: stagedIds.stagedId, kind: "Film", confidence: "Low" } });
		expect(submitUrlStagedResponseSchema.parse(body)).toEqual(body);
		expect(new Headers(fetchMock.mock.calls[0][1].headers).get(SUBMIT_STAGING_HEADER)).toBe("1");
		expect(submissionsCreate).not.toHaveBeenCalled();
	});

	it("the staging header survives the one gateway retry", async () => {
		fetchMock
			.mockResolvedValueOnce(new Response("bad gateway", { status: 502 }))
			.mockResolvedValueOnce(azureJson(200, azureSubmitStaged(stagedIds.stagedId)));
		const res = await postSubmit(["curate"], { [SUBMIT_STAGING_HEADER]: "1" });
		expect(res.status).toBe(200);
		expect(fetchMock).toHaveBeenCalledTimes(2);
		for (const call of fetchMock.mock.calls) {
			expect(new Headers(call[1].headers).get(SUBMIT_STAGING_HEADER)).toBe("1");
		}
	});

	it("a signed-out staged POST is still the D1 URL-only store: the header is never sent anywhere", async () => {
		const res = await postSubmit(null, { [SUBMIT_STAGING_HEADER]: "1" });
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ success: "Submitted" });
		expect(fetchMock).not.toHaveBeenCalled();
		expect(submissionsCreate).toHaveBeenCalledOnce();
	});

	it("the 409 { message } for another submitter's staged link is forwarded unchanged", async () => {
		fetchMock.mockResolvedValue(azureJson(409, stagedConflictMessage));
		const res = await postSubmit(["submit"], { [SUBMIT_STAGING_HEADER]: "1" });
		expect(res.status).toBe(409);
		const body = await res.json();
		expect(body).toEqual(stagedConflictMessage);
		expect(submitUrlStagedConflictSchema.parse(body)).toEqual(body);
	});

	it("staged and owner lookup fields pass through unchanged and the response is private, no-store", async () => {
		for (const lookup of [lookupStaged, lookupUnknownYouTubeOwner, lookupUnknownSpotifyOwner, lookupKnownUnique]) {
			fetchMock.mockReset();
			fetchMock.mockResolvedValue(azureJson(200, lookup));
			const app = handlerApp("get", "/submit/lookup", submitLookup, jwtPayload({ permissions: ["submit"] }));
			const res = await invokeRoute(
				app,
				`https://api.test/submit/lookup?url=${encodeURIComponent(submitUrlUrls.general)}`,
				{ method: "GET", headers: { Authorization: "Bearer token" } },
				testEnv()
			);
			expect(res.status).toBe(200);
			expect(res.headers.get("Cache-Control")).toBe("private, no-store");
			const body = await res.json();
			expect(body).toEqual(lookup);
			expect(submitUrlLookupResponseSchema.parse(body)).toEqual(body);
			// A lookup is a query: it never forwards the submit staging header or writes D1.
			expect(new Headers(fetchMock.mock.calls[0][1].headers).get(SUBMIT_STAGING_HEADER)).toBeNull();
			expect(submissionsCreate).not.toHaveBeenCalled();
		}
	});

	it("the lookup schema stays strict about unknown keys and keeps the old arms valid", () => {
		expect(() => submitUrlLookupResponseSchema.parse({ known: false, kind: "streaming", surprise: 1 })).toThrow();
		expect(submitUrlLookupResponseSchema.parse({ known: false, kind: "podcast-service" })).toEqual({
			known: false,
			kind: "podcast-service"
		});
	});

	it("the staged acknowledgement schema refuses a body that mixes in the old success resource", () => {
		expect(() =>
			submitUrlStagedResponseSchema.parse({
				staged: { id: stagedIds.stagedId, kind: "Episode", confidence: "High" },
				success: {}
			})
		).toThrow();
	});
});
