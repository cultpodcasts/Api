import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseJsonc } from "./jsonc";
import { SEARCH_PROBE_CRON } from "../src/searchProbe";

/** cultpodcasts/Api#450: the schedule Cloudflare already holds for `api` is declared in code. */
describe("wrangler cron triggers", () => {
	const config = parseJsonc(readFileSync(resolve(process.cwd(), "wrangler.jsonc"), "utf8"));
	const sixHourly = ["0 */6 * * *"];

	it("declares the 6-hourly schedule and the 5-minute search test for the production api Worker", () => {
		expect(config.name).toBe("api");
		expect(config.triggers?.crons).toEqual([...sixHourly, SEARCH_PROBE_CRON]);
	});

	it("keeps only the 6-hourly schedule on api-preview, which shares the outcome dataset", () => {
		expect(config.env.preview.triggers.crons).toEqual(sixHourly);
	});

	it("gives the unused named production env (api-production) no schedule, rather than inheriting one", () => {
		expect(config.env.production.triggers).toEqual({ crons: [] });
	});
});
