#!/usr/bin/env node
/**
 * SP-3.3 — Load-test browse + free-text at the public `POST /search` surface.
 * cultpodcasts/Api#229
 *
 * Hits the api Worker (`POST /search` → SEARCH service binding → search Worker →
 * `readSession` / Sessions API). Replicated D1 is only under load when the target serves D1
 * or samples searches into it. Azure-primary hosts (production, and api-preview on main)
 * answer almost every request from Azure; the report then says D1 was not exercised.
 * No secrets required for api-preview or production read-only search.
 *
 * ## Safety: confirm env var required
 *
 * api-preview and production (api.cultpodcasts.com) can BOTH hit the PRODUCTION D1 search
 * database (production samples into it for the shadow soak; api-preview reads it whenever its
 * build serves D1). The run refuses unless `SEARCH_LOAD_CONFIRM=<target host>` is set
 * (`workers/search/harness/load-guard.mjs`). Local hosts (127.0.0.1, localhost) need no confirm.
 *
 * ## Point at a host
 *
 * | Target | Command |
 * |--------|---------|
 * | api-preview | `SEARCH_LOAD_CONFIRM=api-preview.cultpodcasts.com npm run search:load-test` |
 * | production api | `SEARCH_LOAD_CONFIRM=api.cultpodcasts.com SEARCH_LOAD_URL=https://api.cultpodcasts.com/search npm run search:load-test` |
 * | local api Worker | `SEARCH_LOAD_URL=https://127.0.0.1:8787/search npm run search:load-test` |
 * | local search Worker directly | `SEARCH_LOAD_URL=http://127.0.0.1:8789/indexes/local/docs/search npm run search:load-test` |
 *
 * ## Env
 *
 * - `SEARCH_LOAD_URL` — POST URL (default `https://api-preview.cultpodcasts.com/search`)
 * - `SEARCH_LOAD_CONFIRM` — must equal the target host for any non-local target (see above)
 * - `SEARCH_LOAD_CONCURRENCY` — comma list, default `1,5,8` (include 5; higher only if safe)
 * - `SEARCH_LOAD_ROUNDS` — full passes over the case list per concurrency (default `2`)
 * - `SEARCH_LOAD_ORIGIN` — Origin header (default `https://cultpodcasts.com`)
 * - `SEARCH_LOAD_OUT` — optional markdown report path (default `workers/search/harness/out/load-test-report.md`)
 * - `SEARCH_LOAD_STORM_PCT` — 5xx rate (502+503+504) that fails the run (default `5`)
 *
 * Exit 0 when every concurrency level stays under the storm threshold; exit 1 otherwise.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildCases } from "./load-cases.mjs";
import { checkLoadTestConfirm } from "./load-guard.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_URL = "https://api-preview.cultpodcasts.com/search";
const DEFAULT_OUT = resolve(HERE, "out/load-test-report.md");

const url = process.env.SEARCH_LOAD_URL?.trim() || DEFAULT_URL;
const origin = process.env.SEARCH_LOAD_ORIGIN?.trim() || "https://cultpodcasts.com";
const rounds = Math.max(1, Number(process.env.SEARCH_LOAD_ROUNDS || 2) || 2);
const stormPct = Math.max(0, Number(process.env.SEARCH_LOAD_STORM_PCT || 5) || 5);
const concurrencyLevels = (process.env.SEARCH_LOAD_CONCURRENCY || "1,5,8")
	.split(",")
	.map((s) => Number(s.trim()))
	.filter((n) => Number.isSafeInteger(n) && n >= 1);
const outPath = process.env.SEARCH_LOAD_OUT?.trim() || DEFAULT_OUT;

if (!concurrencyLevels.length) {
	console.error("SEARCH_LOAD_CONCURRENCY must list at least one positive integer");
	process.exit(2);
}

const guard = checkLoadTestConfirm(url, process.env);
if (!guard.ok) {
	console.error(guard.message);
	process.exit(2);
}
if (guard.confirmed) {
	console.warn(`SEARCH_LOAD_CONFIRM accepted for ${guard.host}: this run may load the production D1 search database.`);
}

const cases = buildCases();

/** @typedef {{ name: string, kind: string, status: number, latencyMs: number, engine: string | null, error?: string }} Sample */

/**
 * @param {Record<string, unknown>} body
 * @returns {Promise<Sample>}
 */
