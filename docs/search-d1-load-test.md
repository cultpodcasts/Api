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

D1 primary retries wait `SEARCH_PRIMARY_RETRY_BACKOFF_MS` (1500 ms) before the second attempt,
honouring a numeric upstream `Retry-After` up to 5 s (`src/searchEngine.ts`). The search Worker
sets `Retry-After: 2` on overload 503s (`workers/search/src/errors.ts`). Immediate retries during
the D1 10 s overload window previously amplified 503→502 storms (Api#319).

## Live run snapshot (api-preview, pre-backoff)

`npm run search:load-test` against `https://api-preview.cultpodcasts.com/search` on 2026-12-01
(engine `@search.engine: d1` on every response; no secrets):

| concurrency | n | 200 | 502 | 5xx rate | p95 ms |
|---|---:|---:|---:|---:|---:|
| 1 | 54 | 11 | 43 | 79.6% | 497 |
| 5 | 54 | 1 | 53 | 98.2% | 335 |
| 8 | 54 | 8 | 46 | 85.2% | 3023 |

**Storms seen** at concurrency 1, 5, and 8 (gate fail). After cool-down (~12 s), spaced probes of
Synanon facets / free-text / subject results all returned 200. Hardening above lands in the same
PR; re-run after api-preview publishes this tip (Workers Builds) — search Worker `Retry-After` needs
a separate search Worker publish when that is approved.
