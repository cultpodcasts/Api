# D1 search: post-flip monitoring (cutover T2)

[Api #395](https://github.com/cultpodcasts/Api/issues/395), part of epic
[RPP #1312](https://github.com/cultpodcasts/RedditPodcastPoster/issues/1312), gate G4
[RPP #1317](https://github.com/cultpodcasts/RedditPodcastPoster/issues/1317). Docs and queries only: this PR
changes no Worker, config, binding or deploy, and nothing here has been run against production.

**Status of the numbers.** Jon answered Q-B as option 3, both: availability is judged over a **rolling 7 days**, and the shadow sample rate goes from 0.1 to 0.3 (Api #408, before the re-soak clock starts). **DECIDED by Jon 17 Dec 2026 (Q11/Q12, option 1), two items only:** the post-flip availability limit is **0.1% unavailable over a rolling 7 days** (investigate beyond it), and the **hard rollback trigger** is a **sustained outage: more than 5% of searches unavailable for 15 minutes in a row, roll back immediately** (do not wait for the daily check). The dashboard and `src/searchShadowSoak.ts` still compute SLO 2 per day; the rolling-7-day cell and an alert for the 15-minute trigger are follow-ups: the rolling cell is not built, and the alert is the monitor in [Outage alert](#outage-alert-api-503), created 28 Dec 2026. He has **not** answered Q-D (rollback speed and mechanism beyond that trigger). Every other threshold, window,
checkpoint action and rollback trigger below remains a **PROPOSED** value with the **decision pending**. Jon's
only agreed point that this doc relies on: a re-soak of at least 3 days on the new search Worker precedes the flip.

**UNVERIFIED** marks anything this PR could not check from the repo (no production access was used).

## What goes blind after the flip

When `searchPrimaryEngine` is `d1`, the api Worker no longer samples D1 beside Azure (the shadow sampler is
skipped, RPP runbook draft Q10). So:

| Stops receiving data | Why |
|----------------------|-----|
| `search shadow` lines (api Worker) and the four saved queries `soak 1`..`soak 4` in [`search-shadow-soak.md`](./search-shadow-soak.md) | They need an Azure answer next to the D1 answer |
| Analytics Engine dataset `search_shadow` and the `/docs/search-shadow-soak` page | Same writer. The page keeps showing the last pre-flip days; how it renders once the 7 most recent days have no samples is UNVERIFIED. Do not read it as a post-flip health signal |
| SLO 1 (D1 p95 vs Azure p95), SLO 3 (counts vs Azure), SLO 4 (browse overlap with Azure) | They compare two engines |

What replaces it (all already in the repo, nothing new is built or deployed):

1. **Search Worker lines** (`$metadata.service = "search"`): `search: request arrival`, `search: d1 read`,
   `search: D1 failure`, `search: bad request`, `search: slow request`, `search: caller aborted`. After the flip
   `docs/search` carries real user traffic, so the unsampled arrival line becomes a request counter.
2. **The api Worker's own per-request `/search` line** (`searchLog`, `src/searchLog.ts`), which already carries
   `route`, `engine`, `durationMs`, `attempts`, `retryCount`, `requestId` and `errors.searchStatus` /
   `errors.errorClass` for failures. On `main` it is only written with `engine = azure`; the D1-primary path is
   Api PR #318 (draft, not on `main`), so what it logs with `engine = d1` is **UNVERIFIED**.
3. **A pre-flip baseline**, recorded from the dashboard and Observability before the flip (see Before the flip).
   Without it, "p95 above the Azure baseline" cannot be judged.
4. **One-off manual comparison** against Azure (Azure dual-write stays on until G5) at the +1 h checkpoint,
   instead of a continuous shadow (RPP runbook draft Q10, itself a proposal).
5. **The weekly reconcile drift line** (Application Insights, Kusto below) for SLO 5.

Blind spots that remain: browse overlap and typed-search ranking can only be spot-checked (V3, V7, V8 in the RPP
runbook draft); there is no continuous quality signal, only availability, latency and drift.

## Field and line inventory (verified against `main`)

Checked in code on `main` at the time of writing.

| Worker | Line (`message`) | Level | Verified fields | Source |
|--------|------------------|-------|-----------------|--------|
| `search` | `search: request arrival` | info | `requestId`, `route`, `environment`, `engine`, `method`, `colo`, `handlerStartedAt` | `workers/search/src/request-trace.ts` `logArrival`; unsampled, one per `docs/search` request |
| `search` | `search: d1 read` | log | `route`, `environment`, `engine`, `sessionConstraint`, servedBy fields (`servedByRegion`, ...), `requestId`, `status`, `durationMs`, `attempts`, `retryCount`, `colo`, `phase`, `batchMs`, `subjectsMs` | `d1-session.ts` `logServedBy` (optional fields only when set) |
| `search` | `search: D1 failure` | error | `message`, `name`, `requestId`, `route`, `engine`, `status` (503), `upstreamStatus`, `errorClass` (`d1_overloaded` / `d1_error`), `errorMessage`, `attempts`, `retryCount`, `durationMs`, `colo`, `phase`, `batchMs`, `subjectsMs` | `errors.ts` `d1Unavailable` |
| `search` | `search: bad request` | warn | `requestId`, `route`, `status` (400), `errorClass`, `errorMessage`, `durationMs` | `errors.ts` `badRequest` |
| `search` | `search: slow request` | warn | `requestId`, `route`, `outcome` (`ok` / `d1-failure` / `bad-request`), `status`, `colo`, `phase`, `durationMs`, `roundTripMs`, `outsideRoundTripsMs`, `attempts`, `roundTrips[]` (`name`, `attempt`, `ms`, `ok`; a read still running has `pending` and no `ok`), `slowThresholdMs` (1000) | `request-trace.ts` `logSlowIfNeeded`, `SLOW_REQUEST_MS = 1000` |
| `search` | `search: caller aborted` | warn | `requestId`, `route`, `colo`, `phase`, `elapsedMs`, `roundTrips[]`, `handlerStartedAt`; best effort | `request-trace.ts` `watchCallerAbort` |
| `api` | `search ...` (text varies: `search <mode> <query> <results>`) | info / warn / error | `route` (`/search`), `engine` (`azure` / `d1`), `requestId` (the `cf-ray`), `durationMs`, `attempts`, `retryCount`, `upstreamStatus`, `errors.searchStatus`, `errors.errorClass`, `errors.errorMessage`, `query.mode` | `src/searchLogCollector.ts`, `src/searchLog.ts`, `src/searchEngine.ts` |

Notes:

- The api line's `message` text varies, so filter api lines by `route`, not by `message`.
- `requestId` on the search Worker is the api Worker's `cf-ray`, sent as `x-request-id`. Today that header is
  sent by the shadow sampler (`src/searchShadow.ts`). Whether the D1-primary call (PR #318) sends it is
  **UNVERIFIED**; if it does not, the api and search lines cannot be joined by `requestId` after the flip.
- `search: d1 read` is written only for successful `docs/search` reads. `search: D1 failure` and
  `search: bad request` are also written by other routes (`route` says which).
- **Field indexing is UNVERIFIED for every search Worker line.** [`search-shadow-soak.md`](./search-shadow-soak.md)
  "Known limits" says Workers Observability indexes only the name (`$metadata.message`) of a
  `console.log(name, object)` line, not the object's fields. If that holds for these lines, queries that
  filter or group on `colo`, `phase`, `attempts`, `durationMs` and so on return nothing; use the
  `$metadata.message` count queries (S1) and read the event bodies in the Query Builder events view instead.
  Check this on the first re-soak day, not at the flip.

## Saved queries

Save in **Workers & Pages → Observability → Query Builder**, with the names below, using the same JSON shape as
the soak queries (`view`, `parameters`). The shape (`filters` with `key` / `operation` / `type` / `value`,
`calculations` with `operator` / `key` / `keyType` / `alias`, `groupBys`) is copied from the four existing soak
queries; the **calculation operators `p50` / `p99` and the `in`-free filters here are UNVERIFIED** until
saved once. Timeframe is set in the Query Builder per checkpoint.

No saved-query definition files exist in this repo (the soak doc keeps its queries in the doc), so these stay
in the doc too.

The two filters used on every search Worker query:

```json
{ "key": "$metadata.service", "operation": "eq", "type": "string", "value": "search" }
```

### S1. `flip s1 line counts` (search Worker)

Counts every line by name: arrivals against completions, plus the warn/error lines.

```json
{
  "view": "calculations",
  "parameters": {
    "filters": [
      { "key": "$metadata.service", "operation": "eq", "type": "string", "value": "search" }
    ],
    "calculations": [{ "operator": "count", "alias": "lines" }],
    "groupBys": [{ "type": "string", "value": "$metadata.message" }]
  }
}
```

Read: `arrivals = search: request arrival`; `finished = search: d1 read + search: D1 failure + search: bad request`.

- **Unfinished** = `arrivals − finished`. A positive gap is requests that never completed on this side
  (Api #392). Proposed to watch, not a verdict: a few at a window boundary are in flight.
- **Error share** = `search: D1 failure / arrivals`.
- **Slow share** = `search: slow request / arrivals`.
- **Aborts** = `search: caller aborted` (best effort, so a floor, never a ceiling).
- **Test searches** (Api #506) are counted here too: about 12 arrivals and 12 `search: d1 read` an hour (288 a day), and up to twice that while they fail. See [Leaving out the test searches](#leaving-out-the-test-searches).

### S2. `flip s2 d1 failures by class` (search Worker)

```json
{
  "view": "calculations",
  "parameters": {
    "filters": [
      { "key": "$metadata.service", "operation": "eq", "type": "string", "value": "search" },
      { "key": "$metadata.message", "operation": "eq", "type": "string", "value": "search: D1 failure" }
    ],
    "calculations": [{ "operator": "count", "alias": "failures" }],
    "groupBys": [{ "type": "string", "value": "errorClass" }]
  }
}
```

`d1_overloaded` is a fast overload the search Worker already retried up to 3 times; `d1_error` is anything else.
Needs field indexing (UNVERIFIED, above).

### S3. `flip s3 slow requests` (search Worker, events)

```json
{
  "view": "events",
  "parameters": {
    "filters": [
      { "key": "$metadata.service", "operation": "eq", "type": "string", "value": "search" },
      { "key": "$metadata.message", "operation": "eq", "type": "string", "value": "search: slow request" }
    ],
    "limit": 50
  }
}
```

Read per event: `colo`, `phase`, `durationMs`, `roundTripMs` versus `outsideRoundTripsMs` (time lost between the Worker
and D1, not in SQL), `outcome`, `attempts`. The `events` view name and `limit` parameter are **UNVERIFIED**; the
soak doc only says "list events".

### S4. `flip s4 d1 read latency` (search Worker)

```json
{
  "view": "calculations",
  "parameters": {
    "filters": [
      { "key": "$metadata.service", "operation": "eq", "type": "string", "value": "search" },
      { "key": "$metadata.message", "operation": "eq", "type": "string", "value": "search: d1 read" }
    ],
    "calculations": [
      { "key": "durationMs", "keyType": "number", "operator": "p50", "alias": "p50" },
      { "key": "durationMs", "keyType": "number", "operator": "p95", "alias": "p95" },
      { "key": "durationMs", "keyType": "number", "operator": "p99", "alias": "p99" },
      { "key": "batchMs", "keyType": "number", "operator": "p95", "alias": "batch_p95" },
      { "operator": "count", "alias": "reads" }
    ]
  }
}
```

Handler time on the search Worker, successful reads only, so it excludes the service-binding hop and failed
requests. It includes the test searches (Api #506), whose trivial reads pull the percentiles down: [leave them out](#leaving-out-the-test-searches). The user-facing latency is S6. Add a group-by on `colo` to see per-colo stalls (Api #392 found them in
1 to 3 minute bursts).

#### Leaving out the test searches

The [test search](#test-search-for-quiet-hours-api-506) sends a `requestId` starting `probe-`. Add this filter to S1 to S4:

```json
{ "key": "requestId", "operation": "not_includes", "type": "string", "value": "probe-" }
```

It needs `requestId` to be indexed (UNVERIFIED, above). Check the first time that the filtered S1 arrivals are lower than the unfiltered ones by about 12 an hour and not empty. If not, run unfiltered and subtract 12 an hour from arrivals and from `search: d1 read`; S4 percentiles then include the test reads.

### S5. `flip s5 caller aborts` (search Worker, events)

Same as S3 with `value: "search: caller aborted"`. Each event's `phase` says where the handler was when the caller
gave up. Under D1-primary the caller is the api Worker's own timeout (3000 ms per attempt in PR #318, UNVERIFIED
until merged), so this should be rare; a rise is a stall signal.

### S6. `flip s6 api search by engine` (api Worker)

```json
{
  "view": "calculations",
  "parameters": {
    "filters": [
      { "key": "$metadata.service", "operation": "eq", "type": "string", "value": "api" },
      { "key": "route", "operation": "eq", "type": "string", "value": "/search" }
    ],
    "calculations": [
      { "operator": "count", "alias": "searches" },
      { "key": "durationMs", "keyType": "number", "operator": "p50", "alias": "p50" },
      { "key": "durationMs", "keyType": "number", "operator": "p95", "alias": "p95" },
      { "key": "durationMs", "keyType": "number", "operator": "p99", "alias": "p99" }
    ],
    "groupBys": [{ "type": "string", "value": "engine" }]
  }
}
```

This is the user-facing latency and volume per engine. The `engine` group confirms the flip took (`d1` rows
appear, `azure` rows stop) and, for the first minutes, separates before from after.

### S7. `flip s7 api search errors` (api Worker)

```json
{
  "view": "calculations",
  "parameters": {
    "filters": [
      { "key": "$metadata.service", "operation": "eq", "type": "string", "value": "api" },
      { "key": "route", "operation": "eq", "type": "string", "value": "/search" },
      { "key": "errors.searchStatus", "operation": "exists", "type": "number" }
    ],
    "calculations": [{ "operator": "count", "alias": "errors" }],
    "groupBys": [
      { "type": "number", "value": "errors.searchStatus" },
      { "type": "string", "value": "errors.errorClass" },
      { "type": "string", "value": "engine" }
    ]
  }
}
```

The error rate is `S7 errors with engine = d1 and errors.searchStatus >= 500 / S6 searches with engine = d1`.
Not every `errors` object has a `searchStatus` (a leech does not), so this counts only
status-bearing failures; a 400 or 429 is the caller's, so for availability use only 5xx. A successful search with
an unrecognised or missing filter has no `errors` object: it is a `warn` line whose message ends in
`unrecognised_filter` or `missing_search` (the mode and the query, show or subject come before it). What PR #318 logs on a D1
give-up (`errorClass`, `attempts`, a 502 versus 504) is **UNVERIFIED** until it is on `main`.

### S8. `flip s8 api retries` (api Worker)

Same filters as S6, calculation `count`, group-by `attempts` (number). Under D1-primary a share above 1
is the share of searches that needed the second attempt (PR #318: one retry on timeout, a thrown call or a 5xx;
UNVERIFIED until merged).

### S9. Drift (Application Insights, from RPP via the soak doc, unchanged)

```kusto
traces
| where timestamp > ago(7d)
| where message startswith "D1 search reconcile:"
| project timestamp, Outcome = tostring(customDimensions.Outcome), Drift = todouble(customDimensions.Drift),
          Missing = toint(customDimensions.Missing), Stale = toint(customDimensions.Stale),
          Orphans = toint(customDimensions.Orphans)
| order by timestamp desc
```

The weekly timer runs Sundays 04:30 UTC. As the soak doc says, it may not finish inside its 4.5-minute budget, and
a 21-day query for these traces returned no rows during cutover preparation (UNVERIFIED whether the timer logs).
Until a timer run is seen to complete, the measurement is Jon's `D1SearchReconcile --full` dry run
(production credentials, Jon-only).

### Reading one failed request

Take a `requestId` (the api line's `requestId`, a `cf-ray`) and search the search Worker for it: an arrival line
and no `search: d1 read` / `search: D1 failure` / `search: bad request` is a request that never finished (the
procedure in `workers/search/README.md`, "Request tracing for Worker-to-D1 stalls"). Searching by value in the Query
Builder works only if the field is indexed or free-text search covers it (UNVERIFIED).

## Before the flip (record these, they are the baselines)

1. Run S1 to S8 once during the re-soak on the new Worker (Jon: at least 3 days) so the first read after the flip
   is not the first time the queries are used, and so the field-indexing question above is answered while it is cheap.
   During the re-soak, search Worker volume is shadow traffic only (about 30% of searches once Api #408 is deployed; 10% before), so
   S1 counts are a sample; after the flip they are every search.
2. Record the Azure p95 and p99 for production `/search` from S6 (`engine = azure`) over the last 7 days, and from the
   soak dashboard's Azure p95. This is the latency baseline.
3. Record the production `api` version id and its vars (RPP runbook draft F5, Q9) and note the time of the flip
   (UTC). Every checkpoint below is measured from that time.
4. Record the zero-state: search Worker arrivals per hour and slow-line count per hour at current shadow volume,
   [leaving out the test searches](#leaving-out-the-test-searches).

## Checkpoints

All thresholds are **PROPOSED, decision pending (Q-B, Q-D)**, except the two **DECIDED by Jon 17 Dec 2026** items (0.1% unavailable over a rolling 7 days; more than 5% unavailable for 15 minutes in a row is the hard rollback trigger). The rule below that applies to every one:

> **PROPOSED minimum-sample rule.** A window with fewer than 200 searches, or in which the failure count is
> under 3, has no availability verdict from the rate alone: look at the events instead. At about 1,000 browse
> lookups a day plus about 70 typed searches (soak doc, Api #348), an hour holds a few dozen searches, so a single
> failure is already several percent of an hour. This is the same small-sample problem as Q-B, and why the rolling
> hour cannot be a hard trigger on its own.

| Checkpoint | Run | Look for | PROPOSED pass | PROPOSED rollback consideration |
|------------|-----|----------|---------------|---------------------------------|
| **+15 min** | S6, S7, S1, S3; RPP V1 to V3 smoke (browse, short-link `id eq`, typed search, facets; `@search.engine: d1`; exact title and exact alternative title first) | `engine = d1` rows present, `azure` rows gone; any 5xx; any `search: D1 failure`; arrivals versus finished | V1 to V3 pass; no 5xx; unfinished ≈ 0 | Any of V1 to V3 fails; a sustained burst of 5xx (more than one in a row from different requests, see the sample rule) |
| **+1 h** | S6, S7, S1, S2, S3, S4; one-off manual comparison of a browse set and a typed set against Azure (V7, V8) | p95 and p99 versus baseline; D1 failure classes; slow lines with `outsideRoundTripsMs` high | 5xx rate ≤ 0.1% (sample rule applies); p95 ≤ Azure baseline p95; slow share ≤ 1% | See Rollback trigger |
| **+24 h** | All of S1 to S8 over 24 h; a curator edit reaches D1 (V9) | Same, over a window large enough for the rate (about 1,000 or more searches) | 5xx rate ≤ 0.1%; p95 ≤ baseline; unfinished ≤ 0.1% of arrivals; zero or few `caller aborted` | 24 h 5xx rate over 0.1%, or p95 above baseline |
| **Daily, days 2 to 7** | S6, S7, S1, S2, S3 over the previous 24 h; record one comment a day on #1317 (the same one-comment-a-day convention as the soak, RPP #1323) | Trend; new error classes; colo concentration in S3 / S4 | Same as +24 h | Same as +24 h |
| **Weekly (first Sunday after the flip)** | S9 or Jon's `D1SearchReconcile --full` dry run | Drift | ≤ 0.5% (SLO 5, already agreed in the soak) | Drift above 0.5% that a reconcile cannot clear |

Why these figures (all PROPOSED):

- 0.1% availability and "p95 ≤ the pre-flip Azure p95" reuse soak SLO 2 and SLO 1 so there is no new number to
  defend. The soak doc's own caveat applies: a 7-day window decided the soak by the totals (4 of 19,716 per RPP
  #1863), whereas a single day failed on one sample. Q-B (window and sample rate) is still Jon's.
- The slow-share 1% is a monitoring threshold, not an SLO: the soak had 0.62% of first attempts over 1 s
  (`DEFAULT_SEARCH_SHADOW_TIMEOUT_MS` comment in `src/searchShadow.ts`, 29 Nov to 6 Dec). It is a measurement
  from shadow traffic, not from D1-primary.
- The p99 is watched, not gated: the api Worker's per-attempt budget under PR #318 (3000 ms, UNVERIFIED) is the
  worst a user waits before the retry.

## Rollback trigger (hard trigger DECIDED; the rest PROPOSED, decision pending, Q-D)

**Hard rollback trigger, DECIDED by Jon 17 Dec 2026 (Q11/Q12 option 1):** more than 5% of searches unavailable for 15 minutes in a row means roll back immediately, without waiting for the daily check. The alert that detects it is the monitor **D1 search: visitor searches failing** ([Outage alert](#outage-alert-api-503)). It does not cover quiet hours; confirm with S6 and S7.

Nothing else here triggers automatically and Jon decides. Proposed rollback consideration, measured from the flip
(this is the RPP runbook draft's trigger list restated against the queries above, not a new list):

1. V1, V2 or V3 fails on production: broken envelope, wrong `@search.engine`, or exact title / alternative title not first.
2. The 5xx rate on `engine = d1` over 0.1% over a rolling 7 days (DECIDED limit; investigate beyond it, S7 over S6), or a sustained burst of
   502 / 504, subject to the minimum-sample rule above.
3. p95 above the recorded Azure baseline for the agreed window (S6), if Jon chooses to enforce SLO 1 after the flip.
4. Drift above 0.5% that a reconcile cannot clear (S9), or a curator edit not reaching D1 (V9).
5. A user-visible regression Jon judges material (for example empty results where Azure had hits).

**Rollback steps: not restated here.** They are in the RPP runbook draft,
[`docs/search-platform/sp-4-2-flip-and-rollback-runbook-DRAFT.md`](https://github.com/cultpodcasts/RedditPodcastPoster/blob/docs/sp-4-2-flip-rollback-runbook-draft/docs/search-platform/sp-4-2-flip-and-rollback-runbook-DRAFT.md)
section 5 (R1 to R6), from RPP PR #1860, which was **still an open draft** when this was written: check that
file's current state before relying on it. The mechanism and speed target in that draft (set `searchPrimaryEngine`
back to `azure` and `npm run deploy`; redeploy a recorded known-good `api` version) are its proposals awaiting Q1 and Q-D,
and the CLI for a version rollback is UNVERIFIED there. No Azure fallback exists after the flip. The hard rules
that doc and `AGENTS.md` keep: no deploy without Jon naming it in the conversation, no provision-latch break-glass
(a Worker var change is not Functions infra), and do not touch Azure indexers, the Azure index or `FilmSearchPusher`.

## Outage alert (Api #503)

Notifies Jon when D1 search breaks the hard rollback trigger. It does not roll anything back.

**Data.** The api Worker writes one Analytics Engine data point per `/search` request to the dataset `Analytics`: `blob1` engine, `blob2` request hostname, `double1` 1 when the answer is HTTP 500 or above (else 0), `double2` HTTP status. "Unavailable" matches S7 over S6 (`engine = d1`, `searchStatus >= 500`). A request the platform kills before the Worker code finishes writes nothing. Preview Workers write to the same dataset under other hostnames, so the monitor filters on the production host.

**Monitor** **D1 search: visitor searches failing** (Cloudflare dashboard, **Alerts** > **Monitors**, Beta). Created and enabled 28 Dec 2026, emailing Jon; it cannot fire until D1 is primary. Custom SQL, Manual time range, threshold **value > 0.05**, execution interval 1 minute, destination Jon's email:

```sql
SELECT SUM(double1) / COUNT(*) AS value
FROM events.analyticsEngine.Analytics
WHERE accountTag = '<ACCOUNT_TAG>'
  AND timestamp >= NOW() - INTERVAL '15' MINUTE
  AND blob1 = 'd1'
  AND blob2 = 'api.cultpodcasts.com'
GROUP BY blob1
HAVING COUNT(*) >= 10
  AND sumIf(double1, timestamp >= NOW() - INTERVAL '5' MINUTE) > 0
  AND sumIf(double1, timestamp < NOW() - INTERVAL '5' MINUTE AND timestamp >= NOW() - INTERVAL '10' MINUTE) > 0
  AND sumIf(double1, timestamp < NOW() - INTERVAL '10' MINUTE) > 0
```

- **Fires when** more than 5% of the last 15 minutes' D1 searches failed, at least 10 searches ran, and there was a failure in each of the three 5-minute slices. The slices need only one failure each, so this is shorter than the 15 minutes of the rollback trigger: an outage of little more than 5 minutes can fire, about 10 minutes after it starts, even if it has already ended. One under 5 minutes cannot.
- **Before rolling back,** check with S6 and S7 that searches are still failing.
- **Minimum sample (accepted by Jon 26 Dec 2026, with the three-slice rule):** 10 searches in the 15 minutes (production averages about 11), and the three-slice rule means at least 3 failures. The 200-search rule above is for judging a rate and would not be met in 15 minutes.
- **Gap:** in quiet hours (fewer than 10 searches in 15 minutes, or a slice with no searches) this monitor does not report an outage; the [test search](#test-search-for-quiet-hours-api-506) covers that.
- **Checked 28 Dec 2026** (Api #503): the query runs without error, and email delivery was proven with a temporary monitor, since deleted.

**Test notification** (works before the flip, breaks nothing): create a second monitor with the query below, threshold **value > 0**, same destination. It fires on ordinary Azure-served traffic. Check the email arrives, then delete it.

```sql
SELECT COUNT(*) AS value
FROM events.analyticsEngine.Analytics
WHERE accountTag = '<ACCOUNT_TAG>'
  AND timestamp >= NOW() - INTERVAL '15' MINUTE
  AND blob1 = 'azure'
  AND blob2 = 'api.cultpodcasts.com'
```

### Test search for quiet hours (Api #506)

The api Worker's `*/5 * * * *` cron (production only) asks the D1 search Worker for the newest document (`search: "*"`, `top: 1`), with the served path's 3 s timeout and one retry. Healthy is HTTP 200 with at least one result. It records one data point in the same dataset: `blob1` `probe`, `blob2` the primary engine, `double1` 1 when unhealthy, `double2` HTTP status (0 when there was no answer).

It is not a `/search` request, so it is in neither S6 / S7 nor the visitor monitor above. It **is** a `docs/search` request on the search Worker, so S1 to S4 count it unless [left out](#leaving-out-the-test-searches). It does not exercise the public route, the api's `/search` handler or full-text matching.

**Second monitor:** same settings as above (Manual time range, execution interval 1 minute, Jon's email), threshold **value > 1**. It fires when at least two test searches in 15 minutes failed while D1 is primary, so about 5 to 10 minutes into an outage. Check searches are still failing before rolling back.

```sql
SELECT SUM(double1) AS value
FROM events.analyticsEngine.Analytics
WHERE accountTag = '<ACCOUNT_TAG>'
  AND timestamp >= NOW() - INTERVAL '15' MINUTE
  AND blob1 = 'probe'
  AND blob2 = 'd1'
```

**Test notification** (after the merge, before or after the flip, breaks nothing): create a temporary monitor with the query below, threshold **value > 0**, same destination. It fires on any test search. Check the email arrives, then delete it.

```sql
SELECT COUNT(*) AS value
FROM events.analyticsEngine.Analytics
WHERE accountTag = '<ACCOUNT_TAG>'
  AND timestamp >= NOW() - INTERVAL '15' MINUTE
  AND blob1 = 'probe'
```

It cannot report that the cron itself has stopped. Cost: 288 test searches a day, each reading only a handful of rows, and 288 data points.

## Related

- [`search-shadow-soak.md`](./search-shadow-soak.md): SLOs, the shadow settings, the dashboard that goes blind.
- `workers/search/README.md`: "Request tracing for Worker-to-D1 stalls (Api #392)", per-line field table.
- [`search-timeout-retry-fallback.md`](./search-timeout-retry-fallback.md): timeout, retry and Azure fallback in both primary modes (RPP #2000).
- [`search-d1-load-test.md`](./search-d1-load-test.md): load profile and `searchPrimaryEngine` background.
- RPP `docs/search-platform/README.md` and `agent-handoff.md`: epic entry points (neither mentions post-flip monitoring).
