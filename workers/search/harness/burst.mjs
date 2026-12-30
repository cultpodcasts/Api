#!/usr/bin/env node
/**
 * Api#525 reproduction: a burst of long searches against the search Worker's limit, then one more
 * search to see what the burst left behind. The search Worker runs under `wrangler dev` behind a
 * service binding from a small stand-in for the api Worker (burst-caller/). Local only: no network,
 * no remote D1, synthetic words.
 *
 *   npm run search:migrate:local
 *   npm run search:burst:dev     (leave running)
 *   npm run search:burst         (second terminal)
 *
 * `BURST_WAIT_MS` is how long each caller of the burst waits before it abandons the search, per
 * attempt, as a comma list: `1500,5000` (default) is the api Worker's shadow sampler before Api#525,
 * `20000` is a D1-primary long search. `BURST_SIZE` defaults to 11 (about 3 in 10 of 25 searches).
 *
 * The last line is a further long search sent when the burst's callers have all gone: the time it
 * takes is the time abandoned searches still hold the limit.
 */
const url = "http://127.0.0.1:8789/";
const size = Math.max(1, Number(process.env.BURST_SIZE || 11) || 11);
const waits = (process.env.BURST_WAIT_MS || "1500,5000")
	.split(",")
	.map((s) => Number(s.trim()))
	.filter((n) => n > 0);

async function attempt(i, waitMs) {
	const started = Date.now();
	const response = await fetch(url, {
		method: "POST",
		headers: { "x-wait-ms": String(waitMs), "x-request-id": `burst-${i}-${waitMs}` },
		body: JSON.stringify({
			search: `alpha${i} bravo charlie delta echo foxtrot golf hotel india juliet`,
			searchMode: "any",
			queryType: "simple",
			count: true,
			top: 20
		})
	});
	return { outcome: await response.text(), ms: Date.now() - started };
}

async function search(i) {
	let result;
	for (const waitMs of waits) {
		result = await attempt(i, waitMs);
		if (result.outcome === "answered" || result.outcome === "busy") break;
	}
	return result;
}

const started = Date.now();
const results = await Promise.all(Array.from({ length: size }, (_, i) => search(i)));
const tally = {};
for (const { outcome } of results) tally[outcome] = (tally[outcome] ?? 0) + 1;
console.log(`burst of ${size} long searches, waiting ${waits.join(" then ")} ms: ${JSON.stringify(tally)} after ${Date.now() - started} ms`);
const probe = await attempt(size, 20_000);
console.log(`next long search: ${probe.outcome} after ${probe.ms} ms`);
