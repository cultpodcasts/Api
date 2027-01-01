# MCP connector sign-in (Api#416, plan Api#412)

Goal: `POST /mcp` works as a connector, so Jon clicks **Connect** in Claude (or adds the server in Cursor) and signs in
himself, instead of the read tools being reachable only with an M2M client secret. Tools stay read-only
([mcp-read-tools.md](mcp-read-tools.md)).

## Decisions (Jon, 19 Dec 2026, recorded on Api#416)

1. **Connector-style Auth0 sign-in**: protected-resource metadata, a `401` with `WWW-Authenticate`, then the OAuth flow.
2. **`/mcp` needs BOTH** the API role (**admin** to start, **curate** later) **and** an MCP-specific permission (`use:mcp`)
   on an MCP-specific audience, so an ordinary API token (admin / curate / `read:mcp`, audience = the Api) cannot be
   replayed on `/mcp`, and an MCP token cannot reach the Api.
3. **One fixed, pre-registered Auth0 client** with callback URLs for **both Claude and Cursor**. **No tenant-wide Dynamic
   Client Registration.**
4. **The M2M `read:mcp` path stays unchanged alongside.** Dropping it is a later, separate step (see "Follow-up").

## What the Worker does (no Auth0 or Claude side effects)

- `GET /.well-known/oauth-protected-resource` and `GET /.well-known/oauth-protected-resource/mcp` (public JSON):
  `resource` = the MCP audience (`<Api audience without trailing slash>/mcp`, e.g. `https://api.cultpodcasts.com/mcp`,
  overridable by the optional `auth0McpAudience` setting), `authorization_servers` = `[auth0Issuer]` (exactly one
  trailing slash), `scopes_supported` = `["use:mcp", "admin"]` (`use:mcp` plus `MCP_PERSON_ALLOWED_ROLES`),
  `bearer_methods_supported` = `["header"]`. Claude requires `resource` to equal the URL the user enters, path included.
- A `401` on `/mcp` carries `WWW-Authenticate: Bearer resource_metadata="<origin of the MCP audience>/.well-known/oauth-protected-resource/mcp"`
  (built from the `resource`, so challenge and document agree on every host); when a token was presented but rejected it also
  carries `error="invalid_token"` (RFC 6750 s3). A `403` does not. `WWW-Authenticate` is in the CORS `exposeHeaders`, but the
  CORS origin allow-list still applies, so browser-based MCP clients (for example Inspector) on other origins cannot read either
  response; Claude and Cursor are not browser clients.
- **Person gate** (`src/mcpReadAccess.ts`, `mcpReadRefusal`): a non-M2M token passes only with **all three**: it was accepted on the
  MCP audience (marked by the middleware; Auth0 issues `aud` as `[audience, userinfo]`, which is handled), permission `use:mcp`,
  and at least one of `MCP_PERSON_ALLOWED_ROLES`, **read from the RBAC `permissions` array only** (no `scope` fallback: a person token
  with the right `scope` but no `permissions` is `403`). Otherwise `403`.
- **M2M gate is unchanged**: an M2M (`client_credentials`) token with `read:mcp`. An M2M token with only `use:mcp`/`admin` is `403`.
- **Audience scoping** (`src/Auth0Middleware.ts`): the MCP audience is accepted **only** on `/mcp`, `/search/lookup/*` and
  `/search/docs/*` (the read routes the tools call); every other route validates the Api audience alone. Defence in depth, fail closed: a token accepted on the MCP audience
  is handed to routes with `permissions` and `scope` **emptied** (its claims move to `mcpPermissions`, `mcpAudienceToken: true`),
  so no admin/curate check on any route, present or future under those prefixes, can be satisfied by it; only `mcpReadRefusal`
  reads `mcpPermissions`. On a miss the Worker makes a second `parseJwt` (a second JWKS lookup, cached) only on those paths.
