# Read-only MCP tools (Api#359)

The Api Worker serves a read-only [Model Context Protocol](https://modelcontextprotocol.io) endpoint
at `POST /mcp` (JSON-RPC 2.0, one JSON response per request, protocol `2025-06-18`).

## Who may call it

Only a dedicated Auth0 M2M client (`client_credentials`) holding the scope **`read:mcp`** on the Api.
The Worker code here checks that scope; **creating** the scope, role and client is a separate change, the Terraform
module `auth0-mcp-read` in the companion PR cultpodcasts/Api#373. Until that is
applied, no token carries `read:mcp`, so every call is refused with `403`. Missing or invalid token: `401`. A person's token, or a
client without `read:mcp`: `403`. Admin and curate do not grant access. The endpoint never stores or
mints credentials.

Connector-style sign-in for a person (an MCP-audience token with `use:mcp` AND the admin role, protected-resource metadata, `WWW-Authenticate`, one fixed Auth0 client for Claude and Cursor) is described in
[mcp-connector-signin.md](mcp-connector-signin.md) (Api#416); the paragraph above describes the M2M path.

## Methods

| Method | Purpose |
|--------|---------|
| `initialize` | Server info and the `tools` capability |
| `ping` | Empty result |
| `tools/list` | The twelve read tools below and thirteen [trial-run tools](#trial-runs-of-write-tools-api412), the three [discovery tools](#discovery-curation-tools-api538) and the three [proposal tools](mcp-connector-signin.md#proposal-tools-api569) |
| `tools/call` | Runs a tool |
| notifications (no `id`) | `202`, no body |

Batches are rejected with `-32600`. Unknown methods are `-32601`, unknown tools `-32602`.

## Tools

| Tool | Arguments | Backed by |
|------|-----------|-----------|
| `lookup_episode_by_service_id` | `service` (`spotify`, `apple`, `youtube`), `id` | `GET /search/lookup/episode/{service}/{id}`: returns `{ id, kind, podcastAppleId }`. 404 when none, 409 with `ids` when more than one. |
| `get_catalogue_item` | `kind` (`film`, `newsreport`), `id` | `GET /search/docs/{id}`: returns the search document; a kind mismatch is reported as not found. **TV shows are refused**: they are not in the search index. |
| `get_podcast_episode` | `podcast` (name), `episodeId` | `GET /search/docs/{episodeId}?series={podcast}`. The podcast must be given by **name**; the search index holds no podcast ids. |
| `search_docs` | `filters`, `match`, `order`, `limit`, `cursor` (all optional) | `GET /search/lookup/docs`: `{ items, count, hasMore, truncated, nextCursor }`. See below. |
| `get_counts` | none | `GET /search/lookup/counts`: `{ total, byKind }`, a fixed `GROUP BY kind`. |
| `get_elimination_terms` | none | `GET /mcp-lookups/elimination-terms`: `{ terms }`, from Azure. See below. |
| `get_known_terms` | `language` (`*`, `en`) | `GET /mcp-lookups/known-terms/{language}`: `{ language, knownTerms, isDefault }`, from Azure. See below. |
| `get_newsshow`, `get_film`, `get_tv_show` | `id` | The record from Azure. See below. |
| `list_subjects` | none | `GET /mcp-lookups/subjects`: the published subject list. See below. |
| `audit_recent` | `limit` (1 to 50, default 20) | `GET /mcp-audit/recent`: `{ calls, count }`, the newest audit rows (below), without IP address, Auth0 subject or deleted-record copies. 503 until the audit database is bound. |

Tool results are text content with the route's JSON body. HTTP errors come back as `isError: true` with
`HTTP <status>: <body>`.

## Term tools (Api#455, slice of #420)

The terms are not in the search index, so these two routes proxy Azure (`GET elimination-terms` and
`GET title-casing-rules/{language}`) with the caller's own token. Callers and rate limit are those of the other
read tools. Azure must accept the two MCP callers on those GETs (an RPP change, named in Api#455); until it is
deployed the tools return Azure's refusal.

`get_known_terms` reads the `*` and `en` title-casing documents, which are what the indexer uses, and returns only
their known terms.

## Record tools (Api#498, Api#412 D3)

`get_newsshow`, `get_film` and `get_tv_show` take `id` (a film or TV show may also be named) and return Azure's
`GET newsshow/{id}`, `film/{id}` or `tvshow/{id}` body, through `GET /mcp-lookups/{newsshow|film|tvshow}/{id}` with
the caller's token. Callers and rate limit are those of the other read tools; the MCP audience is accepted on these
routes only. Azure must accept the two MCP callers on those GETs (RPP#2142); until it is deployed the tools return
Azure's refusal.

## Subject list (Api#570)

`list_subjects` returns the R2 `subjects` object that `GET /subjects` (curate only) serves, unchanged, through
`GET /mcp-lookups/subjects`. Today each entry has `name` only. The publisher (RedditPodcastPoster
`SubjectsPublisher`) has to add aliases, associated subjects and the meta-subject flag; the tool relays them without
a change here once it does.

## Supervised curator read tools (Api#570)

A supervised curator's own sign-in is offered `lookup_episode_by_service_id`, `search_docs`, `get_podcast_episode`
and `list_subjects`, with the [discovery tools](#discovery-curation-tools-api538) and the
[proposal tools](mcp-connector-signin.md#proposal-tools-api569). Their routes admit it only for those tools' own calls.

## Trial runs of write tools (Api#412)

`newsreport_clear` (`reportIds` 1 to 100, `reason`, `requestedBy`, `apply`) says what
`POST newsshow/reports/clear` would do. It asks Azure's look-only `POST newsshow/reports/clear/preview` with the
caller's token (RPP#2135) and changes nothing.

### Applying `newsreport_clear` (Api#526)

It is the only tool that can apply; the others refuse `apply`. `apply: true` needs all of:

- an M2M token with `read:mcp` and `write:mcp` (one write client, provisioned only by Jon);
- the Worker secret `mcpWriteProof`, set only by Jon (`npx wrangler secret put mcpWriteProof`; never by an agent);
- `approvedBy`, and the `planHash` of the trial run that was reviewed (a changed plan is refused);
- a `batchId`: sent again after success it answers the recorded outcome (`replayed: true`) without calling Azure;
  after anything else but a refusal, or for another plan, it is refused;
- the audit log bound (below).

The Worker plans again, saves each report's current show in the audit row and confirms it was stored, then calls
`POST newsshow/reports/clear` with the caller's token, `x-mcp-write-proof` and `x-mcp-audit-id`. Azure does not accept
`write:mcp` on that route yet (RPP companion), so until it does an apply answers `refused` with 403. At most 1 apply a
minute per tool and 60 an hour per client. The result is `applied`, `refused`, `failed` (verify: it may be partly made)
or `nothing-to-do`, with ids only. To undo, a person moves each report back to its saved show
(`POST newsshow/{id}/reports/move`; `newsreport_move` can only trial it); `audit_recent` shows the list.

- M2M `read:mcp` only: a person's sign-in is refused.
- It needs the audit log: `503` until `mcpAuditDB` is bound (below).
- Returns `{ mode, status, plan, planHash, counts, auditId }`. `plan` is `wouldBeAccepted`, `reports` (with the show
  each holds now, for an undo), `alreadyClearedReportIds`, `notFoundReportIds`, `conflictReportIds` and `error`.
- Until Azure has the preview route the tool reports `HTTP 404: the preview failed`.

`episode_move_to_news` and `newsshow_create` (Api#501) work the same way, with the same callers, audit and result
shape. Both are trial runs only.

| Tool | Arguments (besides `reason`, `requestedBy`, `apply`) | Azure preview route (RPP#2161) |
|------|------------------------------------------------------|--------------------------------|
| `episode_move_to_news` | `podcastId`, `episodeId` (one episode), `newsOrganisationId` or `newsOrganisationName`, `createOrganisation`, `publisher` | `POST episode/{podcastId}/{episodeId}/news/preview` |
| `newsshow_create` | `name`, `newsOrganisationId`, `description`, `publisher`, `language`, `searchTerms` | `POST newsshow/preview` |

There is no tool to create a news organisation: the move creates one (`createOrganisation`). The move plan holds the
episode's title, release, removed and ignored values only, not a full copy of the record, so it is no basis for an
undo. An apply path needs a full copy saved before the episode is deleted.

### Move and edit trial runs (Api#412)

The same callers, audit and result shape, through the look-only previews of RPP#2173. There is no apply path.

| Tool | Arguments (besides `reason`, `requestedBy`, `apply`) | Azure preview route |
|------|------------------------------------------------------|---------------------|
| `newsreport_move` | `newsShowId`, `reportIds` (1 to 100) | `POST newsshow/{id}/reports/move/preview` |
| `newsshow_patch` | `newsShowId` and at least one listed field | `POST newsshow/{id}/preview` |
| `podcast_kind_transfer` | `podcastId`, `targetKind` | `POST podcast/{id}/kind/preview` |
| `episode_attach_youtube_alternate` | `podcastId`, `episodeId`, `targetKind`, `targetId` | `POST episode/{p}/{e}/youtube-alternate/preview` |
| `episode_move_to_film` | `podcastId`, `episodeId`, `filmId`, `title`, `identityDecision`, `selectedIdentityKey` | `POST episode/{p}/{e}/film/preview` |
| `newsreport_move_to_film` | `reportId`, the same film choices | `POST newsreport/{id}/film/preview` |

- `newsshow_patch` takes `publisher`, `description`, `language`, `searchTerms`, `titleRegex`, `descriptionRegex`,
  `episodeMatchRegex`, `episodeIncludeTitleRegex`, `youTubeChannelId`, `youTubePlaylistId`, `spotifyId`,
  `ignoreAllEpisodes` and `additionalYouTubeChannels`, sent as given (an empty string clears). Removal, social
  handles and term lists are not offered.
- The film, news show edit and kind previews can spend external quota (identity or playlist lookups).
- A preview does not predict the "being indexed" refusal.
- When a film preview needs an identity choice, each candidate's key is returned as `selectedIdentityKey`, the argument
  that takes it.

### Term-list trial runs (Api#420)

The same callers, audit and result shape, for the two word lists. Each asks Azure's look-only preview (RPP#2170) and
changes nothing; there is no apply path. A term, literal or pattern is sent as given (not trimmed).

| Tool | Arguments (besides `reason`, `requestedBy`, `apply`) | Azure preview route |
|------|------------------------------------------------------|---------------------|
| `elimination_term_add` | `term` | `POST elimination-terms/preview` |
| `elimination_term_remove` | `term` | `POST elimination-terms/{term}/delete-preview` |
| `known_term_set` | `language` (`*` or `en`), `literal`, `pattern`, `options` | `POST title-casing-rules/{language}/known-terms/{literal}/preview` |
| `known_term_remove` | `language`, `literal` | `POST title-casing-rules/{language}/known-terms/{literal}/delete-preview` |

An elimination-term plan lists only the entries that would be `added` and `removed`, with the counts; a known-term
plan has the entry `before` and `after`. The add preview does not cover `applyRetroactively` (marking stored items
removed). The audit log keeps the length of a term, not its text.

## Discovery curation tools (Api#538)

For supervised curators: the token must carry `curate` and `curate:supervised`. A plain curator is refused. Two kinds
of caller:

- **A supervised curator's own sign-in** (Api#547): an MCP-audience token with `use:mcp`, `curate` and
  `curate:supervised`, and **no** `admin`. It reaches these three tools, four read tools
  (Api#569, Api#570), the proposal tools (Api#569) and nothing else
  ([mcp-connector-signin.md](mcp-connector-signin.md#supervised-curator-sign-in-api547)).
- **An M2M client** holding `read:mcp` as well (to use `/mcp`).

An `admin` sign-in is refused by these three, as before.

| Tool | What it does |
|------|--------------|
| `discovery_room` | Open cards, hidden ones included, a page at a time (`compact` for up to 200), with `reportIds`, `newerReportIds` and other curators' ticks (their role only). Each card's `reportId`, the card count of each report (`reports`) and `cardsOfReports` (only those reports' cards) are there once the backend sends `reportId` |
| `discovery_submissions` | The caller's own held submissions, or one with the cards accepted or written about |
| `discovery_submit` | A curation, or an empty round (`emptyRound`), for a supervisor: held, or [staged](#staged-answer). `idempotencyKey` is required and always sent |

Each calls the Worker's own `/discovery-curation` and `/discovery-submissions` routes with the caller's token. A later
page of `discovery_room` needs the first page's `reportIds` and is refused once the open reports have changed, because a
submit rejects every card of the reports it names. `discovery_submit` answers a command outcome, never the submission;
it is recorded in the audit log (ids, not notes) and does not run when it cannot be. There are no review, apply or
merge tools.

A submit from a person's sign-in takes at most 50 reports (RedditPodcastPoster#2241). To stay within that without
rejecting unread cards, pick reports from `reports`, read all their cards with `cardsOfReports`, and submit those ids
(Api#554). This needs `reportId` on each card from `GET DiscoveryCuration`; until the backend sends it, `reports` is
left out and `cardsOfReports` is refused. The backend is RedditPodcastPoster#2215 (`docs/discovery-curation-api.md` there), which must be deployed
before these are; for a person's sign-in, RedditPodcastPoster#2224 must be deployed too.

A `discovery_submit` call may be up to 256 KiB; every other call keeps the 64 KiB cap.

### Staged answer

With staged submissions on in the backend (`submitStaging:Enabled`, RedditPodcastPoster#2253) the submit is not held:
the backend answers 200 and the tool returns `status: "staged"` with `counts`, `errorsOccurred` and one
`{ resultId, outcome, stagedSubmissionId?, reason? }` per picked card. `outcome` is `Staged`, `AlreadyStaged`,
`NeedsCurator` (the card stays open; `reason` says why) or `Error` (send again with the same key). Staged picks create
no entry in `discovery_submissions`. Compact cards carry `needsCurator` when set. With the setting off the answer is
`held`, as above.

## `search_docs` (Api#442)

There is no SQL argument. The search Worker (`workers/search/src/query-docs.ts`) holds the allow-lists, builds
fixed SQL with every value bound, and refuses an unknown or repeated parameter with `400`.

- `filters`: `id`, `kind` (`Episode`, `TvShowEpisode`, `Film`, `NewsReport`), `series` (whole name, compared as in
  `get_podcast_episode`), `spotifyId`, `appleId`, `youtubeId` (primary upload only), `podcastAppleId`,
  `newsShowId`, `lang` (`en` includes documents with no language), `releaseFrom` (inclusive), `releaseBefore`
  (exclusive). Dates are `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM:SSZ`. All given filters must hold.
- `match`: at most 512 characters, through the same sanitiser as site search (any word matches).
- `order`: `relevance` (default with `match`, and needs it), `release_desc` (default without), `release_asc`.
- `limit`: 1 to 50, default 20; a larger value is refused.
- Paging: in a release order, repeat the same call with `cursor` set to the response's `nextCursor` (`release|id` of
  the last item, so documents sharing a `release` are not skipped) until it is `null`. Relevance order (the default
  with `match`) returns one page only and refuses `cursor`; give a release order to page through matches.
- Item keys: `id`, `kind`, `title`, `seriesName`, `release`, `duration`, `lang`, `spotifyId`, `appleId`,
  `podcastAppleId`, `youtubeId`, `newsShowId`, `newsShowName`. No descriptions; use the get tools for a full document.
- The body is at most 256 KiB: rows are dropped from the end and `truncated` is `true`.

## Routes behind the tools

All of these routes need the same `read:mcp` M2M token as `/mcp` (or the person token above). They read the D1 search index through the
`SEARCH` service binding, and the search Worker answers them from `search_docs` (migration
`workers/search/migrations/0005_lookup_indexes.sql`, which adds indexes on `spotify_id`, `apple_id`
and `youtube_id`; `0006_series_norm_youtube_alternate_index.sql` adds the `series_name_norm` column and a
partial index on `youtube_alternates`). The curate-gated Azure proxies are not used.

## Audit log (Api#412)

Every `tools/call` of a listed tool is recorded in D1 `cultpodcasts-mcp-audit` (`migrations-mcp-audit/`), bound as
`mcpAuditDB` on production `api` only. Where it is not bound, read tools run unrecorded and write tools refuse. An audit failure never fails a read. Calls refused before the
tool is reached (token, origin, rate limit on `/mcp`) are not recorded. Free-text arguments are stored as their length.
A value is stored as sent only when it matches the argument's declared type (and its allowed values or range);
otherwise its type and length are stored. Argument names the tool does not declare are stored as `<unknown:n>`
with the value left out. Apply and refused rows are kept for ever, other rows 400 days; read and dry-run rows
refused by the rate limit are kept 400 days.
Stored summaries are always valid JSON: a long one is shortened by structure and says so (`truncated`, with the
original `count`).

`src/mcpDryRun.ts` is the framework for the write tools' trial runs.
A preview answering 401, 403 or 429 is recorded `refused` (401 and 403 are then kept; 429 follows the rate-limit rule
above); any other failure is recorded `error`.

### The database and its binding (Api#559)

The database is created by Terraform, in the API's own stack ([`infra/terraform-api`](../infra/terraform-api/README.md),
separate from search). `wrangler.jsonc` binds it in the top-level `d1_databases`, and `npm run deploy:production`
applies `migrations-mcp-audit/` before `wrangler deploy`.

The `api` Workers Build must run `npm run deploy:production` with a token that has D1 Edit
([owner setup](d1-api-migrations.md#one-off-owner-setup)). With plain `wrangler deploy` the tables are not created and
write tools keep refusing; with a token lacking D1 Edit the deploy stops at the migration.

**`api-preview` binds no audit database.** It shares the production backend, so its write tools stay off and a trial
there never writes to the production log or starts a second one. Its read tools run unrecorded.

The 400-day purge runs from the Worker's scheduled handler, on the 6-hourly cron that `wrangler.jsonc` declares for
production `api` (the same schedule as the hero-curation prune).

## Endpoint limits

- `GET /mcp` answers `405` with `Allow: POST`; no SSE stream is offered.
- A body larger than 64 KiB (256 KiB for `discovery_submit`) is refused with `413`, whether or not `Content-Length` declares it.
- A tool call with an argument the tool does not declare is refused.
- A request to `/mcp` that carries an `Origin` header is refused with `403`, on every method and before the
  token is read (Api#364; the spec requires servers to validate `Origin`). The callers are non-browser
  clients (the M2M client and the connector sign-in), expected to send none, so no origin is allowed.
  A browser client would need an allow-list added in `src/mcpOrigin.ts`.
- Each `tools/call` is dispatched through the same Worker with the caller's token, so the read route
  verifies the JWT a second time (one extra parse and log line per call). This is deliberate: it keeps
  the route's own gate in force without a trusted internal header.

## Rate limit

Per Auth0 client (`azp`), so a leaked secret cannot drive unbounded D1 reads (Api#364). Over the limit
the answer is `429` with `Retry-After: 60`; a tool call over the read limit is an `isError` result
(`HTTP 429: ...`).

| Counter | Counts | Limit |
|---------|--------|-------|
| `mcp` | `POST /mcp` | 120 per 60 s |
| `read` | the read routes above, called directly or by a tool call | 120 per 60 s |

It is the Workers [rate limiting binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)
`MCP_RATE_LIMITER` in `wrangler.jsonc` (`ratelimits`, one `namespace_id` per environment), so it ships with
the Worker: no zone rule or Terraform apply. To change the limit, edit `simple` in each environment.

- The count is approximate and kept separately in each Cloudflare location; it is not a global quota.
- If the binding is missing or errors, the request is served and the failure logged (`mcp rate limit:`).
  The auth gate still applies. Refusals are logged with the same prefix.
- Requests that fail the read gate (M2M `read:mcp`, or the person sign-in above) are refused before the limiter and
  read nothing.

## Lookup limits

- `lookup_episode_by_service_id` with `service=youtube` matches the episode's primary YouTube id first.
  Only when no document has it does the search Worker look at the additional YouTube uploads in
  `youtube_alternates` (migration 0003: a JSON array of `{youTubeId}|{release}|{channelName}` tokens). The
  id must equal the part of one token before the first `|`: no substring, release or channel match, and
  case matters (YouTube ids are case-sensitive). A primary hit wins without probing alternates, so an id that
  is one episode's primary and another's alternate answers the first; two documents holding the same
  alternate answer `409` as before. The alternate probe reads through the partial index
  `idx_search_docs_youtube_alternates`, so a miss costs rows read in proportion to the number of documents
  that have alternates, not the whole index.
- `get_podcast_episode` compares the podcast name with `series_name_norm` (migration 0006), the series name
  lowercased, Unicode NFKD, combining marks removed, trimmed (`normalizeSeriesName`, one function used by the
  write path and the read path). So "Café Crime" matches "cafe crime" and Turkish "İstanbul" matches
  "istanbul". Kept as is: `ß` is not expanded to `ss`, `ø`/`ł` do not fold to `o`/`l`, and dotless `ı`
  does not match `i`.
- A document written before migration 0006 whose name is not printable ASCII has no `series_name_norm` (SQL
  cannot fold it in the backfill) and is compared the old ASCII-only way until its next push or an index
  rebuild fills the column.

## Not in this phase

- Write tools (RedditPodcastPoster#1704, phase 2).
- Lookup of a TV show by id (not in the search index).
- Lookup of a podcast episode by podcast id (the search index stores the podcast name only).
