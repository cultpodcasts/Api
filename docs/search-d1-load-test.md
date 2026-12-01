# SP-3.3 — D1 browse + free-text load test

[Api#229](https://github.com/cultpodcasts/Api/issues/229). Gate G3: replay production filter
families and free text at realistic concurrency against replicated D1 (Sessions API). Must not
reproduce the overload storm seen at concurrency ~5 without client retries (context: Api#319
subject-query 502/504s).

## What it exercises

```text
load-test client
  → POST /search (api Worker public surface)
  → SEARCH service binding
  → search Worker docs/search
  → readSession(env) / withSession("first-unconstrained")  ← Sessions API / replicas
```

Cases (`workers/search/harness/load-cases.mjs`):

| Kind | Shape |
|------|--------|
| Browse subject facets | empty `search` + `subjects/any(s: s eq '…')` + multi-facet `top: 0` (chip load; Synanon included) |
| Browse subject results | same filter + English lang clause + `top: 20` |
| Browse series | `seriesName eq '…'` + subjects facet |
| Free text | typed queries from the ranking harness subset |

## Run

```sh
# api-preview (default; D1 primary when preview searchPrimaryEngine=d1)
npm run search:load-test

# local api Worker (needs SEARCH binding + secrets as usual)
SEARCH_LOAD_URL=https://127.0.0.1:8787/search npm run search:load-test

# local search Worker directly (Miniflare D1; Sessions API meta may be null)
SEARCH_LOAD_URL=http://127.0.0.1:8789/indexes/local/docs/search npm run search:load-test
```

| Env | Default | Meaning |
|-----|---------|---------|
| `SEARCH_LOAD_URL` | `https://api-preview.cultpodcasts.com/search` | POST target |
| `SEARCH_LOAD_CONCURRENCY` | `1,5,8` | Concurrent clients (always include 5) |
| `SEARCH_LOAD_ROUNDS` | `2` | Full passes over the case list per level |
| `SEARCH_LOAD_STORM_PCT` | `5` | Fail when 502+503+504 rate exceeds this % |
| `SEARCH_LOAD_OUT` | `workers/search/harness/out/load-test-report.md` | Markdown report (gitignored) |

No secrets. Exit `0` when every concurrency level stays under the storm threshold; `1` on storm.

## Acceptance

- Script records per-request status, latency, `@search.engine`, and 502/503/504 rates.
- A live run against api-preview at concurrency **5** (and higher if safe) shows **no** 503 storm.
- If a storm appears, harden retries/backoff on the **search path only** (not SP-4.2).

## Search-path hardening (when storms appear)

D1 primary path (`src/searchEngine.ts` / `src/search.ts`):

- Up to **3** attempts (`SEARCH_PRIMARY_MAX_ATTEMPTS`)
- Per-attempt timeout `SEARCH_PRIMARY_TIMEOUT_MS` (4500 ms)
- Backoff `SEARCH_PRIMARY_RETRY_BACKOFF_MS` (2500 ms) before the first retry; scales by retry
  number (2× on the second retry), honouring numeric upstream `Retry-After` up to
  `SEARCH_PRIMARY_RETRY_BACKOFF_MAX_MS` (10 s)

Search Worker (`workers/search`):

- Overload 503 sets `Retry-After: 3` (`D1_OVERLOAD_RETRY_AFTER_SECONDS`)
- Page document subjects are batched with page/count/facets (no follow-up `json_each` round-trip)
  so subject-results browse is one D1 batch under concurrency

Immediate retries during the D1 ~10 s overload window previously amplified 503→502 storms (Api#319).

## Live run snapshots (api-preview)

`npm run search:load-test` against `https://api-preview.cultpodcasts.com/search`
(engine `@search.engine: d1` on every response; no secrets).

### Pre-backoff (baseline)

| concurrency | n | 200 | 502 | 5xx rate | p95 ms |
|---|---:|---:|---:|---:|---:|
| 1 | 54 | 11 | 43 | 79.6% | 497 |
| 5 | 54 | 1 | 53 | 98.2% | 335 |
| 8 | 54 | 8 | 46 | 85.2% | 3023 |

### After first backoff tip (`f4e5a51`, 1 retry / 1500 ms)

| concurrency | n | 200 | 502 | 5xx rate | notes |
|---|---:|---:|---:|---:|---|
| 1 | 54 | 53 | 1 | **1.85%** | pass |
| 5 | 54 | 50 | 4 | **7.41%** | STORM — mostly browse-subject-results |
| 8 | 54 | 47 | 7 | **12.96%** | STORM |

Failure latencies clustered ~1.5–2.5 s (one backoff then give-up while D1 still overloaded).
Further hardening (3 attempts, 2500 ms scaled backoff, batched page-subjects, `Retry-After: 3`)
lands in the same PR.

### After `7f6a8c4` (3 attempts / scaled 2500 ms + batched page-subjects)

| concurrency | n | 200 | 502 | 5xx rate | p95 ms |
|---|---:|---:|---:|---:|---:|
| 1 | 54 | 54 | 0 | **0.00%** | 2665 |
| 5 | 54 | 54 | 0 | **0.00%** | 4518 |
| 8 | 54 | 54 | 0 | **0.00%** | 5165 |

**No storm** at concurrency 1, 5, or 8 (gate pass).
