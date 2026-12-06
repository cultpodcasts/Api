# SP-3.3 — D1 browse + free-text load test

[Api#229](https://github.com/cultpodcasts/Api/issues/229). Gate G3: replay production filter
families and free text at realistic concurrency at the public `POST /search` surface. The
script reaches replicated D1 (Sessions API) only when the target serves D1 or samples
searches into it. Against current production or api-preview (Azure is primary) almost every
response is Azure, and that run does not tick SP-3.3. A D1-exercising run must not reproduce
the overload storm seen at concurrency ~5 without client retries (context: Api#319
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

## Safety: confirm env var required

The script **refuses to run** against any non-local host unless `SEARCH_LOAD_CONFIRM` equals the
target host. **api-preview and production (`api.cultpodcasts.com`) can both hit the production D1
search database**: production samples a share of searches into it (shadow soak, 10%), and
api-preview reads it whenever its build serves D1. An unguarded run caused the 1 Dec 2026 overload
burst. Localhost targets (`127.0.0.1`, `localhost`) need no confirm. The check lives in
`workers/search/harness/load-guard.mjs` and is pinned by `tests/search-load-test-guard.spec.ts`.

## Run

```sh
# api-preview (sends searches that may reach production D1; confirm the host)
SEARCH_LOAD_CONFIRM=api-preview.cultpodcasts.com npm run search:load-test

# production api (Azure serves; ~10% of searches are also sampled into production D1)
SEARCH_LOAD_CONFIRM=api.cultpodcasts.com SEARCH_LOAD_URL=https://api.cultpodcasts.com/search npm run search:load-test

# local api Worker (needs SEARCH binding + secrets as usual)
SEARCH_LOAD_URL=https://127.0.0.1:8787/search npm run search:load-test

# local search Worker directly (Miniflare D1; Sessions API meta may be null)
SEARCH_LOAD_URL=http://127.0.0.1:8789/indexes/local/docs/search npm run search:load-test
```

| Env | Default | Meaning |
|-----|---------|---------|
| `SEARCH_LOAD_URL` | `https://api-preview.cultpodcasts.com/search` | POST target |
| `SEARCH_LOAD_CONFIRM` | (unset) | Must equal the target host for any non-local target, else exit 2 |
| `SEARCH_LOAD_CONCURRENCY` | `1,5,8` | Concurrent clients (always include 5) |
| `SEARCH_LOAD_ROUNDS` | `2` | Full passes over the case list per level |
| `SEARCH_LOAD_STORM_PCT` | `5` | Fail when 502+503+504 rate exceeds this % |
| `SEARCH_LOAD_OUT` | `workers/search/harness/out/load-test-report.md` | Markdown report (gitignored) |

No secrets. Exit `0` when every concurrency level stays under the storm threshold; `1` on storm;
`2` on bad config or a missing confirm.

**Is D1 actually under load?** The search Worker has no public hostname (service binding only), so
the script reaches D1 only through the api Worker. While Azure is the served engine
(`searchPrimaryEngine = azure`, as in production and, on `main`, api-preview), almost every request
is answered by Azure and the report's `@search.engine` line shows `azure`; the report then says
**D1 not exercised**. Only responses stamped `d1` count as D1 load. Local runs against a local
search Worker exercise the SQL but not replicas.

## Acceptance (gate G3, SP-3.3)

- Script records per-request status, latency, `@search.engine`, and 502/503/504 rates.
- A run that does exercise D1 at concurrency **5** (and higher if safe) shows **no** 503 storm.
- If a storm appears, harden read retries/backoff on the **search Worker** (not SP-4.x).

## Search Worker read reliability (this PR)

`workers/search`:

- Overload 503 (`D1_OVERLOAD_RETRY_AFTER_SECONDS`) sets `Retry-After: 3`. The shadow sampler
  (`src/searchShadow.ts`) does not read it; it keeps its own jittered backoff (Api #346/#347).
- Page document subjects stay on the existing follow-up `json_each` lookup of already-known
  page rowids (the page plan runs once). A same-batch redesign that repeated the page plan was
  dropped: there was no evidence it was cheaper on production-sized D1, and soak already failed
  on D1 overload.
- On top of the overload read retry already on `main` (`d1-read-retry.ts`, Api #347).

Not in this PR: any change to the D1-primary path in the api Worker (retry attempts, primary
timeout, backoff). That belongs to SP-4.1 (Api #230, gate G4) and is on hold.

## Earlier live runs (history, before the G3/G4 split)

These runs used a preview build that **served D1 as primary** with extra api-side retry hardening
(Api #336's earlier head), which is **not** part of this PR. They are kept as evidence of the
storm, not as proof that the search-Worker-only changes pass; re-run against a D1-serving build
before ticking SP-3.3.

| Run | concurrency | n | 200 | 502 | 5xx rate |
|-----|-------------|---:|---:|---:|---:|
| Pre-backoff baseline | 1 / 5 / 8 | 54 each | 11 / 1 / 8 | 43 / 53 / 46 | 79.6% / 98.2% / 85.2% |
| 1 retry, 1500 ms (`f4e5a51`) | 1 / 5 / 8 | 54 each | 53 / 50 / 47 | 1 / 4 / 7 | 1.85% / 7.41% / 12.96% (STORM at 5, 8) |
| 3 attempts, scaled backoff, batched subjects (`7f6a8c4`) | 1 / 5 / 8 | 54 each | 54 / 54 / 54 | 0 | 0% (p95 2665 / 4518 / 5165 ms) |
