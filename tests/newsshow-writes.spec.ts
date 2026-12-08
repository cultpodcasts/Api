import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));
import { createNewsShow, moveNewsShowReports, updateNewsShow } from "../src/newsShowWrites";
import { appWithPermissions, authJsonHeaders, testEnv } from "./honoTestApp";

const orgId = "8a67dc27-8c17-44e6-b993-fcb924c539e4";
const showId = "3f2a1b0c-9d8e-4f7a-8b6c-5d4e3f2a1b0c";
const reportId = "9e8f7a6b-5c4d-4e3f-8a1b-0c9d8e7f6a5b";

describe("news show write proxies", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("POST /newsshow forwards the create to Azure /api/newsshow and returns 202", async () => {
		const fetchMock = vi.fn(async () => new Response(JSON.stringify({ name: "Dateline" }), { status: 202 }));
		vi.stubGlobal("fetch", fetchMock);
		const request = { name: "Dateline", newsOrganisationId: orgId, publisher: "NBC News" };
		const app = appWithPermissions("/newsshow", "post", createNewsShow, ["curate"]);

		const resp = await app.request("/newsshow", { method: "POST", headers: authJsonHeaders, body: JSON.stringify(request) }, testEnv());

		expect(resp.status).toBe(202);
		const [url, init] = fetchMock.mock.calls[0] as unknown as [URL | string, RequestInit];
		expect(String(url).endsWith("/api/newsshow")).toBe(true);
		expect(init.method).toBe("POST");
		expect(JSON.parse(String(init.body))).toEqual(request);
	});

	it("PATCH /newsshow/:id forwards the change and returns the empty 202", async () => {
		const fetchMock = vi.fn(async () => new Response(null, { status: 202 }));
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/newsshow/:id", "patch", updateNewsShow, ["curate"]);

		const resp = await app.request(
			`/newsshow/${showId}`,
			{ method: "PATCH", headers: authJsonHeaders, body: JSON.stringify({ description: "x" }) },
			testEnv()
		);

		expect(resp.status).toBe(202);
		const [url, init] = fetchMock.mock.calls[0] as unknown as [URL | string, RequestInit];
		expect(String(url).endsWith(`/api/newsshow/${showId}`)).toBe(true);
		expect(init.method).toBe("PATCH");
	});

	it("POST /newsshow/:id/reports/move forwards the report ids to Azure and returns 202", async () => {
		const fetchMock = vi.fn(async () => new Response(JSON.stringify({ movedReportIds: [reportId] }), { status: 202 }));
		vi.stubGlobal("fetch", fetchMock);
		const app = appWithPermissions("/newsshow/:id/reports/move", "post", moveNewsShowReports, ["curate"]);

		const resp = await app.request(
			`/newsshow/${showId}/reports/move`,
			{ method: "POST", headers: authJsonHeaders, body: JSON.stringify({ reportIds: [reportId] }) },
			testEnv()
		);

		expect(resp.status).toBe(202);
		const [url, init] = fetchMock.mock.calls[0] as unknown as [URL | string, RequestInit];
		expect(String(url).endsWith(`/api/newsshow/${showId}/reports/move`)).toBe(true);
		expect(JSON.parse(String(init.body))).toEqual({ reportIds: [reportId] });
	});
});
