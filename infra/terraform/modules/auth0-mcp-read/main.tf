# Auth0 read access for the Api MCP read tools (cultpodcasts/Api#359), POST /mcp.
#
# Dedicated M2M client, separate from the search-index writer and the Azure Functions app, so it
# can be rotated or revoked alone. The API itself is NOT managed here (see
# ../auth0-search-index-writer/main.tf for the same reasoning): var.api_identifier is referenced,
# and auth0_resource_server_scope adds one permission (read:mcp) and nothing else.
#
# Everything is prevent_destroy, and the CI plan guard (scripts/plan-guard.mjs --stack=auth0)
# also refuses deletes and replaces.

locals {
  permission = "read:mcp"
  # A PERSON's permission for the connector sign-in path (cultpodcasts/Api#416). Written, not applied by an agent.
  use_permission = "use:mcp"
  # The two permissions of a supervised curator (Api#549), on the MCP APIs only.
  curate_permission     = "curate"
  supervised_permission = "curate:supervised"
  # The MCP audience: derived from the Api identifier exactly as the Worker does (src/mcpReadAccess.ts mcpAudience), unless overridden.
  mcp_identifier     = coalesce(var.mcp_identifier, "${trimsuffix(var.api_identifier, "/")}/mcp")
  preview_host_count = var.preview_host_mcp_identifier == null ? 0 : 1
}

resource "auth0_resource_server_scope" "read_mcp" {
  resource_server_identifier = var.api_identifier
  scope                      = local.permission
  description                = "Read-only MCP tools on the Api Worker (POST /mcp, cultpodcasts/Api#359)"

  lifecycle {
    prevent_destroy = true
  }
}

resource "auth0_role" "mcp_reader" {
  name        = "MCP Reader"
  description = "Holds read:mcp (read-only MCP tools). Managed by Terraform (cultpodcasts/Api infra/terraform/modules/auth0-mcp-read). Not for people: the route accepts M2M tokens only."

  lifecycle {
    prevent_destroy = true
  }
}

resource "auth0_role_permission" "mcp_reader_read_mcp" {
  role_id                    = auth0_role.mcp_reader.id
  resource_server_identifier = var.api_identifier
  permission                 = auth0_resource_server_scope.read_mcp.scope

  lifecycle {
    prevent_destroy = true
  }
}

# --- Connector sign-in (cultpodcasts/Api#416): a person's token may call /mcp ---
# Jon's decisions, 19 Dec 2026 (Api#416): connector-style sign-in; /mcp needs BOTH the API role (admin to start, curate
# later: src/mcpReadAccess.ts MCP_PERSON_ALLOWED_ROLES) AND an MCP-specific permission (use:mcp) on a SEPARATE audience
# (the MCP resource), so an ordinary API token cannot be replayed on /mcp and an MCP token cannot reach the API;
# ONE FIXED pre-registered public (PKCE) client for Claude and Cursor, NO tenant-wide Dynamic Client Registration;
# the M2M client below stays until a later, separate step drops it.
# All of this is WRITTEN ONLY: an agent never applies it. The role is assigned to nobody (Jon assigns it by hand).

# LEGACY (superseded, inert): use:mcp on the MAIN Api, from the first iteration of Api#416. It is already in the staging
# state, so it stays (the plan guard forbids deletes). The Worker refuses a person's token whose audience is the Api, so
# this scope grants nothing. Retire it with the M2M client in the follow-up (a Jon-approved removal).
resource "auth0_resource_server_scope" "use_mcp" {
  resource_server_identifier = var.api_identifier
  scope                      = local.use_permission
  description                = "LEGACY, inert: superseded by use:mcp on the MCP resource server (Api#416). The Worker refuses an Api-audience person token."

  # Same API as read:mcp: serialise the scope writes.
  depends_on = [auth0_resource_server_scope.read_mcp]

  lifecycle {
    prevent_destroy = true
  }
}

# The MCP resource: its own Auth0 API (audience = the MCP server's canonical URI, RFC 8707 / MCP spec; Claude requires the
# protected-resource metadata `resource` to equal the URL the user enters, path included). It is NOT the Api: a token for
# this audience is accepted by the Worker only on /mcp and the read routes its tools call (src/Auth0Middleware.ts).
resource "auth0_resource_server" "mcp" {
  name        = "Cult Podcasts MCP"
  identifier  = local.mcp_identifier
  signing_alg = "RS256"

  # RBAC: the token carries the permissions of the user's roles, filtered by the client grant below.
  enforce_policies = true
  token_dialect    = "access_token_authz"

  # Refresh tokens (offline_access) keep the connector signed in; the client below rotates them.
  allow_offline_access = true
  token_lifetime       = 3600

  # Consent is shown (a Cursor callback is not a "verifiable first-party" URL); leave Auth0's default behaviour.
  skip_consent_for_verifiable_first_party_clients = false

  lifecycle {
    prevent_destroy = true
  }
}

