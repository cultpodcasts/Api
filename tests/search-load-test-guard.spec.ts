import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs harness module
import { checkLoadTestConfirm, loadTestHost } from "../workers/search/harness/load-guard.mjs";

type Guard = { ok: boolean; host: string | null; confirmed?: boolean; message?: string };
const check = checkLoadTestConfirm as (url: string, env: Record<string, string | undefined>) => Guard;

const PREVIEW = "https://api-preview.cultpodcasts.com/search";
const PROD = "https://api.cultpodcasts.com/search";

describe("search load-test confirm guard (Api #229)", () => {
	it("refuses api-preview and production without a confirm and names the production D1 risk", () => {
		for (const [url, host] of [
			[PREVIEW, "api-preview.cultpodcasts.com"],
			[PROD, "api.cultpodcasts.com"]
		] as const) {
			const result = check(url, {});
			expect(result.ok).toBe(false);
			expect(result.host).toBe(host);
			expect(result.message).toContain("PRODUCTION D1");
			expect(result.message).toContain("api-preview");
			expect(result.message).toContain("production");
			expect(result.message).toContain(`SEARCH_LOAD_CONFIRM=${host}`);
		}
	});

	it("refuses when the confirm names a different host", () => {
		expect(check(PREVIEW, { SEARCH_LOAD_CONFIRM: "api.cultpodcasts.com" }).ok).toBe(false);
		expect(check(PROD, { SEARCH_LOAD_CONFIRM: "true" }).ok).toBe(false);
		expect(check(PROD, { SEARCH_LOAD_CONFIRM: "" }).ok).toBe(false);
	});

	it("accepts only an exact host confirm (case and whitespace tolerant)", () => {
		const result = check(PREVIEW, { SEARCH_LOAD_CONFIRM: " API-preview.cultpodcasts.com " });
		expect(result).toMatchObject({ ok: true, host: "api-preview.cultpodcasts.com", confirmed: true });
	});

	it("refuses any other remote host, with a generic message", () => {
		const result = check("https://example.com/search", {});
		expect(result.ok).toBe(false);
		expect(result.message).toContain("Only localhost targets run without confirmation");
	});

	it("lets local targets run without a confirm", () => {
		for (const url of [
			"https://127.0.0.1:8787/search",
			"http://localhost:8789/indexes/local/docs/search",
			"http://[::1]:8787/search"
		]) {
			expect(check(url, {})).toMatchObject({ ok: true, confirmed: false });
		}
	});

	it("rejects an invalid URL", () => {
		expect(check("not a url", {}).ok).toBe(false);
		expect(loadTestHost("not a url")).toBeNull();
	});

	it("the script exits 2 before sending any request when the confirm is missing", () => {
		const script = resolve(process.cwd(), "workers/search/harness/load-test.mjs");
		const run = spawnSync(process.execPath, [script], {
			env: { ...process.env, SEARCH_LOAD_URL: PROD, SEARCH_LOAD_CONFIRM: "", SEARCH_LOAD_OUT: "" },
			encoding: "utf8",
			timeout: 15000
		});
		expect(run.status).toBe(2);
		expect(run.stderr).toContain("Refusing to run the load test against api.cultpodcasts.com");
		expect(run.stderr).toContain("PRODUCTION D1");
		expect(run.stdout).not.toContain("Running concurrency");
	});
});
