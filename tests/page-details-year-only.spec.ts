import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ActionContext } from "../src/ActionContext";
import type { Env } from "../src/Env";
import { getPageDetails, pageDetailsFromKv } from "../src/getPageDetails";
import type { ShortnerRecord } from "../src/ShortnerRecord";
import { testEnv } from "./support/honoRoute";

/** cultpodcasts/Api#479: a news report dated only by year shows the year, not 1 January. */

const requestUrl = "https://api.cultpodcasts.com/pagedetails/Desk%20News/id";
const id = "00112233-4455-4677-8899-aabbccddeeff";

function kvRecord(releaseDate: string): ShortnerRecord {
	return { episodeTitle: "Report", releaseDate, duration: "00:42:00", image: "ys", youtubeId: "syntheticVid1", imageAspect: "wide" };
}

const cardDate = (image: string | undefined) => new URL(image ?? "").searchParams.get("r");

describe("year-only release on page details (Api#479)", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it.each(["01/01/1998", "1998-01-01"])("a stored record dated %s shows the year when search says year only", (stored) => {
		const record = kvRecord(stored);
		const details = pageDetailsFromKv("Desk News", record, requestUrl, {
			release: "1998-01-01T00:00:00Z",
			releaseYearOnly: true,
			image: "ys",
			youtubeId: "syntheticVid1"
		});

		expect(details.releaseDate).toBe("1998");
		expect(cardDate(details.image)).toBe("1998");
		expect(record.releaseDate).toBe(stored);
	});

	it.each([undefined, false, null, "true"])("keeps the full date when releaseYearOnly is %s", (releaseYearOnly) => {
		const details = pageDetailsFromKv("Desk News", kvRecord("01/01/1998"), requestUrl, {
			release: "1998-01-01T00:00:00Z",
			releaseYearOnly
		});

		expect(details.releaseDate).toBe("01/01/1998");
	});

	it("keeps the stored date when there is no search hit", () => {
		expect(pageDetailsFromKv("Desk News", kvRecord("01/01/1998"), requestUrl).releaseDate).toBe("01/01/1998");
	});

	it.each([
		[true, "1998"],
		[undefined, "01/01/1998"]
	])("a new link record, releaseYearOnly %s, stores %s", async (releaseYearOnly, expected) => {
		const puts: ShortnerRecord[] = [];
		vi.stubGlobal(
			"fetch",
			vi.fn(async () =>
				Response.json({ value: [{ id, episodeTitle: "Report", release: "1998-01-01T00:00:00Z", releaseYearOnly }] })
			)
		);
		const env = testEnv({
			shortner: {
				getWithMetadata: async () => ({ value: null, metadata: null }),
				put: async (_key: string, _value: string, options: { metadata: ShortnerRecord }) => {
					puts.push(options.metadata);
				}
			} as unknown as KVNamespace
		} as Partial<Env>);
		const hono = new Hono<{ Bindings: Env }>();
		hono.get("/pagedetails/:podcastName/:episodeId", (c) => getPageDetails(c as unknown as ActionContext));

		const resp = await hono.request(`/pagedetails/Desk%20News/${id}`, {}, env);

		expect(resp.status).toBe(200);
		expect(((await resp.json()) as { releaseDate: string }).releaseDate).toBe(expected);
		expect(puts.map((p) => p.releaseDate)).toEqual([expected]);
	});
});
