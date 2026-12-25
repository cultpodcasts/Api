import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseJsonc } from "./jsonc";

/** cultpodcasts/Api#450: the schedule Cloudflare already holds for `api` is declared in code. */
describe("wrangler cron triggers", () => {
	const config = parseJsonc(readFileSync(resolve(process.cwd(), "wrangler.jsonc"), "utf8"));
	const sixHourly = ["0 */6 * * *"];

	it("declares the 6-hourly schedule for the production api Worker (the top-level config)", () => {
		expect(config.name).toBe("api");
		expect(config.triggers?.crons).toEqual(sixHourly);
	});

	it("keeps the same schedule on api-preview", () => {
		expect(config.env.preview.triggers.crons).toEqual(sixHourly);
	});

	it("gives the unused named production env (api-production) no schedule, rather than inheriting one", () => {
		expect(config.env.production.triggers).toEqual({ crons: [] });
	});
});