resource "auth0_resource_server_scope" "mcp_use_mcp" {
  resource_server_identifier = auth0_resource_server.mcp.identifier
  scope                      = local.use_permission
  description                = "A person may use the read-only MCP tools (POST /mcp, cultpodcasts/Api#416)"

  lifecycle {
    prevent_destroy = true
  }
}

# The API role, mirrored as a permission on the MCP audience (an MCP-audience token cannot carry the Api's own
# permissions). Worker: MCP_PERSON_ALLOWED_ROLES = ["admin"], which guards the editorial read routes: do not add
# curate to it, or supervised curators get those routes. Their permissions are further down (Api#549).
resource "auth0_resource_server_scope" "mcp_admin" {
  resource_server_identifier = auth0_resource_server.mcp.identifier
  scope                      = "admin"
  description                = "The admin API role, mirrored for the MCP audience (Worker: MCP_PERSON_ALLOWED_ROLES)"

  # Same resource server: serialise the scope writes.
  depends_on = [auth0_resource_server_scope.mcp_use_mcp]

  lifecycle {
    prevent_destroy = true
  }
}

resource "auth0_role" "mcp_connector" {
  name        = "MCP Connector"
  description = "MCP connector sign-in (Api#416): use:mcp and admin on the MCP API. Terraform-managed; assigned by hand to admins only."

  lifecycle {
    prevent_destroy = true
  }
}

# LEGACY, inert (see above): use:mcp on the main Api.
resource "auth0_role_permission" "mcp_connector_use_mcp" {
  role_id                    = auth0_role.mcp_connector.id
  resource_server_identifier = var.api_identifier
  permission                 = auth0_resource_server_scope.use_mcp.scope

  lifecycle {
    prevent_destroy = true
  }
}

resource "auth0_role_permission" "mcp_connector_mcp_use_mcp" {
  role_id                    = auth0_role.mcp_connector.id
  resource_server_identifier = auth0_resource_server.mcp.identifier
  permission                 = auth0_resource_server_scope.mcp_use_mcp.scope

  # One role, several permission resources: serialise the writes.
  depends_on = [auth0_role_permission.mcp_connector_use_mcp]

  lifecycle {
    prevent_destroy = true
  }
}

resource "auth0_role_permission" "mcp_connector_mcp_admin" {
  role_id                    = auth0_role.mcp_connector.id
  resource_server_identifier = auth0_resource_server.mcp.identifier
  permission                 = auth0_resource_server_scope.mcp_admin.scope

  depends_on = [auth0_role_permission.mcp_connector_mcp_use_mcp]

  lifecycle {
    prevent_destroy = true
  }
}

# The ONE fixed, pre-registered client for the connector (Claude and Cursor): a public PKCE client (no secret). Claude's
# custom-connector dialog takes a client id with the secret optional; Cursor's static `auth` block likewise.
# NOT Dynamic Client Registration: DCR stays off tenant-wide. Callback URLs are variable.mcp_connector_callbacks.
resource "auth0_client" "mcp_connector" {
  name        = var.mcp_connector_client_name
  description = "MCP connector sign-in for Claude and Cursor (public PKCE client). Terraform: cultpodcasts/Api#416"
  app_type    = "native"
  grant_types = ["authorization_code", "refresh_token"]
  callbacks   = concat(var.mcp_connector_callbacks, var.mcp_supervised_agent_callbacks)

  # Explicitly empty so a provider default change cannot widen a public client: no logout redirects, no web origins.
  allowed_logout_urls = []
  web_origins         = []
  allowed_origins     = []
  is_first_party      = true
  oidc_conformant     = true
  # Public client: a native app has no client secret (no auth0_client_credentials resource is declared), PKCE only.

  jwt_configuration {
    alg = "RS256"
  }

  refresh_token {
    rotation_type       = "rotating"
    expiration_type     = "expiring"
    token_lifetime      = 2592000 # 30 days
    idle_token_lifetime = 604800  # 7 days
  }

  lifecycle {
    prevent_destroy = true
  }
}

# Public client, stated explicitly: authentication_method "none" (no secret exists or is generated).
resource "auth0_client_credentials" "mcp_connector" {
  client_id             = auth0_client.mcp_connector.client_id
  authentication_method = "none"

  lifecycle {
    prevent_destroy = true
  }
}

