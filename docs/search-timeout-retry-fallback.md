# D1 search: timeout, retry and Azure fallback (checked 24 Dec 2026)

Answer to cultpodcasts/RedditPodcastPoster#2000 (flip-checklist item). Read from `main` at 0a5123c, the
`search-stack.yml` Actions runs and the comments on RPP#2000 and RPP#1863. Nothing here was measured again for this
page, and no deploy, flip or setting change came with it.

**In short:** there is no Azure fallback in D1-primary mode (decided), the search Worker hedges a slow D1 read, and
`searchPrimaryEngine` is still `azure` in every environment. **The re-soak clock starts after the hedge deploy**
(production `search`, 23 Dec 2026 17:04Z).

## Today (`searchPrimaryEngine` = azure, D1 as shadow)

`POST /search` on the api Worker (`src/search.ts`) is served by Azure AI Search only. D1 never serves a user.

| Step | Where | Value |
|------|-------|-------|
| Azure call | `src/search.ts` `search()` | one `fetch`, no timeout, no retry; a throw is a 502, a non-200 is forwarded |
| Shadow sample | `maybeScheduleSearchShadow` -> `scheduleSearchShadow` (`ctx.waitUntil`, after the Azure answer is built) | `searchShadowSampleRate` 0.3 in production (`wrangler.jsonc`) |
| D1 attempt 1 | `fetchShadowD1Once`, `src/searchShadow.ts` | abort at `DEFAULT_SEARCH_SHADOW_TIMEOUT_MS` = 1500 ms |
| D1 attempt 2 | `runSearchShadow`, `src/searchShadow.ts` | only if attempt 1 timed out or was transient (503 / 429 / overload); abort at `DEFAULT_SEARCH_SHADOW_RETRY_TIMEOUT_MS` = 5000 ms; `SEARCH_SHADOW_MAX_ATTEMPTS` = 2 |
| Search Worker hedge | `workers/search/src/d1-hedge.ts` | a second, identical read after 1000 ms; see [hedged D1 read](./search-hedged-d1-read.md) |
| Search Worker retry | `workers/search/src/d1-read-retry.ts` | fast `d1_overloaded` answers only, up to 3 attempts inside a 1000 ms budget; never a timeout |
| User impact of a D1 timeout | none | the shadow runs after the response; a timeout is only an `unavailable` shadow sample (`search_shadow`, SLO 2) |

So in azure mode a D1 timeout needs no fallback: Azure already served the user. The 1500 / 5000 ms and the single
retry belong to the sampler, not to a user path.

## D1 primary (`searchPrimaryEngine` = d1): SP-4.1

The switch is on `main` (Api #318, merged 23 Dec 2026) with every environment set to `azure`, so no user is served by
D1 until a var changes (`src/search.ts` `tryServeD1Primary`, `src/searchEngine.ts`):

- Each attempt aborts at `SEARCH_PRIMARY_TIMEOUT_MS` = 3000 ms; `SEARCH_PRIMARY_MAX_ATTEMPTS` = 2.
- A timeout, a thrown fetch or an HTTP 5xx is retried once; a 400 or other 4xx is not.
- Inside each attempt the search Worker hedges a slow D1 read.
- After the last attempt: 504 on timeout, 502 otherwise (`UpstreamSearchError`, stamped `@search.engine` d1); a D1 4xx
  is forwarded (429 with `Retry-After`).
- **There is no Azure fallback.** The shadow sampler is skipped, so nothing runs Azure at all. Rollback is redeploying
  the previous `api` version and then merging a revert PR (RPP#1863 Q-D; runbook draft
  cultpodcasts/RedditPodcastPoster#1860), not a per-request
  fallback.

Decided by Jon on 17 Dec 2026 (RPP#1863, Q-C option 1): a hedged D1 read only, no Azure fallback. So a D1 timeout in
d1-primary mode is a 504 to the user after up to about 6 s (2 x 3000 ms).

## Production `search` deploys (`search-stack.yml`, behind the `cloudflare-production` approval)

| Deploy (UTC) | Commit | Worker version | What it brought |
|--------------|--------|----------------|-----------------|
| 23 Dec 2026 17:04 ([run](https://github.com/cultpodcasts/Api/actions/runs/51389083478), manual dispatch) | c6dd772 | `e7d19596` | the hedged read (#440) and the request tracing (#392) |
| 23 Dec 2026 22:27 ([run](https://github.com/cultpodcasts/Api/actions/runs/51450042611), push) | 34801c0 | `8a018449` | the `search_docs` / counts read routes (#442) |

The push run for #440's merge (16:56Z) failed at the production job; the manual dispatch above is the deploy that
carried the hedge.

Traceability was verified after the first of these (reported on RPP#2000, 23 Dec): 56 `search: request arrival` and 56
`search: d1 read` lines since 17:04:23Z, no D1 failures. `search: request arrival`, `search: slow request`
(>= 1000 ms) and `search: caller aborted` carry the `requestId` (`workers/search/src/request-trace.ts`); the api
Worker sends it as `x-request-id`.

## Flip checklist

1. No Azure fallback (Q-C); the hedged read is deployed.
2. **The re-soak clock starts after the hedge deploy**, 23 Dec 2026 17:04Z. The rule (RPP#1863, Q8) is at least 3 green
   days on the new Worker and final config. Whether the later 22:27Z deploy restarts the count is not recorded.
3. The 1500 / 5000 ms timeouts are shadow-only. At the flip the user path uses 3000 ms x 2.