async function oneRequest(name, kind, body) {
	const started = performance.now();
	try {
		const resp = await fetch(url, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				origin,
				"user-agent": "cultpodcasts-search-load-test/sp-3.3"
			},
			body: JSON.stringify(body)
		});
		const latencyMs = Math.round(performance.now() - started);
		let engine = null;
		let error;
		try {
			const json = await resp.json();
			if (json && typeof json === "object" && !Array.isArray(json)) {
				engine = typeof json["@search.engine"] === "string" ? json["@search.engine"] : null;
				if (resp.status >= 400) {
					const msg = json?.error?.message ?? json?.error;
					error = typeof msg === "string" ? msg.slice(0, 200) : undefined;
				}
			}
		} catch {
			error = "non-json body";
		}
		return { name, kind, status: resp.status, latencyMs, engine, error };
	} catch (e) {
		return {
			name,
			kind,
			status: 0,
			latencyMs: Math.round(performance.now() - started),
			engine: null,
			error: e instanceof Error ? e.message : String(e)
		};
	}
}

/**
 * Run `jobs` with at most `concurrency` in flight.
 * @template T
 * @param {number} concurrency
 * @param {(() => Promise<T>)[]} jobs
 * @returns {Promise<T[]>}
 */
async function pool(concurrency, jobs) {
	/** @type {T[]} */
	const results = new Array(jobs.length);
	let next = 0;
	async function worker() {
		while (true) {
			const i = next++;
			if (i >= jobs.length) return;
			results[i] = await jobs[i]();
		}
	}
	const workers = Array.from({ length: Math.min(concurrency, jobs.length) }, () => worker());
	await Promise.all(workers);
	return results;
}

/** @param {number[]} values */
function percentile(values, p) {
	if (!values.length) return 0;
	const sorted = [...values].sort((a, b) => a - b);
	const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
	return sorted[idx];
}

/** @param {Sample[]} samples */
function summarise(samples) {
	const byStatus = /** @type {Record<string, number>} */ ({});
	const byEngine = /** @type {Record<string, number>} */ ({});
	const byKind = /** @type {Record<string, { n: number, ok: number, latencies: number[] }>} */ ({});
	let gatewayErrors = 0;
	for (const s of samples) {
		byStatus[String(s.status)] = (byStatus[String(s.status)] ?? 0) + 1;
		const eng = s.engine ?? "(none)";
		byEngine[eng] = (byEngine[eng] ?? 0) + 1;
		if (s.status === 502 || s.status === 503 || s.status === 504) gatewayErrors++;
		const bucket = (byKind[s.kind] ??= { n: 0, ok: 0, latencies: [] });
		bucket.n++;
		if (s.status >= 200 && s.status < 300) bucket.ok++;
		bucket.latencies.push(s.latencyMs);
	}
	const latencies = samples.map((s) => s.latencyMs);
	const n = samples.length;
	const stormRate = n ? (100 * gatewayErrors) / n : 0;
	return {
		n,
		byStatus,
		byEngine,
		byKind,
		gatewayErrors,
		stormRate,
		latency: {
			p50: percentile(latencies, 50),
			p95: percentile(latencies, 95),
			p99: percentile(latencies, 99),
			max: latencies.length ? Math.max(...latencies) : 0
		}
	};
}

/**
 * @param {number} concurrency
 * @param {Sample[]} samples
 * @param {ReturnType<typeof summarise>} summary
 */
function formatLevel(concurrency, samples, summary) {
	const statusLine = Object.entries(summary.byStatus)
		.sort(([a], [b]) => Number(a) - Number(b))
		.map(([k, v]) => `${k}×${v}`)
		.join(", ");
	const engineLine = Object.entries(summary.byEngine)
		.map(([k, v]) => `${k}×${v}`)
		.join(", ");
	const kindLines = Object.entries(summary.byKind)
		.map(([k, v]) => {
			const okPct = v.n ? ((100 * v.ok) / v.n).toFixed(1) : "0";
			return `  - ${k}: ${v.ok}/${v.n} ok (${okPct}%), p95=${percentile(v.latencies, 95)}ms`;
		})
		.join("\n");
	const failures = samples.filter((s) => s.status < 200 || s.status >= 400).slice(0, 12);
	const failLines = failures.length
		? failures.map((s) => `  - ${s.status} ${s.latencyMs}ms ${s.name}${s.error ? ` — ${s.error}` : ""}`).join("\n")
		: "  - (none)";
	const storm = summary.stormRate > stormPct ? "STORM" : "ok";
	return [
		`### concurrency=${concurrency} — ${storm}`,
		"",
		`- requests: ${summary.n}`,
		`- status: ${statusLine}`,
		`- @search.engine: ${engineLine}`,
		`- 502+503+504: ${summary.gatewayErrors} (${summary.stormRate.toFixed(2)}%; threshold ${stormPct}%)`,
		`- latency ms: p50=${summary.latency.p50} p95=${summary.latency.p95} p99=${summary.latency.p99} max=${summary.latency.max}`,
		`- by kind:`,
		kindLines,
		`- sample failures:`,
		failLines,
		""
	].join("\n");
}