# Least privilege: a PERSON signing in through this client can get exactly use:mcp and admin on the MCP audience, and
# nothing on the Api. (subject_type = "user"; the M2M client's grant below is subject_type = "client".)
resource "auth0_client_grant" "mcp_connector" {
  client_id    = auth0_client.mcp_connector.client_id
  audience     = auth0_resource_server.mcp.identifier
  subject_type = "user"
  scopes = [
    auth0_resource_server_scope.mcp_use_mcp.scope,
    auth0_resource_server_scope.mcp_admin.scope,
    auth0_resource_server_scope.mcp_curate.scope,
    auth0_resource_server_scope.mcp_curate_supervised.scope,
  ]

  lifecycle {
    prevent_destroy = true
  }
}

# --- STAGING ONLY: the preview Worker's own MCP resource (cultpodcasts/Api#416) ---
# api-preview shares the Api audience with production, so the derived MCP audience named the PRODUCTION host and the
# connector could not be tested on staging. This second MCP API (audience = api-preview's /mcp URI, the Worker's
# auth0McpAudience) exists only where var.preview_host_mcp_identifier is set: the preview root. Production: count 0.

resource "auth0_resource_server" "mcp_preview_host" {
  count = local.preview_host_count

  name        = "Cult Podcasts MCP (api-preview)"
  identifier  = var.preview_host_mcp_identifier
  signing_alg = "RS256"

  enforce_policies     = true
  token_dialect        = "access_token_authz"
  allow_offline_access = true
  token_lifetime       = 3600

  skip_consent_for_verifiable_first_party_clients = false

  lifecycle {
    prevent_destroy = true
  }
}

resource "auth0_resource_server_scope" "preview_host_use_mcp" {
  count = local.preview_host_count

  resource_server_identifier = auth0_resource_server.mcp_preview_host[0].identifier
  scope                      = local.use_permission
  description                = "A person may use the read-only MCP tools on api-preview"

  lifecycle {
    prevent_destroy = true
  }
}

resource "auth0_resource_server_scope" "preview_host_admin" {
  count = local.preview_host_count

  resource_server_identifier = auth0_resource_server.mcp_preview_host[0].identifier
  scope                      = "admin"
  description                = "The admin API role, mirrored for the api-preview MCP audience"

  depends_on = [auth0_resource_server_scope.preview_host_use_mcp]

  lifecycle {
    prevent_destroy = true
  }
}

resource "auth0_role_permission" "preview_host_use_mcp" {
  count = local.preview_host_count

  role_id                    = auth0_role.mcp_connector.id
  resource_server_identifier = auth0_resource_server.mcp_preview_host[0].identifier
  permission                 = auth0_resource_server_scope.preview_host_use_mcp[0].scope

  depends_on = [auth0_role_permission.mcp_connector_mcp_admin]

  lifecycle {
    prevent_destroy = true
  }
}

resource "auth0_role_permission" "preview_host_admin" {
  count = local.preview_host_count

  role_id                    = auth0_role.mcp_connector.id
  resource_server_identifier = auth0_resource_server.mcp_preview_host[0].identifier
  permission                 = auth0_resource_server_scope.preview_host_admin[0].scope

  depends_on = [auth0_role_permission.preview_host_use_mcp]

  lifecycle {
    prevent_destroy = true
  }
}

resource "auth0_client_grant" "mcp_connector_preview_host" {
  count = local.preview_host_count

  client_id    = auth0_client.mcp_connector.client_id
  audience     = auth0_resource_server.mcp_preview_host[0].identifier
  subject_type = "user"
  scopes = [
    auth0_resource_server_scope.preview_host_use_mcp[0].scope,
    auth0_resource_server_scope.preview_host_admin[0].scope,
    auth0_resource_server_scope.preview_host_curate[0].scope,
    auth0_resource_server_scope.preview_host_curate_supervised[0].scope,
  ]

  lifecycle {
    prevent_destroy = true
  }
}

# --- Supervised curator sign-in (cultpodcasts/Api#547, #549) ---
# A person whose work a supervisor reviews: use:mcp, curate and curate:supervised, never admin. admin also opens the
# editorial read routes and every admin tool, so this role does not hold it. The Worker refuses a supervised token
# that carries admin or supervise. Assigned to nobody here: Jon assigns it.

resource "auth0_resource_server_scope" "mcp_curate" {
  resource_server_identifier = auth0_resource_server.mcp.identifier
  scope                      = local.curate_permission
  description                = "A curator may use the curation MCP tools"

  depends_on = [auth0_resource_server_scope.mcp_admin]

  lifecycle {
    prevent_destroy = true
  }
}

resource "auth0_resource_server_scope" "mcp_curate_supervised" {
  resource_server_identifier = auth0_resource_server.mcp.identifier
  scope                      = local.supervised_permission
  description                = "The curator's work is reviewed by a supervisor"

  depends_on = [auth0_resource_server_scope.mcp_curate]

  lifecycle {
    prevent_destroy = true
  }
}

resource "auth0_role" "mcp_supervised_curator" {
  name        = "MCP Supervised Curator"
  description = "May use the curation MCP tools, with every submission reviewed by a supervisor"

  lifecycle {
    prevent_destroy = true
  }
}

