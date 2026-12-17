/**
 * OPT-IN live proof (Api#394): `npm run search:ranking:live`. Read-only against production D1.
 * Not matched by `npm test` (tests/**) nor by `npm run search:ranking` (*.harness.ts), so CI never
 * runs it. Needs SEARCH_RANKING_LIVE=1 plus the confirm and Cloudflare variables: see
 * workers/search/README.md "Live phrase-first proof". Writes out/live-proof.md and out/live-proof.json.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { renderJson, renderMarkdown, runProof } from "./live/proof";
import { readOnlyD1 } from "./live/read-only-d1";
import { liveConfigFromEnv, restTransport } from "./live/rest-transport";

const live = liveConfigFromEnv(process.env);
if (!live.ok) process.stderr.write(`live proof skipped: ${live.message}\n`);

describe.skipIf(!live.ok)("Api#394 live phrase-first proof (read-only)", () => {
	it("runs docsSearch over the live D1 and writes the report", { timeout: 60 * 60_000 }, async () => {
		if (!live.ok) return;
		vi.spyOn(console, "log").mockImplementation(() => {});
		const { config } = live;
		const report = await runProof({
			db: readOnlyD1(restTransport(config)),
			database: config.databaseId,
			workerVersion: config.workerVersion,
			now: new Date(),
			filmLimit: config.filmLimit
		});
		const out = resolve(process.cwd(), "workers/search/harness/out");
		mkdirSync(out, { recursive: true });
		writeFileSync(resolve(out, "live-proof.md"), renderMarkdown(report));
		writeFileSync(resolve(out, "live-proof.json"), renderJson(report));
		process.stdout.write(renderMarkdown(report));
		expect(report.accepted).toBe(true);
	});
});
