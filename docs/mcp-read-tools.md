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
| `tools/list` | The three tools below |
| `tools/call` | Runs a tool |
| notifications (no `id`) | `202`, no body |

Batches are rejected with `-32600`. Unknown methods are `-32601`, unknown tools `-32602`.

## Tools

| Tool | Arguments | Backed by |
|------|-----------|-----------|
| `lookup_episode_by_service_id` | `service` (`spotify`, `apple`, `youtube`), `id` | `GET /search/lookup/episode/{service}/{id}`: returns `{ id, kind, podcastAppleId }`. 404 when none, 409 with `ids` when more than one. |
| `get_catalogue_item` | `kind` (`film`, `newsreport`), `id` | `GET /search/docs/{id}`: returns the search document; a kind mismatch is reported as not found. **TV shows are refused**: they are not in the search index. |
| `get_podcast_episode` | `podcast` (name), `episodeId` | `GET /search/docs/{episodeId}?series={podcast}`. The podcast must be given by **name**; the search index holds no podcast ids. |

Tool results are text content with the route's JSON body. HTTP errors come back as `isError: true` with
`HTTP <status>: <body>`.

## Routes behind the tools

Both routes need the same `read:mcp` M2M token as `/mcp`. They read the D1 search index through the
`SEARCH` service binding, and the search Worker answers them from `search_docs` (migration
`workers/search/migrations/0005_lookup_indexes.sql`, which adds indexes on `spotify_id`, `apple_id`
and `youtube_id`; `0006_series_norm_youtube_alternate_index.sql` adds the `series_name_norm` column and a
partial index on `youtube_alternates`). The curate-gated Azure proxies are not used.

## Endpoint limits

- `GET /mcp` answers `405` with `Allow: POST`; no SSE stream is offered.
- A body declared larger than 64 KiB (`Content-Length`) is refused with `413` before it is parsed.
- Rate limiting is **not** done in the Worker. A leaked client secret could drive D1 reads through
  the nested dispatch, so apply a Cloudflare rate-limiting rule to the `/mcp` route (follow-up).
- `Origin` is not validated (the 2025-06-18 spec asks servers to): the only caller is a non-browser
  M2M client that sends no `Origin`. Follow-up ticket.
- Each `tools/call` is dispatched through the same Worker with the caller's token, so the read route
  verifies the JWT a second time (one extra parse and log line per call). This is deliberate: it keeps
  the route's own gate in force without a trusted internal header.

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
