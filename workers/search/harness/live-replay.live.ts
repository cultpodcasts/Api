/**
 * OPT-IN typed-search replay (Api#396): `npm run search:replay:live`. Read-only against production D1.
 * Not matched by `npm test` (tests/**) nor `search:ranking` (*.harness.ts); `*.live.ts` under its own
 * config. Needs the Api#394 live variables plus SEARCH_REPLAY_INPUT: see workers/search/README.md
 * "Typed-search replay". Never calls Azure. Writes out/replay-report.md and out/replay-report.json.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { parseReplayInput, renderReplayJson, renderReplayMarkdown, replayOptionsFromEnv, runReplay } from "./live/replay";
import { readOnlyD1 } from "./live/read-only-d1";
import { liveConfigFromEnv, restTransport } from "./live/rest-transport";

const live = liveConfigFromEnv(process.env);
const replay = replayOptionsFromEnv(process.env);
const skip = !live.ok ? live.message : !replay.ok ? replay.message : null;
if (skip) process.stderr.write(`typed-search replay skipped: ${skip}\n`);

describe.skipIf(skip !== null)("Api#396 typed-search replay (read-only)", () => {
	it("replays the captured queries over the live D1 and writes the report", { timeout: 60 * 60_000 }, async () => {
		if (!live.ok || !replay.ok) return;
		vi.spyOn(console, "log").mockImplementation(() => {});
		const { config } = live;
		const report = await runReplay({
			db: readOnlyD1(restTransport(config)),
			queries: parseReplayInput(readFileSync(resolve(process.cwd(), replay.inputPath), "utf8")),
			database: config.databaseId,
			workerVersion: config.workerVersion,
			now: new Date(),
			k: replay.k,
			limit: replay.limit
		});
		const out = resolve(process.cwd(), "workers/search/harness/out");
		mkdirSync(out, { recursive: true });
		writeFileSync(resolve(out, "replay-report.md"), renderReplayMarkdown(report));
		writeFileSync(resolve(out, "replay-report.json"), renderReplayJson(report));
		process.stdout.write(renderReplayMarkdown(report));
		expect(report.accepted).toBe(true);
	});
});
