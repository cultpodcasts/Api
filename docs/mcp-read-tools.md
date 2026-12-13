# Read-only MCP tools (Api#359)

The Api Worker serves a read-only [Model Context Protocol](https://modelcontextprotocol.io) endpoint
at `POST /mcp` (JSON-RPC 2.0, one JSON response per request, protocol `2025-06-18`).

## Who may call it

Only a dedicated Auth0 M2M client (`client_credentials`) holding the scope **`read:mcp`** on the Api.
The Worker code here checks that scope; **creating** the scope, role and client is a separate change, the Terraform
module `auth0-mcp-read` in the companion PR (cultpodcasts/Api, branch `feat/359-mcp-auth0-module`). Until that is
applied, no token carries `read:mcp`, so every call is refused with `403`. Missing or invalid token: `401`. A person's token, or a
client without `read:mcp`: `403`. Admin and curate do not grant access. The endpoint never stores or
mints credentials.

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
and `youtube_id`). The curate-gated Azure proxies are not used.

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

- `lookup_episode_by_service_id` with `service=youtube` matches the episode's primary YouTube id
  only. Additional YouTube uploads are stored in `youtube_alternates` (migration 0003) and are not
  searched, so an alternate id answers 404 although the episode is indexed. Follow-up ticket.
- Podcast names (`get_podcast_episode`) match with `COLLATE NOCASE`, which folds ASCII only; it is
  not case-insensitive for non-ASCII names. Follow-up ticket (a normalised series column).

## Not in this phase

- Write tools (RedditPodcastPoster#1704, phase 2).
- Lookup of a TV show by id (not in the search index).
- Lookup of a podcast episode by podcast id (the search index stores the podcast name only).
