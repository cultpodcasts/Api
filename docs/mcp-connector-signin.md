# MCP connector sign-in (Api#416, plan Api#412)

Goal: `POST /mcp` works as a connector, so Jon clicks **Connect** in Claude and signs in himself, instead of the
read tools being reachable only with an M2M client secret. Tools stay read-only ([mcp-read-tools.md](mcp-read-tools.md)).

## What this change does (no Auth0 or Claude side effects)

- `GET /.well-known/oauth-protected-resource` and `GET /.well-known/oauth-protected-resource/mcp` (public, JSON):
  `resource` = the Api audience (`auth0Audience`), `authorization_servers` = `[auth0Issuer]`,
  `scopes_supported` = `["use:mcp"]`, `bearer_methods_supported` = `["header"]`.
- A `401` on `/mcp` (no or invalid token) carries
  `WWW-Authenticate: Bearer resource_metadata="https://<host>/.well-known/oauth-protected-resource/mcp"`. A `403` does not.
- `/mcp` accepts a **person's** token carrying `use:mcp` (permissions claim or `scope`), in addition to the unchanged
  M2M `read:mcp` path. A person with only `read:mcp`, `admin` or `curate`, and an M2M token with only `use:mcp`, stay `403`.
- Terraform `auth0-mcp-read` gains the `use:mcp` scope, a role `MCP Connector` and its permission. **Written, never
  applied by an agent**; the role is assigned to nobody; no Auth0 client and no DCR setting are created.

Not decided here: `resource` is the Api audience as briefed. RFC 9728 s3.3 says the returned `resource` must equal the
resource identifier used to build the metadata URL, and the MCP spec says clients send `resource` = the MCP server's
canonical URI. Those may differ from the audience (`https://api.cultpodcasts.com/` vs `https://api.cultpodcasts.com/mcp`);
see "Unverified" below.

## Findings from public docs

### Verified from docs

Source: MCP authorization spec 2025-06-18, <https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization>
- MCP servers MUST implement RFC 9728 protected resource metadata, and the document MUST include `authorization_servers`
  with at least one entry (RFC 9728 itself makes it optional).
- MCP servers MUST use `WWW-Authenticate` on a 401 to give the metadata URL.
- Clients MUST send the RFC 8707 `resource` parameter (canonical URI of the MCP server) in the authorization and token
  requests, and servers MUST validate the token was issued for them as audience.
- Authorization servers and clients SHOULD support RFC 7591 DCR; a server without DCR must offer another way to get a
  client id (a hard-coded client id or a UI to enter one).

Source: RFC 9728, <https://www.rfc-editor.org/rfc/rfc9728>
- s3: the well-known string is inserted between host and path, so resource `https://host/mcp` has metadata at
  `https://host/.well-known/oauth-protected-resource/mcp`; the bare form is for a resource without a path. Both are served.
- s2: `resource` REQUIRED. s5.1: `WWW-Authenticate: Bearer resource_metadata="<url>"` on a 401.

Source: Auth0 MCP server docs, <https://auth0.com/docs/get-started/auth0-mcp-server> and
<https://auth0.com/docs/get-started/auth0-mcp-server/configure-auth0-mcp.md>
- Auth0's own hosted MCP server identifies clients by Client ID Metadata Document, not DCR, and lists Claude.ai and
  Claude Code as supported. That page is about Auth0's server, not about our Worker as a resource server.

### Unverified (not found on the pages read; treat as open)

- The literal `resource_metadata="..."` header string in the MCP spec page itself (it is in RFC 9728 s5.1).
- Which metadata URL Claude fetches (bare or path-suffixed): both are served to cover either.
- Claude's connector OAuth callback URL(s), and whether Claude uses DCR or a fixed client: no page found (the
  support article tried returned 404). Do not guess; confirm in Claude's connector docs or the first attempt.
- Auth0 behaviour for DCR (enabling it, promoting clients to domain-level connections), the Resource Parameter
  Compatibility Profile, and a default audience for MCP clients: not on the pages read. Auth0 normally needs the
  `audience` parameter; a client sending only `resource` may need that profile or a tenant default audience.
  This is why question 3 below cannot be settled yet.

## Reviewer findings (PR #418)

**Reviewer finding (open): metadata `resource`.** For the path-suffixed document RFC 9728 s3.3 expects
`resource` = `<origin>/mcp`, while the Worker validates the bare Api audience. So an Auth0 resource-to-audience mapping
or a change of the served `resource` is needed once Claude's real behaviour is known. Left as is on purpose.

- **Gate depends on Auth0 RBAC.** `hasPermission` accepts the `scope` claim as well as `permissions`, so the person
  gate is only as tight as Auth0 RBAC on the API. Confirm RBAC is enabled (and that scopes are only granted through
  roles) before any DCR or open signup.
- **Wider shared gate.** The same gate also opens `/search/lookup/*` and `/search/docs/*` to a `use:mcp` person,
  not only `/mcp`.
- **CI applies to staging.** The preview job applies the three Terraform creates (scope, role, role permission) to the
  STAGING tenant on the PR; production applies only after merge, on Jon's approval.
- The metadata `authorization_servers` entry is the issuer with exactly one trailing slash, matching Auth0's
  `/.well-known/openid-configuration` `issuer` (pinned by a test).

## Open questions for Jon (verbatim from Api#416)

1. **Who may connect:** only Jon, or any curator?
2. **M2M path:** keep the existing `read:mcp` M2M client alongside, or drop it once the connector works?
3. **Client registration:** DCR enabled tenant-wide, or a fixed pre-registered client with Claude's connector callback URL(s)?
