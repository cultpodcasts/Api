import { afterEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/Env";

const pruneToAllowedIds = vi.fn();
vi.mock("../src/HeroCurationDurableObject", () => ({
	heroCurationStub: () => ({ pruneToAllowedIds })
}));

import { HERO_PRUNE_LOG_ID_CAP, pruneHeroCurationScheduled } from "../src/pruneHeroCurationScheduled";
import { mergePruneToAllowed } from "../src/heroCurationLogic";

const UPDATED = "2026-01-01T00:00:00.000Z";

function envWithHomepage(ids: string[]): Env {
	return {
		Content: {
			get: async () => ({
				json: async () => ({ recentEpisodes: ids.map((id) => ({ id })) })
			})
		}
	} as unknown as Env;
}

function ids(n: number): string[] {
	return Array.from({ length: n }, (_, i) => `ep-${i}`);
}

function logged(spy: ReturnType<typeof vi.spyOn>): string[] {
	return spy.mock.calls.map((c) => String(c[0]));
}

describe("hero-prune logs removed episode ids (#1939)", () => {
	afterEach(() => {
		vi.restoreAllMocks();
		pruneToAllowedIds.mockReset();
	});

	it("logs the removed episode ids under the hero-prune prefix and keeps the existing summary line", async () => {
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		pruneToAllowedIds.mockResolvedValue({
			state: { episodeIds: ["keep"], railSubjects: [], updatedAt: UPDATED },
			pruned: true,
			removedEpisodeIds: ["gone-1", "gone-2"]
		});
		await pruneHeroCurationScheduled(envWithHomepage(["keep"]));
		const lines = logged(log);
		expect(lines).toContain(`hero-prune: pruned to 1 episodes, 0 rails (updatedAt=${UPDATED})`);
		const idLine = lines.find((l) => l.startsWith("hero-prune: removed"));
		expect(idLine).toBeDefined();
		expect(idLine).toContain("gone-1");
		expect(idLine).toContain("gone-2");
		expect(idLine).toContain("total=2");
	});

	it("caps the logged ids and shows the total removed so truncation is visible", async () => {
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		const removed = ids(HERO_PRUNE_LOG_ID_CAP + 25);
		pruneToAllowedIds.mockResolvedValue({
			state: { episodeIds: [], railSubjects: [], updatedAt: UPDATED },
			pruned: true,
			removedEpisodeIds: removed
		});
		await pruneHeroCurationScheduled(envWithHomepage([]));
		const idLine = logged(log).find((l) => l.startsWith("hero-prune: removed"))!;
		expect(idLine).toContain(`total=${removed.length}`);
		expect(idLine).toContain(`shown=${HERO_PRUNE_LOG_ID_CAP}`);
		expect(idLine).toContain(`ep-${HERO_PRUNE_LOG_ID_CAP - 1}`);
		expect(idLine).not.toContain(`ep-${HERO_PRUNE_LOG_ID_CAP},`);
		expect(idLine).not.toContain(`ep-${HERO_PRUNE_LOG_ID_CAP + 24}`);
	});

	it("logs no id line when no episode is removed (rails-only prune and no change)", async () => {
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		pruneToAllowedIds.mockResolvedValueOnce({
			state: { episodeIds: ["a"], railSubjects: [], updatedAt: UPDATED },
			pruned: true,
			removedEpisodeIds: []
		});
		await pruneHeroCurationScheduled(envWithHomepage(["a"]));
		pruneToAllowedIds.mockResolvedValueOnce({
			state: { episodeIds: ["a"], railSubjects: [], updatedAt: UPDATED },
			pruned: false,
			removedEpisodeIds: []
		});
		await pruneHeroCurationScheduled(envWithHomepage(["a"]));
		const lines = logged(log);
		expect(lines.some((l) => l.startsWith("hero-prune: removed"))).toBe(false);
		expect(lines).toContain("hero-prune: no changes");
	});

	it("mergePruneToAllowed reports exactly the removed ids and leaves the pruned state unchanged", () => {
		const current = {
			episodeIds: ["a", "b", "c"],
			railSubjects: ["day:0"],
			updatedAt: UPDATED
		};
		const result = mergePruneToAllowed(current, ["a", "c"]);
		expect(result.pruned).toBe(true);
		expect(result.state.episodeIds).toEqual(["a", "c"]);
		expect(result.state.railSubjects).toEqual(["day:0"]);
		expect(result.removedEpisodeIds).toEqual(["b"]);
		const none = mergePruneToAllowed(current, ["a", "b", "c"]);
		expect(none.pruned).toBe(false);
		expect(none.state).toBe(current);
		expect(none.removedEpisodeIds).toEqual([]);
	});
});