resource "auth0_role_permission" "mcp_supervised_use_mcp" {
  role_id                    = auth0_role.mcp_supervised_curator.id
  resource_server_identifier = auth0_resource_server.mcp.identifier
  permission                 = auth0_resource_server_scope.mcp_use_mcp.scope

  lifecycle {
    prevent_destroy = true
  }
}

resource "auth0_role_permission" "mcp_supervised_curate" {
  role_id                    = auth0_role.mcp_supervised_curator.id
  resource_server_identifier = auth0_resource_server.mcp.identifier
  permission                 = auth0_resource_server_scope.mcp_curate.scope

  depends_on = [auth0_role_permission.mcp_supervised_use_mcp]

  lifecycle {
    prevent_destroy = true
  }
}

resource "auth0_role_permission" "mcp_supervised_curate_supervised" {
  role_id                    = auth0_role.mcp_supervised_curator.id
  resource_server_identifier = auth0_resource_server.mcp.identifier
  permission                 = auth0_resource_server_scope.mcp_curate_supervised.scope

  depends_on = [auth0_role_permission.mcp_supervised_curate]

  lifecycle {
    prevent_destroy = true
  }
}

# STAGING ONLY: the same permissions on the api-preview MCP API, held by the same role.

resource "auth0_resource_server_scope" "preview_host_curate" {
  count = local.preview_host_count

  resource_server_identifier = auth0_resource_server.mcp_preview_host[0].identifier
  scope                      = local.curate_permission
  description                = "A curator may use the curation MCP tools on api-preview"

  depends_on = [auth0_resource_server_scope.preview_host_admin]

  lifecycle {
    prevent_destroy = true
  }
}

resource "auth0_resource_server_scope" "preview_host_curate_supervised" {
  count = local.preview_host_count

  resource_server_identifier = auth0_resource_server.mcp_preview_host[0].identifier
  scope                      = local.supervised_permission
  description                = "The curator's work on api-preview is reviewed by a supervisor"

  depends_on = [auth0_resource_server_scope.preview_host_curate]

  lifecycle {
    prevent_destroy = true
  }
}

resource "auth0_role_permission" "preview_host_supervised_use_mcp" {
  count = local.preview_host_count

  role_id                    = auth0_role.mcp_supervised_curator.id
  resource_server_identifier = auth0_resource_server.mcp_preview_host[0].identifier
  permission                 = auth0_resource_server_scope.preview_host_use_mcp[0].scope

  depends_on = [auth0_role_permission.mcp_supervised_curate_supervised]

  lifecycle {
    prevent_destroy = true
  }
}

resource "auth0_role_permission" "preview_host_supervised_curate" {
  count = local.preview_host_count

  role_id                    = auth0_role.mcp_supervised_curator.id
  resource_server_identifier = auth0_resource_server.mcp_preview_host[0].identifier
  permission                 = auth0_resource_server_scope.preview_host_curate[0].scope

  depends_on = [auth0_role_permission.preview_host_supervised_use_mcp]

  lifecycle {
    prevent_destroy = true
  }
}

resource "auth0_role_permission" "preview_host_supervised_curate_supervised" {
  count = local.preview_host_count

  role_id                    = auth0_role.mcp_supervised_curator.id
  resource_server_identifier = auth0_resource_server.mcp_preview_host[0].identifier
  permission                 = auth0_resource_server_scope.preview_host_curate_supervised[0].scope

  depends_on = [auth0_role_permission.preview_host_supervised_curate]

  lifecycle {
    prevent_destroy = true
  }
}

# Token lifetime is not set here: it is inherited from the Api resource server (Auth0 default), as for the
# search-index writer.
resource "auth0_client" "mcp_read" {
  name            = var.client_name
  description     = "MCP read tools (POST /mcp), read:mcp only. Terraform: cultpodcasts/Api#359"
  app_type        = "non_interactive"
  grant_types     = ["client_credentials"]
  is_first_party  = true
  oidc_conformant = true

  lifecycle {
    prevent_destroy = true
  }
}

# Auth0 generates the secret. It is held only in this workspace's state (HCP, sensitive).
resource "auth0_client_credentials" "mcp_read" {
  client_id             = auth0_client.mcp_read.client_id
  authentication_method = "client_secret_post"

  lifecycle {
    prevent_destroy = true
  }
}

# Least privilege: this grant is the ONLY thing that puts a permission in the client's
# client_credentials tokens, and it names exactly one.
resource "auth0_client_grant" "mcp_read" {
  client_id    = auth0_client.mcp_read.client_id
  audience     = var.api_identifier
  subject_type = "client"
  scopes       = [auth0_resource_server_scope.read_mcp.scope]

  lifecycle {
    prevent_destroy = true
  }
}
