# D1 search shadow soak: SLOs and dashboard (SP-3.2)

[RPP #1323](https://github.com/cultpodcasts/RedditPodcastPoster/issues/1323), epic
[RPP #1312](https://github.com/cultpodcasts/RedditPodcastPoster/issues/1312). Running and passing the soak is gate SP-G3,
[RPP #1316](https://github.com/cultpodcasts/RedditPodcastPoster/issues/1316). This is the gate
before production `/search` moves from Azure AI Search to the D1 search Worker. The sync and
reconcile design is in RPP `docs/search-platform/sync-and-replication.md`. The sampler is
described in `workers/search/README.md` (`search shadow` log, SP-3.1, Api #228).

## What runs

```mermaid
flowchart TD
  U["User POST /search"] --> API["api Worker"]
  API --> AZ["Azure AI Search"]
  AZ --> R["Results returned to user, Azure only, latency unchanged"]
  API --> S{"searchShadowEnabled = true and random draw under searchShadowSampleRate 0.3?"}
  S -- "no, 70%" --> X["Nothing else happens"]
  S -- "yes, 30%" --> W["ctx.waitUntil: send the same query to the D1 search Worker via SEARCH binding"]
  W --> T1{"D1 answers 200 within searchShadowTimeoutMs 1500 ms?"}
  T1 -- yes --> C["Compare first searchShadowTopN 10 result ids, Azure vs D1; attempts = 1"]
  T1 -- "no: timeout" --> R1["Abort attempt 1; retry at once"]
  T1 -- "no: 503 / 429 / overload" --> B1["Wait 200–600 ms (jitter); retry"]
  T1 -- "no: anything else (4xx, binding error)" --> F1["No retry; attempts = 1"]
  R1 --> T2{"Retry answers 200 within searchShadowRetryTimeoutMs 5000 ms?"}
  B1 --> T2
  T2 -- yes --> C2["Compare top ids; attempts = 2; retryReason; d1.latencyMs = retry only"]
  T2 -- no --> TO["Log the retry's failure, attempts = 2; 429 / 5xx / timeout count as D1 unavailable"]
  C --> L["One 'search shadow' log line in Workers Observability"]
  C2 --> L
  TO --> L
  F1 --> L
  L --> SLO["Soak: 7 consecutive days meeting every SLO, RPP #1316"]
```

| Setting | Production | Meaning |
|---------|------------|---------|
| `searchShadowEnabled` | `"true"` | On/off kill switch. `"false"` (or a rate of `"0"`) stops the sampler. |
| `searchShadowSampleRate` | `"0.3"` | About 3 in 10 production searches (raised from 1 in 10 for the D1 cutover, Q-B option 3, RPP #1863; raised before the re-soak clock starts so the soak runs on the final config) is also sent to D1. Preview and local use `"0.01"` with the switch off. |
| `searchShadowTopN` | `"10"` | How many leading result ids from each engine are compared. |
| `searchShadowTimeoutMs` | `"1500"` | First-attempt abort after 1.5 seconds (Api #346; it was 3 s on every attempt under Api #334). Evidence, 29 Nov – 6 Dec 2026 first attempts that answered (6,490, all browse): p95 550 ms, p99 804 ms, max 1,133 ms, **0** over 1.5 s (40, 0.62%, over 1 s); see #346. Revisit if the share over 1.5 s nears 0.1%. Allowed range: 100–30000. The D1 primary path uses a separate in-code constant, `SEARCH_PRIMARY_TIMEOUT_MS`, not this var, and does not fall back to Azure. |
| `searchShadowRetryTimeoutMs` | `"5000"` | Abort for the **one** retry, after 5 seconds (raised from 3 s on 11 Dec 2026: retries that answered took 1.1 to 1.8 s, and 4 unavailable samples since 7 Dec were retries that ran past 3 s); never shorter than `searchShadowTimeoutMs`. A timeout and a transient 503 / 429 / overload share this single retry (they never stack), so waitUntil spends at most 1.5 s + 0.6 s + 5 s. A sample that still fails after the retry is logged with the retry's result (`d1.error = "timeout"`, or its status) and, for a timeout, 429 or 5xx, counted as D1 unavailable (`slo.d1Unavailable = true`). Logged `d1.latencyMs` is the **last** attempt only. Allowed range: 100–30000. |

SP-4.1 (Api #230) adds wrangler vars parsed in `src/searchEngine.ts` (`SearchEngine` and `SearchD1Index` enums):

| Setting | Production | Preview | Meaning |
|---------|------------|---------|---------|
| `searchPrimaryEngine` | `"azure"` | `"azure"` | Served `POST /search` engine. Default `azure` (safe). A deliberate preview change to `d1` in `wrangler.jsonc` switches api-preview to D1 when the preview soak starts (option B, Jon, 18 Dec 2026). |
| `searchD1Index` | `"production"` | `"production"` | Which D1 Worker to use: `production` (`SEARCH` → Worker `search` / `cultpodcasts-search`) or `preview` (`SEARCH_PREVIEW` → `search-preview` / `cultpodcasts-search-preview`). api-preview binds both. Every wrangler env that runs `POST /search` binds `SEARCH`; api-preview also binds `SEARCH_PREVIEW` (required there). This setting is for reads only: on api-preview every `/search/admin/*` route uses `SEARCH_PREVIEW`. |

When primary is D1, shadow sampling is skipped (do not shadow D1 against itself) and Azure is not called. Each D1 primary attempt uses the in-code constant `SEARCH_PRIMARY_TIMEOUT_MS` (3000 ms; not an env var) via the shared `fetchD1Search` helper. Transient failures (timeout, a thrown binding call, or HTTP 5xx) are retried once; 400 and other 4xx are not (400 is unsupported facet/filter syntax — see Api #231; 429 is forwarded with `Retry-After`). After the retry is exhausted, a timeout is **504** and other give-ups are **502**, both as `{ error: { code: "UpstreamSearchError", ... } }` stamped `@search.engine: "d1"`, logged with `requestId` and `attempts`. Other D1 HTTP error responses are returned to the client with the same stamp. The `SEARCH` service binding is required (there is no missing-binding fallback).

These settings, including the kill switch, take effect when production `api` deploys, and a merge to `main` deploys it within minutes via Workers Builds (`docs/workers-builds-deploy.md`, evidence Api#362), so merging a change to them IS the deploy. The same merge publishes `api-preview`. **Pushes to any PR branch also redeploy the shared `api-preview` host** with that branch's vars. The preview default is `searchPrimaryEngine=azure`, so publishing this code serves Azure until a deliberate change sets the preview var to `d1`.

- The api Worker samples production `POST /search` requests when the switch is on (see the table). Preview and local stay off.
- Each sampled request sends the same rewritten body to the D1 search Worker over the `SEARCH`
  binding, on `ctx.waitUntil`. Azure is still the result users get, and their latency is unchanged.
- Each sample logs one line, `message = "search shadow"`, on the **`api`** Worker, including `attempts` (1 or 2)
  and, when it retried, `retryReason` (`timeout` or `transient`).
- A long search (3 or more words) can wait its turn in the search Worker (Api #525), so its sample gets the D1-primary
  budget of 20 s instead of `searchShadowTimeoutMs`, and is not sent again after a timeout or after a busy answer
  (`d1.error = "busy"`: it waited 15 s for a turn; counted as D1 unavailable).
- A D1 call is retried **once** (Api #334, Api #346) when the first attempt timed out (at once) or
  D1 answered 503 / 429 / an overload (after a 200–600 ms jittered pause, because D1's overload window
  is 10 seconds). A 4xx, a 200, or a binding error that is not an overload is not retried. If the retry
  also fails, the sample is logged with the retry's result, for example `d1.error = "timeout"`, no
  `d1.status`, `attempts = 2`, and `slo.d1Unavailable = true`. A hung D1 therefore counts against
  availability instead of disappearing from the log. A successful retry is available
  (`slo.d1Unavailable = false`); its `d1.latencyMs` is only the second attempt.
- The search Worker also retries a D1 overload itself before it answers 503 (Api #346): up to 3
  attempts, 50–100 ms then 100–200 ms jittered pauses, a fresh read session each time, and no new
  attempt starts once 1 s of the request has gone. That bounds starts, not finishes: with D1's fast
  overload answers (~50 ms) a retried request normally finishes inside the shadow's 1.5 s first
  attempt, but a slow final read can still run past it (then the shadow's own retry applies).
  Reads only; `/admin/*` writes are never retried. Its `search: d1 read` and `search: D1 failure`
  lines carry `attempts` and `retryCount`.
- **Kill switch:** set `searchShadowEnabled` to `"false"`, or the rate to `"0"`, then deploy production `api` as above.

## The soak

- **Length:** 7 consecutive days with every SLO met. Day 1 is the first full day after the production
  `api` deploy that carries this config (a merge to `main` deploys `api` within minutes via Workers Builds; see the kill switch above), and
  only once the prerequisites below hold.
- **Daily check:** evaluate each SLO once a day over the previous 24 hours, plus once over the
  whole 7 days at the end.
- **Any breach restarts the clock.** A breach is any SLO missed in a daily check, or a drift check
  above the limit. Fix the cause, then restart day 1.
- **Minimum sample:** a day with fewer than **200** `search shadow` samples, or fewer than **50**
  browse samples for the overlap SLO, has no verdict. It neither breaks nor extends the clock;
  the 7-day evaluation still has to pass.
- **Prerequisites:** these must be true before day 1, or day 1 is meaningless.
  - Production D1 is loaded, and a `D1SearchReconcile --full` dry run shows drift ≤ 0.5%.
  - The Functions push the index's changes to D1 (`d1SearchProductionEnabled` on in RPP
    `Infrastructure/functions.bicepparam`). Without the drip, D1 falls behind Azure during the soak,
    and counts and overlap degrade for reasons that have nothing to do with D1 search quality.

## SLOs

| # | SLO | Measured on | Pass |
|---|-----|-------------|------|
| 1 | Latency | `slo.bothOk = true` samples | D1 p95 `d1.latencyMs` ≤ Azure p95 `azure.latencyMs` |
| 2 | Availability | all samples, **rolling 7 days** (see below) | D1 unavailable rate over the rolling 7 days ≤ the limit. The limit is **0.1%** over the rolling 7 days (**DECIDED by Jon 17 Dec 2026**, RPP #1863 Q11/Q12 option 1); investigate beyond it. Post-flip hard rollback trigger (**DECIDED**, same date): more than 5% of searches unavailable for 15 minutes in a row, roll back immediately |
| 3 | Result counts | samples with `slo.countWithin` present | `slo.countWithin = true` on ≥ 99% |
| 4 | Browse overlap | `queryKind = "browse"` samples with `slo.overlapOk` present (both 200, Azure had at least one hit) | `slo.overlapOk = true` on ≥ 95% |
| 5 | Drift | the week's full reconcile | drift ≤ 0.5% |

**Availability is judged over a rolling 7 days (Jon, Q-B option 3, RPP #1863).** SLO 2 is no longer
decided on a single day. At about 1,000 browse lookups plus about 70 typed searches a day, sampled, one
timeout is a large share of a thin day (at the old 10% rate, 1 of about 400 samples is 0.25%), whereas the 7-day
total was 4 of 19,716. The gate is therefore: `slo.d1Unavailable = true` samples divided by all samples, summed over
the 7 days ending at the day being judged, compared with the limit. The **limit is 0.1%** (**DECIDED by Jon 17 Dec 2026**, Q11/Q12 option 1). The 0.05% amber in the RAG table is a
historical dashboard heuristic, not part of the decision. Report the 7-day rate beside the
number of unavailable samples and their `d1.error` classes. The per-day SLO 2 cell on the dashboard is
not the gate: the rolling-7-day rate is. (This is a definition only: `src/searchShadowSoak.ts` and the
dashboard still compute the per-day cell, and the 15-minute hard-trigger alert does not exist yet: both are code follow-ups tracked under #1863.) The sample rate was raised
from 0.1 to 0.3 in production (Api #408) and must land before the re-soak clock starts, so the whole soak runs on the final
config; days before that deploy do not count toward the at-least-3-green-day re-soak.

**Per-sample verdicts.** Workers Observability can only compare a field with a constant, never
two fields with each other. So the sampler computes every Azure-vs-D1 comparison itself
(`shadowSlo()` in `src/searchShadow.ts`) and logs it as a field:

| Field | Type | Meaning |
|-------|------|---------|
| `queryKind` | string | `browse`: no free text (empty or `*`), so a podcast or subject listing. `text`: a typed search |
| `queryText` | string | The typed search text (absent for browse). Named `queryText`, not `query`: see [Text and browse](#text-and-browse-samples-api-348) |
| `orderby` | string | The sort both engines were asked for (Api #421), trimmed, at most 200 characters. `""` when the request sent none or an empty one (the website's default "rank" sort) |
| `skip`, `top` | number | The paging both engines were asked for (Api #421). Absent when the request did not send them |
| `azure.topIds`, `d1.topIds` | string[] | The compared hit ids, at most `searchShadowTopN`, on every sample |
| `azure.latencyMs`, `d1.latencyMs` | number | Time from the api Worker to each engine's full answer, in ms. D1 is measured over the service binding |
| `azure.status`, `d1.status` | number | HTTP status (absent if the engine never answered) |
| `azure.count`, `d1.count` | number | `@odata.count` |
| `azure.cacheStatus` | string | Azure only: `cf-cache-status` of the edge-cached Azure call (`HIT`, `MISS`, …). D1 is never edge-cached |
| `overlap.matched` | number | How many of Azure's top 10 ids are also in D1's top 10 |
| `overlap.sameOrder` | boolean | The two top-10 lists are identical, in order |
| `slo.d1Ok` | boolean | D1 answered 200 with no error |
| `slo.d1Unavailable` | boolean | D1 answered 429 or 5xx, or not at all (the binding threw, or the call hit `searchShadowTimeoutMs`: `d1.error = "timeout"`). A 4xx is a failure but not "unavailable" |
| `slo.bothOk` | boolean | Both engines answered 200. Only these samples carry the verdicts below |
| `slo.countDelta` | number | D1 count minus Azure count |
| `slo.countWithin` | boolean | \|countDelta\| ≤ max(2, 0.1% of the Azure count) |
| `slo.overlapNeeded` | number | min(9, number of Azure ids): 9 of the top 10 for a full page, all of a shorter list. **Absent when Azure returned no hits** |
| `slo.overlapOk` | boolean | `overlap.matched ≥ slo.overlapNeeded`. Absent when Azure returned no hits, so an empty page never passes SLO 4 vacuously (its count verdict still applies) |

Nested fields are flattened with dots. That is how Workers Observability already indexes the
api Worker's `searchLog` object lines (for example `query.filter` and `errors.searchStatus`).

### Text and browse samples (Api #348)

The soak is only a fair test of D1 full-text search if typed searches are sampled as well as browse
lookups. From 29 Nov to 6 Dec 2026 Workers Observability held **no** `queryKind = "text"` shadow
line (about 6,490 samples, all browse), though typed searches do reach the handler
(`query.mode = "search"`, about 70 a day against about 1,000 browse and short-link lookups).

The code path for typed searches is the same as for browse: they are scheduled at the same
`searchShadowSampleRate` after the Azure answer. The one field that only a typed shadow line
carried was a string named `query`. Every `/search` request also logs a `searchLog` line whose
`query` is an **object** (`query.mode`, `query.filter`, ...), and Workers Observability keeps one
type per key. No shadow line with a string `query` exists in the 7-day window, which fits the typed
lines being the ones that were lost. The shadow line now names the text `queryText`.

After this deploys, expect about `sampleRate × typed searches` text lines a day (about 21 a day at
the production 30%) in Workers Observability (`queryKind = "text"`, with the text on `queryText`).
This change refs Api #348 and does not close it. #348 stays open until that check shows text
lines at roughly that rate. If `queryKind = "text"` is still empty after a day, the cause is
something else.

The soak page already reads Analytics Engine `blob1` (`queryKind`), written since SP-3.2,
in-process after the `console.info` log line, so it does not depend on the renamed log field.
Historical `textSamples` for 29 Nov–6 Dec will be visible as soon as this deploys:
`textSamples > 0` historically would support the Observability clash (Analytics Engine wrote,
logs were lost); `textSamples = 0` historically would mean typed shadows never reached
`runSearchShadow`, and renaming `queryText` would not be enough. The page shows text samples
next to browse, charts them, shows `textUnavailable` next to the text sample count, and prints
**No typed-search samples** when a day has samples but no typed search. Those counts and the
note are not an SLO and do not change any verdict.

## Dashboard: saved queries

Save each one in **Workers & Pages → Observability → Query Builder** (Save query). Use the names
below and set the timeframe to the last 24 hours for the daily check, or the last 7 days for the
final one; 7 days is Workers Observability's maximum range. The JSON is the same query in the
Observability API / MCP shape (`view`, `parameters`), so it can also be run with the Cloudflare
observability tools. Every query filters to the production api Worker:

```json
{ "key": "$metadata.service", "operation": "eq", "type": "string", "value": "api" },
{ "key": "message", "operation": "eq", "type": "string", "value": "search shadow" }
```

These two filters are referred to as **BASE** below.

### 1. `soak 1 latency p95`

```json
{
  "view": "calculations",
  "parameters": {
    "filters": [BASE, { "key": "slo.bothOk", "operation": "eq", "type": "boolean", "value": true }],
    "calculations": [
      { "key": "azure.latencyMs", "keyType": "number", "operator": "p95", "alias": "azure_p95" },
      { "key": "d1.latencyMs", "keyType": "number", "operator": "p95", "alias": "d1_p95" },
      { "operator": "count", "alias": "samples" }
    ]
  }
}
```

**Pass:** `d1_p95 ≤ azure_p95`.

**Diagnostic:** add a group-by on `azure.cacheStatus`. Azure answers from the edge cache on a
`HIT`, and D1 never does, so a failure driven by `HIT` samples is a cache effect, not D1 being
slower. The SLO is still judged over all samples, as agreed. If it fails only because of cache
hits, take that to Jon rather than changing the rule silently. After the switch, D1 answers
would sit behind the same cache.

### 2. `soak 2 availability`

```json
{
  "view": "calculations",
  "parameters": {
    "filters": [BASE],
    "calculations": [{ "operator": "count", "alias": "samples" }],
    "groupBys": [{ "type": "boolean", "value": "slo.d1Unavailable" }]
  }
}
```

**Pass:** `true / (true + false) ≤ 0.001`.

**Diagnostic:** to see what failed, change the group-by to `d1.status`, or list events with
`slo.d1Ok = false`. On the search Worker (`$metadata.service = "search"`), D1 failures log
`$metadata.message = "search: D1 failure"`.

**Error-class breakdown (Analytics Engine `search_shadow`):** group unavailable samples by
`blob1` (queryKind), `blob3` (d1.status), `blob4` (d1.error); `blob5` (retryReason) and
`double11` (attempts) show how many samples only passed thanks to the retry. Week of 23–29 Nov 2026 was
**100% browse + `timeout`** (Api #334). **Unreconciled classification (14 Dec 2026, Api #363).** Api #361 and #362 report that of 31
unavailable samples from 23 Nov to 11 Dec 2026, 30 were timeouts (26 single-attempt at 3 s before the
retry shipped, and 4 retries that ran past the 3 s retry budget on 7, 8, 10 and 11 Dec) and one
(1 Dec) was a fast `503 ServiceUnavailable` (D1 overload); #361 also calls 5 Dec a 3000 ms timeout.
Those figures come from the tickets (#361, #362, #363) and were **not re-run** for this doc; the
"26 before the retry shipped" split is not independently verified. They conflict with Api #346's
Workers Observability reading of 29 Nov – 6 Dec (10 unavailable samples, all browse 503, slowest
44 ms, `attempts` 1, 5 Dec a fast 503), which this doc previously repeated as "all fast overloads".
Which is right is unsettled; it needs the read-only error-class SELECT above, which needs Jon's
approval and has not been run. Retries that answered took 1.1 to 1.8 s (Api #361), which is why the
retry budget was raised to 5 s (Api #362). **What the search Worker's own D1 read retry covers**
(Api #346, `workers/search/src/d1-read-retry.ts`): fast overloads only. It does not cover a timeout;
a timeout is handled by the api Worker's single shadow retry (`runSearchShadow`), below.
The api Worker now retries the shadow D1 call **once** on a timeout or a transient 503 / 429 /
overload; `attempts` on the `search shadow` log is 1 or 2 and `retryReason` says why. **Final**
`slo.d1Unavailable` still drives this SLO (a successful retry counts as available). The SLO itself
is unchanged.

### 3. `soak 3 counts`

```json
{
  "view": "calculations",
  "parameters": {
    "filters": [BASE, { "key": "slo.countWithin", "operation": "exists", "type": "boolean" }],
    "calculations": [{ "operator": "count", "alias": "samples" }],
    "groupBys": [{ "type": "boolean", "value": "slo.countWithin" }]
  }
}
```

**Pass:** `true / (true + false) ≥ 0.99`.

**Diagnostic:** list events with `slo.countWithin = false`, showing `queryText`, `filter` and
`slo.countDelta`. A steady positive delta means D1 is matching more than Azure: a tokenizer
or filter difference. A negative delta on new episodes means sync lag.

### 4. `soak 4 browse overlap`

```json
{
  "view": "calculations",
  "parameters": {
    "filters": [
      BASE,
      { "key": "queryKind", "operation": "eq", "type": "string", "value": "browse" },
      { "key": "slo.overlapOk", "operation": "exists", "type": "boolean" }
    ],
    "calculations": [{ "operator": "count", "alias": "samples" }],
    "groupBys": [{ "type": "boolean", "value": "slo.overlapOk" }]
  }
}
```

**Pass:** `true / (true + false) ≥ 0.95`. The `exists` filter leaves out samples where Azure
returned no hits; those carry no overlap verdict.

**Diagnostic:** list events with `slo.overlapOk = false`, showing `filter`, `orderby`, `skip`, `top`,
`overlap.matched`, `azure.topIds` and `d1.topIds` (Api #421). Classify by `orderby` first:

- `orderby = ""`: expected to miss. With no sort, Azure returns browse hits in an arbitrary key
  order while D1 returns `release DESC, id ASC`, so the two pages need not share ids.
- A sort on release date: usually a missing or stale document (sync) or a tie-break difference on
  the same release time.

These samples still count towards SLO 4 as before; how SLO 4 should treat empty-`orderby` browse
is an open decision (Api #421).

#### `soak 4b browse overlap by orderby`

```json
{
  "view": "calculations",
  "parameters": {
    "filters": [
      BASE,
      { "key": "queryKind", "operation": "eq", "type": "string", "value": "browse" },
      { "key": "slo.overlapOk", "operation": "exists", "type": "boolean" }
    ],
    "calculations": [{ "operator": "count", "alias": "samples" }],
    "groupBys": [
      { "type": "string", "value": "orderby" },
      { "type": "boolean", "value": "slo.overlapOk" }
    ]
  }
}
```

How Query Builder shows the `""` group has not been checked. The same split, and the failing ids, can
be read from Analytics Engine `search_shadow` with the SQL API (not yet run against live data). Rows
written before Api #421 have an empty `blob6` whatever they asked for, so start the window after
that deploy:

```sql
SELECT blob6 AS sort_order, double8 AS overlap_ok, sum(_sample_interval) AS samples
FROM search_shadow
WHERE double9 = 1 AND double7 = 1 AND timestamp > NOW() - INTERVAL '1' DAY
GROUP BY sort_order, overlap_ok
ORDER BY sort_order, overlap_ok
```

```sql
SELECT timestamp, blob6 AS sort_order, double12 AS skip_, double13 AS top_,
 double10 AS matched, blob7 AS azure_ids, blob8 AS d1_ids
FROM search_shadow
WHERE double9 = 1 AND double7 = 1 AND double8 = 0 AND timestamp > NOW() - INTERVAL '1' DAY
ORDER BY timestamp DESC
LIMIT 100
```

Text queries are ranked differently by the two engines (BM25 versus Azure's scoring), so their
overlap is reported but is not an SLO. Run the same query with `queryKind = "text"` to watch it.

### 5. Drift (not in Workers Observability)

Drift comes from the Cosmos ↔ D1 reconcile, which runs in RPP, not in a Worker. Once a week,
Jon runs the console as a **dry run**:

```powershell
D1SearchReconcile --full
```

Read `drift x.xx%` from its summary line. **Pass:** ≤ 0.5%.

The Indexer's weekly timer (`D1SearchReconcile`, Sundays 04:30 UTC) logs the same line to
Application Insights, but only once `d1SearchProductionEnabled` is on. It stops at a 4.5-minute
budget, so a full pass may not finish there. Until a timer run is seen to complete, the console
run is the measurement. When it does run, this is the query:

```kusto
traces
| where timestamp > ago(7d)
| where message startswith "D1 search reconcile:"
| project timestamp, Outcome = tostring(customDimensions.Outcome), Drift = todouble(customDimensions.Drift),
          Missing = toint(customDimensions.Missing), Stale = toint(customDimensions.Stale),
          Orphans = toint(customDimensions.Orphans)
| order by timestamp desc
```

## Dashboard page

**`/docs/search-shadow-soak`** on the api Worker (linked from the `/docs` header) shows the soak
without the Query Builder: today (in progress) and the last 7 complete **UTC** days, plus a
7-day total, with each SLO's value against its target, pass / fail / no verdict, the sample
counts, and the consecutive green-day streak ([Api #304](https://github.com/cultpodcasts/Api/issues/304)).

- **Auth:** the same Auth0 docs session as `/docs` (`requireOpenApiAuth` on `/docs/*`): log in at
  `/docs/login`, and the token must carry the **`admin`** permission. No new auth path.
  `/docs`, `/docs/*` and `/openapi.json` share that one gate. A bearer header is tried first; if it does
  not verify (for example Swagger UI's stale saved token), the docs-session cookie is tried, and the
  `admin` check applies to whichever verified ([Api #310](https://github.com/cultpodcasts/Api/issues/310)).
  The page uses the same header as `/docs` (environment banner, version badge, Logout) plus an
  **API docs** link, without the token menu. On both pages the header is a normal row at the top
  of the page: it scrolls away with it and never floats over the content ([Api #312](https://github.com/cultpodcasts/Api/issues/312)).
- **Data:** every sample is also written as one **Workers Analytics Engine** data point
  (`SearchShadowAnalytics` binding; dataset `search_shadow` on `api`, `search_shadow_preview` on
  `api-preview`, `search_shadow_local` locally). The page reads it with the
  [Analytics Engine SQL API](https://developers.cloudflare.com/analytics/analytics-engine/sql-api/)
  (5 queries per page load: daily counts, daily / 7-day / hourly-today latency p50 and p95, and
  latency split by Azure edge-cache status; nothing is cached). Analytics Engine keeps 3 months, so the streak looks
  back 30 days. Samples are only recorded from the `api` deploy that carries this binding.
- **Why not the Workers Observability query API:** its telemetry query endpoint only accepts tokens with
  `Workers Observability: Write`, which cannot be scoped read-only, and its range is capped at 7 days.
  The Analytics Engine SQL API needs only `Account Analytics: Read`.
- **Verdicts:** the SLO rules above. A day passes only when SLOs 1–4 all pass; any fail is a fail and
  ends the streak; a day under the minimum sample (200, or 50 browse samples for overlap) has no
  verdict and neither breaks nor extends it. Latency is the weighted p95 over `slo.bothOk` samples.
  The 7-day row judges the 7 complete days together.
- **Layout** ([Api #312](https://github.com/cultpodcasts/Api/issues/312)): a status hero (one plain
  sentence, Day 1 and the earliest finish date, and a 7-step tracker of green days); **Today so far**
  as cards (samples against the 200 / 50 minimums, D1 p95 vs Azure, D1 errors, counts match, browse
  overlap), each with a provisional icon against its target; **Past 7 days** as a table with only the
  days that have data (empty days are collapsed to one line) plus the 7-day total; the charts; and a
  collapsed **How this works** with the SLO rules. Detail sits in icon tooltips.
- **Icons** (inline SVG): green check = pass, amber triangle = passes but close to the limit, red
  cross = over the limit, grey hourglass = not enough data yet. A day with too few samples is grey,
  not amber: amber is only a real margin. Today's icons apply the same thresholds to the values so
  far and never count towards the streak. **Earliest finish** assumes every day from Day 1 passes;
  with no run yet, today is Day 1 if it is on course for 200 samples, otherwise tomorrow.
- **Live:** while the page is open it refetches itself every 60 s (same URL, same docs session) and
  swaps the content in place, with a **Live · updated HH:MM:SS UTC** indicator and Pause / Resume. It
  does not poll while the tab is hidden and refreshes when the tab is shown again. If the session
  has expired (a redirect to login, 401 or 403) it stops and shows **Session expired · reload**.
- **Charts** (inline SVG, no library), oldest day first: speed by day (p50 and p95, D1 at or below Azure);
  speed today by hour (UTC); samples per day with the 200 / 50 minimums; D1 errors and timeouts
  (`d1.error = "timeout"`) with the 0.1% limit; counts match; browse overlap; and Azure latency on
  edge-cache `HIT` vs `MISS` searches next to D1's p95 on the same searches (other cache statuses are
  not charted). A chart with no values shows **No data yet** instead of empty axes.
- **Drift (SLO 5)** is not visible to the Worker (it comes from the RPP reconcile), so the page links
  to [§ 5. Drift](#5-drift-not-in-workers-observability) from **How this works**. It is not part of
  the page's streak.

### Red / amber / green

Every SLO cell, every day and the summary carry a RAG on top of the pass / fail / no-verdict verdict:

| RAG | Meaning |
|-----|---------|
| **Red** | Breach (the SLO's verdict is fail) |
| **Amber** | Passes but within the margin below, **or** no verdict because of too few samples (the page shows this case as a grey hourglass, not amber) |
| **Green** | Passes with margin |

Margins (named constants in `src/searchShadowSoak.ts`):

| SLO | Red (breach) | Amber when | Constant |
|-----|--------------|------------|----------|
| 1. Latency | D1 p95 > Azure p95 | D1 p95 > 90% of Azure's p95 | `SOAK_RAG_LATENCY_RATIO = 0.9` |
| 2. Availability | unavailable > 0.1% (per day here; the decided gate is the rolling 7 days) | unavailable > 0.05% (historical heuristic) | `SOAK_RAG_UNAVAILABLE_AMBER = 0.0005` |
| 3. Counts | agree < 99% | agree < 99.5% | `SOAK_RAG_COUNT_WITHIN_AMBER = 0.995` |
| 4. Browse overlap | ok < 95% | ok < 97% | `SOAK_RAG_OVERLAP_AMBER = 0.97` |

A day's RAG is the worst of its four. Today is shown as provisional. The **overall** RAG is red when
the latest judged complete day failed; otherwise it is the worst RAG of the days in the current run
(complete days with samples, back to the last fail), plus the 7-day row once the run reaches 7 days,
so failures before the clock restarted do not keep it red. With nothing judged yet it is amber.

| Data point field | Meaning |
|------------------|---------|
| `index1` | `search-shadow` |
| `blob1` … `blob4` | `queryKind`, `azure.cacheStatus`, `d1.status`, `d1.error` (no query text) |
| `blob5` | `retryReason` (`timeout` / `transient`), empty when not retried (Api #346) |
| `blob6` | `orderby`, at most 200 characters (Api #421) |
| `blob7`, `blob8` | Azure ids and D1 ids, comma-separated, at most 10 each, **only** when `slo.overlapOk` or `slo.countWithin` is false; otherwise empty (Api #421) |
| `blob9` | `d1.hedge` (`primary_won` / `hedge_won` / `both_failed`), empty when the last attempt did not hedge (RPP #1863, [hedged D1 read](./search-hedged-d1-read.md)) |
| `double1`, `double2` | `azure.latencyMs`, `d1.latencyMs` |
| `double3`, `double4` | `slo.d1Unavailable`, `slo.bothOk` (1/0) |
| `double5`, `double6` | `slo.countWithin` present, `slo.countWithin` |
| `double7`, `double8` | `slo.overlapOk` present, `slo.overlapOk` |
| `double9`, `double10` | browse sample (1/0), `overlap.matched` |
| `double11` | `attempts` (1 or 2; Api #346). The `daily` query's `retried` = `sumIf(_sample_interval, double11 > 1)`, shown next to timeouts on the page. Points before #346 have no `double11` (read as 0, so not retried). |
| `double12`, `double13` | `skip`, `top`; 0 when the request did not send them (Api #421) |

### Setup (Jon)

1. **Create the token.** Cloudflare dashboard → My Profile → API Tokens → Create Token → Custom token
   (an account API token under Manage Account → API Tokens works too):
   - Permissions: **Account → Account Analytics → Read**. Nothing else.
   - Account resources: **Include → the cultpodcasts account** (`bae3f835f19899c6eee1ec48f2d658cf`) only.
   - No zone resources. Leave Client IP Address Filtering empty (the Worker calls from Cloudflare's network). An expiry is optional.
2. **Set the secret** (it is prompted for, never on the command line; from the Api repo root):

   ```powershell
   # production: top-level Worker `api` (not --env production)
   npx wrangler secret put cfAnalyticsReadToken --env=
   # preview: `api-preview`
   npx wrangler secret put cfAnalyticsReadToken --env preview
   ```

   Or add `cfAnalyticsReadToken=` to `scripts/local-secrets.*.env` and run `set-secrets-*.ps1`.
   Locally, put it in `.dev.vars`.
3. **No other setup.** `cloudflareAccountId` and `searchShadowAnalyticsDataset` are plain `vars` in
   `wrangler.jsonc`, and Analytics Engine creates each dataset on its first write. Both take effect with
   the next manual `api` / `api-preview` deploy.

Until the token is set the page answers 503 "Not configured" and names the missing setting.

## Evaluating a day

1. Run queries 1–4 over the last 24 hours, and record the numbers on RPP #1323 (one comment a day).
2. If any query fails and has at least the minimum sample, that is a breach. Note it, fix it, and
   restart at day 1.
3. On day 7, run queries 1–4 over the last 7 days, and run the drift check. If all pass, the soak
   is over, and the production switch (Api #231/#232) can be scheduled with Jon.

## Known limits

- The search Worker's own lines (`search: d1 read`, `search: admin write`) are logged as
  `console.log(name, object)`. Workers Observability indexes only the name of such a line
  (`$metadata.message`), not the object's fields, so per-region D1 timings (`servedByRegion`,
  `sqlDurationMs`) cannot be charted today. None of the SLOs above need them.
- A shadow sample that fails on timeout can be traced into the search Worker by its `requestId`
  (Api #392): `search: request arrival` is logged when the handler starts, and `search: slow request`
  (at 1000 ms), `search: caller aborted` (best effort) and the extra `colo`, `batchMs` and `subjectsMs`
  fields on `search: d1 read` / `search: D1 failure` say where the time went. An arrival line with no
  completion line is itself the signal. See `workers/search/README.md`, "Request tracing for
  Worker-to-D1 stalls". These lines do not change any SLO, response or retry budget.
- Once `searchPrimaryEngine` is `d1` the shadow sampler is skipped and this dashboard and queries 1 to 4 go blind. What replaces them (PROPOSED, decision pending) is in [`search-post-flip-monitoring.md`](./search-post-flip-monitoring.md).
- Latency is measured from the api Worker, so both engines include their network path. D1's
  path includes the service binding.