async function main() {
	const startedAt = new Date().toISOString();
	console.log(`SP-3.3 load-test → ${url}`);
	console.log(`cases=${cases.length} rounds=${rounds} concurrency=${concurrencyLevels.join(",")} stormPct=${stormPct}`);

	/** @type {{ concurrency: number, samples: Sample[], summary: ReturnType<typeof summarise> }[]} */
	const levels = [];
	let stormed = false;

	for (const concurrency of concurrencyLevels) {
		/** @type {(() => Promise<Sample>)[]} */
		const jobs = [];
		for (let r = 0; r < rounds; r++) {
			for (const c of cases) {
				jobs.push(() => oneRequest(c.name, c.kind, c.body));
			}
		}
		console.log(`\nRunning concurrency=${concurrency} (${jobs.length} requests)…`);
		const samples = await pool(concurrency, jobs);
		const summary = summarise(samples);
		levels.push({ concurrency, samples, summary });
		if (summary.stormRate > stormPct) stormed = true;
		console.log(
			`  done: 5xx=${summary.gatewayErrors}/${summary.n} (${summary.stormRate.toFixed(2)}%) ` +
				`p95=${summary.latency.p95}ms engine=${JSON.stringify(summary.byEngine)}`
		);
	}

	const d1Responses = levels.reduce((n, l) => n + (l.summary.byEngine.d1 ?? 0), 0);
	const d1Exercised = d1Responses > 0;
	const d1Note = d1Exercised
		? `D1 served ${d1Responses} responses in this run.`
		: "**D1 not exercised**: no response carried `@search.engine: d1` (Azure is the served engine unless the target serves D1 as primary, and production only samples a share of searches into D1).";
	const verdict = !d1Exercised
		? stormed
			? `**D1 not exercised** — this run does not tick SP-3.3. At least one concurrency level exceeded ${stormPct}% 502/503/504 on the target that was hit (almost certainly Azure). That is not a G3 D1 result.`
			: `**D1 not exercised** — no response was served by D1, so this run does not tick SP-3.3 (gate: no overload storm at concurrency ~5 on replicated D1). The 502/503/504 rates above are for the target that was hit, not a D1 soak.`
		: stormed
			? `**Storm detected** — at least one concurrency level exceeded ${stormPct}% 502/503/504. Harden retries/backoff on the search path (SP-3.3) before cutover.`
			: `**No 503 storm** — every concurrency level stayed at or under ${stormPct}% 502/503/504 (gate: no overload storm at concurrency ~5 without client retries).`;
	const lines = [
		"# SP-3.3 load-test report",
		"",
		`- started: ${startedAt}`,
		`- finished: ${new Date().toISOString()}`,
		`- url: \`${url}\``,
		`- cases: ${cases.length} (browse subjects ${browseSubjectCount()}, series ${browseSeriesCount()}, free-text ${freeTextCount()})`,
		`- rounds per concurrency: ${rounds}`,
		`- concurrency levels: ${concurrencyLevels.join(", ")}`,
		`- storm threshold (502+503+504): ${stormPct}%`,
		`- ${d1Note}`,
		"",
		"## Results",
		"",
		...levels.map((l) => formatLevel(l.concurrency, l.samples, l.summary)),
		"## Verdict",
		"",
		verdict,
		""
	];

	mkdirSync(dirname(outPath), { recursive: true });
	writeFileSync(outPath, lines.join("\n"), "utf8");
	process.stdout.write("\n" + lines.join("\n"));
	console.log(`\nWrote ${outPath}`);
	process.exit(stormed ? 1 : 0);
}

function browseSubjectCount() {
	return cases.filter((c) => c.name.startsWith("browse-subject-")).length;
}
function browseSeriesCount() {
	return cases.filter((c) => c.name.startsWith("browse-series:")).length;
}
function freeTextCount() {
	return cases.filter((c) => c.kind === "text").length;
}

main().catch((e) => {
	console.error(e);
	process.exit(2);
});
