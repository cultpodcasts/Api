# D1 search: timeout, retry and Azure fallback (verified in code, 22 Dec 2026)

Answer to cultpodcasts/RedditPodcastPoster#2000 (flip-checklist item). Read from `main` at a7293e8 and, for the
unmerged D1-primary path, from the open PR #318 branch `feat/230-preview-d1-primary` (c1265d7). Nothing here was
measured against production; no deploy, flip or setting change came with it.

## Today (`searchPrimaryEngine` = azure, D1 as shadow)

`POST /search` on the api Worker (`src/search.ts`) is served by Azure AI Search only. D1 never serves a user.

| Step | Where | Value |
|------|-------|-------|
| Azure call | `src/search.ts` `search()` | one `fetch`, no timeout, no retry; a throw is a 502, a non-200 is forwarded |
| Shadow sample | `maybeScheduleSearchShadow` -> `scheduleSearchShadow` (`ctx.waitUntil`, after the Azure answer is built) | `searchShadowSampleRate` 0.3 in production (`wrangler.jsonc`) |
| D1 attempt 1 | `fetchShadowD1Once`, `src/searchShadow.ts` | abort at `DEFAULT_SEARCH_SHADOW_TIMEOUT_MS` = 1500 ms |
| D1 attempt 2 | `runSearchShadow`, `src/searchShadow.ts` | only if attempt 1 timed out or was transient (503 / 429 / overload); abort at `DEFAULT_SEARCH_SHADOW_RETRY_TIMEOUT_MS` = 5000 ms; `SEARCH_SHADOW_MAX_ATTEMPTS` = 2 |
| Search Worker retry | `workers/search/src/d1-read-retry.ts` | fast `d1_overloaded` answers only, up to 3 attempts inside a 1000 ms budget; never a timeout |
| User impact of a D1 timeout | none | the shadow runs after the response; a timeout is only an `unavailable` shadow sample (`search_shadow`, SLO 2) |

So in azure mode a D1 timeout needs no fallback: Azure already served the user. The 1500 / 5000 ms and the single
retry belong to the sampler, not to a user path. The api-to-search call goes over the `SEARCH` service binding with
the user's `cf-ray` forwarded as `x-request-id` (`fetchShadowD1Once`); the search Worker reads `x-request-id` then
`cf-ray` (`requestIdFromRequest`, `workers/search/src/d1-session.ts`).

## D1 primary (`searchPrimaryEngine` = d1): Api PR #318, SP-4.1

The switch is in the code with every env set to `azure`, so no user is served by D1 until a var changes
(`src/search.ts` `tryServeD1Primary`, `src/searchEngine.ts`):

- Each attempt aborts at `SEARCH_PRIMARY_TIMEOUT_MS` = 3000 ms; `SEARCH_PRIMARY_MAX_ATTEMPTS` = 2.
- A timeout, a thrown fetch or an HTTP 5xx is retried once; a 400 or other 4xx is not.
- Inside each attempt the search Worker hedges a slow D1 read ([hedged D1 read](./search-hedged-d1-read.md)).
- After the last attempt: 504 on timeout, 502 otherwise (`UpstreamSearchError`, stamped `@search.engine` d1); a D1 4xx
  is forwarded (429 with `Retry-After`).
- **There is no Azure fallback in d1-primary mode, by design**: the code comment reads "the selected D1 Worker is the
  only served engine (never Azure)", and `docs/search-post-flip-monitoring.md` says "No Azure fallback exists after
  the flip". The shadow sampler is skipped, so nothing runs Azure at all. Rollback is flipping the setting back to
  azure and redeploying (RPP runbook draft), not a per-request fallback.

Jon decided this on 17 Dec 2026 (RPP #1863, Q-C): a hedged D1 read only, no Azure fallback.

A D1 timeout in d1-primary mode therefore returns a 504 to the user after up to about 6 s (2 x 3000 ms plus backoff).
Whether that is acceptable, or the flip should add a per-request Azure fallback (which keeps Azure Search alive and
conflicts with retiring it), is Jon's decision and is raised on RPP#2000. No code was changed for it.

## Flip checklist additions

1. Decided (Q-C): no Azure fallback; the hedged read is in the search Worker and needs a search Worker deploy before the re-soak clock starts.
2. The 1500 / 5000 ms timeouts are shadow-only. At the flip the user path uses PR #318's 3000 ms x 2.
3. Search Worker traceability (#392, `workers/search/src/request-trace.ts`, merged 17 Dec): `search: request arrival`,
   `search: slow request` (>= 1000 ms), `search: caller aborted` carry the `requestId`. Production `search` deploys run in
   `search-stack.yml` behind the `cloudflare-production` approval; the last successful production run on `main` is
   3 Dec, and the runs for 17 Dec (including the run for #393's merge) were cancelled or failed. Confirm the arrival line
   exists in Workers Observability on the production `search` Worker before reading "no line" as "never arrived".