- **Who may use the read tools**: `MCP_PERSON_ALLOWED_ROLES` in `src/mcpReadAccess.ts` (`["admin"]` today). Do not add
  `"curate"` to it as it stands: a [supervised curator](#supervised-curator-sign-in-api547) holds `curate`, so would get
  every read tool and read route instead of the tools offered to them. A test pins the set.

Two `/mcp` protections from Api#364 ([mcp-read-tools.md](mcp-read-tools.md)) apply to a person too:

- **Any `Origin` header is `403`**, before the token is read. Claude and Cursor are expected to send none from their MCP
  client. Reported for Claude by the 23 Dec staging test (it connected and ran a tool); **UNVERIFIED** for Cursor. If a connect fails with `403 Forbidden: Origin not allowed`, add the exact
  origin to an allow-list in `src/mcpOrigin.ts`.
- **Rate limit per Auth0 client (`azp`)**: everyone signing in through the one fixed client shares one counter.

An MCP-audience token cannot carry the Api's own permissions, so the API role is **mirrored** as a permission on the MCP
resource server (`admin`), granted by the `MCP Connector` role. That role is assigned by hand to people who already hold
the admin role on the Api; nothing in Terraform ties the two together, so the discipline is Jon's.

## Terraform (`infra/terraform/modules/auth0-mcp-read`) - written only, never applied by an agent

Added in this PR (all `prevent_destroy`, so the `--stack=auth0` plan guard rules hold: creates and updates only):

| Resource | Purpose |
|----------|---------|
| `auth0_resource_server.mcp` | A NEW Auth0 API, identifier derived from `api_identifier` as `<api_identifier without trailing slash>/mcp` (the same derivation as the Worker; `var.mcp_identifier` overrides only if `auth0McpAudience` is set), RBAC on, `access_token_authz` dialect, offline access on, 1 h tokens. It is not the Api. |
| `auth0_resource_server_scope.mcp_use_mcp`, `.mcp_admin` | `use:mcp` and the mirrored `admin` on the MCP audience. |
| `auth0_role_permission.mcp_connector_mcp_use_mcp`, `.mcp_connector_mcp_admin` | Both held by the existing role `MCP Connector` (assigned to nobody). |
| `auth0_client.mcp_connector` + `auth0_client_credentials.mcp_connector` | The ONE fixed client: `native`, public (`authentication_method = "none"`, no secret), empty logout/origin lists, PKCE, `authorization_code` + `refresh_token` (rotating, 30 d / 7 d idle), callbacks = `var.mcp_connector_callbacks`. |
| `auth0_client_grant.mcp_connector` | `subject_type = user`, audience = MCP, scopes exactly `use:mcp` and `admin`. |

The residual of the Cursor desktop callback: `http://localhost:8787/callback` lets any local process on that port receive an authorization
code; PKCE limits the harm.

Outputs (not secrets): `mcp_connector_client_id`, `mcp_identifier`. No DCR/tenant setting is managed here.

**Legacy, inert, and kept on purpose**: the first iteration of this PR created `use:mcp` on the **Api** itself plus the role
`MCP Connector` and its permission, and CI has already applied those to the **staging** tenant. The plan guard forbids deletes,
so they stay. The Worker refuses a person token whose audience is the Api, so that scope grants nothing. Retire it in the
follow-up with a Jon-approved removal.

**CI note**: the preview job applies this module to the STAGING tenant from the PR head on every push. Production applies only after
merge, on Jon's approval. **Merging deploys production api (Worker 2.43.0). Nothing in Auth0 is applied by an agent.**

**Staging drift note**: staging has been applied from the PR head (MCP API, scopes, role permissions, client, user grant, and the
legacy scope). Every resource is `prevent_destroy` and the plan guard forbids deletes, so if this PR is abandoned or reworked
those resources **cannot be removed by the pipeline**; removing them needs a deliberate, Jon-run change.

## Staging has its own MCP audience

`api-preview` shares the Api audience with production, so the derived MCP audience named the **production** host: the
preview's metadata and `401` challenge sent a client to `api.cultpodcasts.com`. Staging therefore has a second MCP API,
`Cult Podcasts MCP (api-preview)` (identifier `https://api-preview.cultpodcasts.com/mcp`), with its own `use:mcp` and
`admin` scopes, the same `MCP Connector` role and client, and a second user grant. The Worker on `api-preview` uses it
through `auth0McpAudience` (`env.preview.vars` in `wrangler.jsonc`). Only the preview Terraform root sets
`preview_host_mcp_identifier`; production leaves it null, so its plan gains nothing from this. Like the rest it is
`prevent_destroy`: the pipeline cannot remove it.

## Production hold (Jon)

Production Auth0 is **ON HOLD** until all of:
- (a) an end-to-end connector test on **staging**: Claude reported passed on 23 Dec (see "Staging connector test"); the UNVERIFIED
  Cursor items (callbacks, `cursor://` on a native client) are still open;
- (b) Jon grants `create:resource_servers` and `update:resource_servers` to the **production** tenant's Terraform management app by his
  own hand **before any production apply** (the failed first staging run left a half-applied state, so do not let production start without them);
- (c) the production plan and the plan-guard output have been reviewed;
- (d) Jon approves the production apply himself.

## Callback URLs (variable `mcp_connector_callbacks`)

| URL | Client | Status | Source |
|-----|--------|--------|--------|
| `https://claude.ai/api/mcp/auth_callback` | Claude: claude.ai web, Desktop, mobile, Cowork | **Verified** | Claude docs, "Authentication for connectors", <https://claude.com/docs/connectors/building/authentication> |
| `http://localhost:8787/callback` | Cursor desktop | **UNVERIFIED** | Page that `cursor.com/docs/mcp` 308-redirects to (<https://docs.grok.com/build/agents-window/mcp>, Grok Build Agents Window); not confirmed as Cursor's own current doc |
| `https://www.cursor.com/agents/mcp/oauth/callback` | Cursor web / cloud agents | **UNVERIFIED** | same page |
| `cursor://anysphere.cursor-mcp/oauth/callback` | older Cursor builds | **UNVERIFIED** | third-party guide (Splunk, "Connect Cursor to Splunk MCP Server"), not Cursor docs; Cursor forum reports newer builds use localhost |

Not covered: **Claude Code**. It uses an ephemeral loopback port declared through a Client ID Metadata Document, and Auth0
matches callbacks exactly, so it cannot be registered on this client. Use Claude (claude.ai / Desktop) or Cursor.

Also verified from the Claude docs: Claude needs a `401` (it ignores `WWW-Authenticate` on a `200`); uses only the first
`authorization_servers` entry; always sends PKCE S256; takes a client id with an optional secret in the custom-connector
dialog (a public client works); requests `scopes_supported` unless the `401` names a `scope`; appends `offline_access`
when the authorization server lists it.

## Verified vs unverified

Verified (docs read): the MCP authorization spec 2025-06-18 and RFC 9728 points in the earlier version of this document
(metadata, `WWW-Authenticate`, RFC 8707 `resource`); Claude's callback URL, `401` requirement, PKCE, optional client secret
and `resource` = entered URL ([source above](https://claude.com/docs/connectors/building/authentication)).

**UNVERIFIED** (treat as open until the first real connect attempt):
- Cursor's three callback URLs above, and that Cursor's static `auth` block (`CLIENT_ID`, optional `CLIENT_SECRET`, `scopes`)
  works against Auth0 with a public client.
- Auth0's `custom scheme` callback (`cursor://`) acceptance for a `native` client (standard, but not tested here).
- That Cursor sends no `Origin` header on `/mcp` (the Worker refuses any).
- That Auth0 RBAC is on for the MCP API and permissions come only through roles (set in Terraform: `enforce_policies`).

**Reported from the 23 Dec 2026 staging test with Claude** (by another session; not re-checked here): the consent screen showed
`use:mcp` and `admin`, and `lookup_episode_by_service_id` returned data. Auth0 accepts the RFC 8707 `resource` as the audience
**only with the Resource Parameter Compatibility Profile on** (Settings > Advanced); with it off every token was
`jwt_invalid`. It is a tenant setting outside Terraform, so each tenant needs it set by hand.

## Manual Auth0 steps Jon applies (nothing here is done by an agent)

0. **Done on staging; still to do on production.** The management app needed `create:resource_servers` (and `update:resource_servers`) on
   the Management API. Jon granted them on **staging**, and the staging job now passes. On **production** Jon must grant them by hand
   before any production apply (see "Production hold").
1. Review and merge PR #418 (merging deploys the production api Worker). CI applies the module to **staging** on the PR; the **production**
   apply waits for the prerequisites under "Production hold", then your approval. This creates the MCP API, its two scopes, role permissions, the `mcp-connector`
   client and its user grant. Check the plan guard output: only creates and the `MCP Connector` role description update.
2. In the Auth0 dashboard confirm: Dynamic Client Registration is **off** (tenant setting, do not enable); the new API
   `Cult Podcasts MCP` shows RBAC enabled and "Add Permissions in the Access Token" on.
3. Assign the **MCP Connector** role to yourself (a user who also holds the Api `admin` role). Nobody else.
4. **REQUIRED, before the first production connect:** on the **production** tenant turn **Resource Parameter Compatibility
   Profile** on (Settings > Advanced). Without it every connector token is refused (`jwt_invalid`). Terraform does not set it.
5. Production, after the staging test: read the client id from the Terraform output `mcp_connector_client_id` (not a secret). In Claude: Settings, Connectors, add a
   custom connector with URL `https://api.cultpodcasts.com/mcp`, Advanced settings: OAuth client id = that value, secret blank.
   In Cursor: `mcp.json` server entry with `url` and `auth: { "CLIENT_ID": "<id>", "scopes": ["use:mcp", "admin"] }`.
6. After the first successful connect, correct any callback marked UNVERIFIED that Auth0 reports as mismatched
   (variable `mcp_connector_callbacks`; Auth0 shows the exact redirect URI in its error).

## Staging connector test (before any production step)

1. Staging Auth0 dashboard: check APIs > `Cult Podcasts MCP (api-preview)` has RBAC and "Add Permissions in the Access
   Token" on; assign the **MCP Connector** role to your user (who also holds the Api `admin` role); check the
   `mcp-connector` application has a login connection enabled and copy its Client ID.
2. Claude: Settings, Connectors, add a custom connector, URL `https://api-preview.cultpodcasts.com/mcp`, Advanced
   settings: OAuth client id = that value, secret blank. Cursor `mcp.json`: `url` as above and
   `auth: { "CLIENT_ID": "<id>", "scopes": ["use:mcp", "admin"] }`.
3. **REQUIRED:** **Resource Parameter Compatibility Profile** on (Settings > Advanced; reported on since 23 Dec). A tenant
   default audience is not a substitute: there are two MCP APIs on staging.
4. Test while `api-preview` still runs this branch; a later Api branch build replaces it.

## Follow-up (not done here)

- **Drop the M2M `read:mcp` client** (`auth0_client.mcp_read`, credentials, grant, role `MCP Reader`, the `read:mcp` path in
  `mcpReadRefusal`) once the connector has worked for a while. Separate step with its own plan-guard approval.
- Retire the legacy `use:mcp` scope and role permission on the **Api** at the same time.
- Widening the read tools to curators needs supervised curators decided first (see `MCP_PERSON_ALLOWED_ROLES` above).

## Reviewer findings carried over (PR #418)

- **Gate and RBAC.** The person path reads the `permissions` array only (no `scope` fallback), so it needs RBAC with permissions in the
  access token on the MCP API (set in Terraform). The audience check does not depend on RBAC.
- **Wider shared gate.** The same gate opens `/search/lookup/*` and `/search/docs/*` to a qualifying person, not only `/mcp`.
- The metadata `authorization_servers` entry is the issuer with exactly one trailing slash, matching Auth0's
  `/.well-known/openid-configuration` `issuer` (pinned by a test).
- The earlier open item "metadata `resource`" is resolved: `resource` is now the MCP URI (`<origin>/mcp`), matching RFC 9728
  s3.3 for the path-suffixed document and the URL a user enters in Claude. The bare well-known path serves the same document.

## Proposal tools (Api#569)

A supervised curator sign-in also gets `get_episode_edit_fields`, `proposal_submit` and `proposals_list`. They call
`/proposals` inside the Worker; a proposal changes nothing until a person approves it there, and there is no approve
tool. Tests: `tests/proposals.business-rules.spec.ts`.

A person approves with `POST /proposals/{id}/approve`. With `curate` the Worker applies it through the episode update.
An admin or supervisor without `curate` (Api#603) sends only the id: the backend reads the claimed proposal from
[`GET /private/proposals/{id}`](entra-machine-writers.md#the-proposals-role-api603), checks the caller again and writes
exactly the proposed values if the episode has not moved; they cannot edit them.

The first two read the episode from the backend (`GET episode/{podcastId}/{episodeId}`), which takes this sign-in from
RedditPodcastPoster#2260 (PR #2311). **Deploy that first**: before it, the read is refused and nothing is held. The
answer for this sign-in is `id`, `podcastId`, `podcastName`, `contentKind`, `title`, `description`, `subjects`,
`searchTerms`, `ignored` and `removed`, with `title` and `description` as stored. Only `contentKind` `Episode` is
accepted.

## Supervised curator sign-in (Api#547)

A supervised curator signs in as a person, **without** `admin`, and gets the three
[discovery tools](mcp-read-tools.md#discovery-curation-tools-api538), the three [proposal tools](#proposal-tools-api569)
and four read tools only: `get_podcast_episode`
(Api#569), `search_docs`, `lookup_episode_by_service_id` and `list_subjects` (Api#570). Backend for the discovery
tools: RedditPodcastPoster#2224, which **deploys first**. The read tools are answered by the Worker (the search index
and the published subject list), so they need no backend change.

- `/mcp` lets in an MCP-audience token with `use:mcp`, `curate` and `curate:supervised` and no `admin`. It lists and
  runs only those ten tools; any other name is "Unknown tool".
- The read tools return what the search index holds (no hidden search terms; ignored and removed episodes are not
  indexed) and the published subject list. Their routes (`GET /search/docs/{id}`, `GET /search/lookup/docs`,
  `GET /search/lookup/episode/{service}/{id}`, `GET /mcp-lookups/subjects`) admit this sign-in only for a tool's own
  call: sent from outside it is refused.
- The discovery routes take that token only for the calls those tools make inside the Worker, with no permission beyond
  `curate` and `curate:supervised`. Sent from outside, it is refused there like everywhere else.
- Tests: `tests/mcp-supervised-signin.business-rules.spec.ts`.

### Auth0 setup (Jon; per tenant)

The permissions, the user grant and the callback list of the connector are managed by Terraform
(`infra/terraform/modules/auth0-mcp-read`), and the next apply undoes a dashboard edit to the grant or the callbacks.
So make the change there, in a PR of its own: **opening one applies it to the staging tenant**, and production applies
on approval.

```hcl
resource "auth0_resource_server_scope" "mcp_curate" {
  resource_server_identifier = auth0_resource_server.mcp.identifier
  scope                      = "curate"
  description                = "Supervised curation on MCP (Api#547)"
  depends_on                 = [auth0_resource_server_scope.mcp_admin]
  lifecycle { prevent_destroy = true }
}

resource "auth0_resource_server_scope" "mcp_curate_supervised" {
  resource_server_identifier = auth0_resource_server.mcp.identifier
  scope                      = "curate:supervised"
  description                = "Submissions are held for a supervisor (Api#547)"
  depends_on                 = [auth0_resource_server_scope.mcp_curate]
  lifecycle { prevent_destroy = true }
}

resource "auth0_role" "mcp_supervised_curator" {
  name        = "MCP Supervised Curator"
  description = "use:mcp, curate, curate:supervised on the MCP API (Api#547). Never with admin."
  lifecycle { prevent_destroy = true }
}

resource "auth0_role_permission" "mcp_supervised_curator" {
  for_each = toset([
    auth0_resource_server_scope.mcp_use_mcp.scope,
    auth0_resource_server_scope.mcp_curate.scope,
    auth0_resource_server_scope.mcp_curate_supervised.scope,
  ])
  role_id                    = auth0_role.mcp_supervised_curator.id
  resource_server_identifier = auth0_resource_server.mcp.identifier
  permission                 = each.value
  lifecycle { prevent_destroy = true }
}
```

and change:

- `auth0_client_grant.mcp_connector`: add `auth0_resource_server_scope.mcp_curate.scope` and
  `auth0_resource_server_scope.mcp_curate_supervised.scope` to `scopes`.
- `var.mcp_connector_callbacks`: add the Grok agent's exact redirect URL. It is shown only on its first connect
  attempt (Auth0 reports the mismatch with the URL).

The HCL is not applied or planned: treat it as a draft.

### What can be tested where

**A supervised sign-in's discovery tools work only in production.** Azure accepts only `<its Api audience>/mcp`
(`https://api.cultpodcasts.com/mcp`), and there are only production Functions. `api-preview` has its own MCP audience
(`https://api-preview.cultpodcasts.com/mcp`), so Azure refuses a preview sign-in and the three tools answer "refused"
there.

On `api-preview` only the Worker's side can be tried: the sign-in, that `/mcp` lists those ten tools only, and that any
other tool is unknown. That needs the same two permissions on the preview-host MCP API and in a preview role.

Then, by hand:

1. Give the agent's account the role **MCP Supervised Curator**. It must **not** hold **MCP Connector** (that carries
   `admin`) or any admin role.
2. In the agent: URL `https://api.cultpodcasts.com/mcp`, the `mcp-connector` client id, no secret, scopes
   `use:mcp curate curate:supervised offline_access`. The published metadata still suggests `use:mcp admin`, so the
   scopes must be set in the agent; whether Grok allows that is **UNVERIFIED**.
3. Sign in as the agent's account, again about monthly.

The agent shares the connector client, so it shares that client's `/mcp` rate limit.
