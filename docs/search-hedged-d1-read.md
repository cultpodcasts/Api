# Hedged D1 read (RPP #1863, Q-C)

Jon, 17 Dec 2026: when the first D1 read is slow, start a second one in parallel and take the first answer.
**No Azure fallback.** Code: [`workers/search/src/d1-hedge.ts`](../workers/search/src/d1-hedge.ts), used by
`docs/search` only. Tests: `tests/search-d1-hedge.business-rules.spec.ts`.

## Rules

- A read that has neither answered nor failed after **1000 ms** (`D1_HEDGE_DELAY_MS`) gets one hedge: the same
  page, count, facet and subject reads on a new read session.
- The first **successful** answer wins. A failed read is waited past while the other is still running. When both
  fail the Worker answers 503 with the first read's error, as it would without a hedge.
- A read that fails before 1000 ms is not hedged (overloads keep their retry in `d1-read-retry.ts`).
- Nothing calls Azure. If neither read answers, the api Worker's own abort applies (shadow: 1.5 s then 5 s;
  D1 primary: 3 s twice, then 504) and counts it as unavailable.
- The losing read cannot be cancelled (D1 has no abort); it is ignored, and it does not go on to its subjects
  lookup.
- In D1 primary, the log line `d1Hedge` describes the api attempt that answered, not an earlier failed one.
- There is no setting. Turning hedging off is a code change and a search Worker deploy.

## Bounds on extra load

| Bound | Value |
|-------|-------|
| Hedges per request reaching the search Worker | at most 1, never retried |
| D1 reads per user search, worst case in D1 primary | 2 api attempts x 2 (first read and hedge) = 4, plus overload retries |
| Per-isolate budget | each request earns 0.1 of a hedge, at most 10 saved: about 10% extra load in a long burst |
| No hedge when | the request has seen a D1 overload, the caller has gone, or the budget is spent |

The budget is per isolate, not global: many isolates each have their own allowance.

## Why 1000 ms

| Evidence (RPP #1863) | Value |
|----------------------|-------|
| First attempts that answered, 29 Nov - 6 Dec 2026 (6,490, api Worker end to end) | p95 550 ms, p99 804 ms, max 1,133 ms |
| Search Worker reads over 1 s, 7 days to 17 Dec | 76 of 10,714 (0.7%), nearly all with 1-2 ms of SQL |
| Shadow samples that retried in 7 days | 31; 27 recovered on a later request |
| Unavailable after the retry in those 7 days | 4 of 19,716 |

- Under 1% of reads on those figures pass 1000 ms, so the usual extra load is under 1%.
- A hedge at 1000 ms has 500 ms (about the p95) to answer before the api Worker's 1.5 s first shadow attempt
  aborts, and 2 s before a D1-primary attempt's 3 s.
- It is not below the 1000 ms after which overload retries stop starting.

Not shown by the data:

- That a hedge escapes a stall. The stalls come in 1-3 minute bursts and a retry 0.2-0.6 s later has landed
  inside the same burst.
- A stall before the search Worker's handler runs (in the service binding) is not covered: the hedge starts
  inside the handler.
- The figures were read before this change and at the old sample rate. The re-soak measures the real effect.

## Metrics

| Where | What |
|-------|------|
| search Worker log `search: d1 hedge` | one line per hedge started, even if the request never completes |
| search Worker log `search: d1 hedge skipped` | slow read not hedged; `reason` = `budget`, `overload` or `caller_aborted` |
| `search: d1 read`, `search: D1 failure`, `search: slow request` | `hedge` = `primary_won`, `hedge_won` or `both_failed` |
| `search shadow` line | `d1.hedge` |
| `search_shadow` Analytics Engine | `blob9` |
| api Worker search log (D1 primary) | `d1Hedge` |

Share of shadow samples that hedged, and how often the hedge won:

```sql
SELECT toStartOfInterval(timestamp, INTERVAL '1' DAY) AS bucket_day,
  sum(_sample_interval) AS samples,
  sumIf(_sample_interval, blob9 != '') AS hedged,
  sumIf(_sample_interval, blob9 = 'hedge_won') AS hedge_won,
  sumIf(_sample_interval, blob9 = 'both_failed') AS both_failed
FROM search_shadow
GROUP BY bucket_day ORDER BY bucket_day
```

The soak dashboard page does not show these yet. `d1.hedge` and `blob9` describe the last attempt the sample
got an answer from; count the `search: d1 hedge` lines for every hedge.

Availability (SLO 2) is unchanged: a request the hedge rescues was answered and is not unavailable; one where
both reads fail, or neither answers in time, still is. D1 latency on the soak (SLO 1) includes the effect of the
hedge.

## Deploy

The hedge runs in the **search** Worker, which deploys through `search-stack.yml` behind the
`cloudflare-production` approval, not through Workers Builds. Merging deploys production `api` (which only
records the outcome); the hedge itself is live after that approved search Worker deploy. Start the re-soak
clock after it.
