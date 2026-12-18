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

# --- Connector sign-in (cultpodcasts/Api#416): a person's token carrying use:mcp may call /mcp. ---
# Deliberately NOT here until Jon answers the open questions on Api#416: the Auth0 application the connector
# signs in with (fixed pre-registered client with Claude's callback URL vs tenant-wide Dynamic Client
# Registration, which is a tenant security setting), any role assignment (who may connect), and whether the
# M2M client above is kept. The role below is assigned to nobody.
resource "auth0_resource_server_scope" "use_mcp" {
  resource_server_identifier = var.api_identifier
  scope                      = local.use_permission
  description                = "A person may use the read-only MCP tools on the Api Worker via the connector sign-in (POST /mcp, cultpodcasts/Api#416)"

  # Same API as read:mcp: serialise the scope writes.
  depends_on = [auth0_resource_server_scope.read_mcp]

  lifecycle {
    prevent_destroy = true
  }
}

resource "auth0_role" "mcp_connector" {
  name        = "MCP Connector"
  description = "Holds use:mcp: a person may sign in to the Api MCP connector (read-only tools). Managed by Terraform (cultpodcasts/Api infra/terraform/modules/auth0-mcp-read). Assigned by hand; not assigned by Terraform."

  lifecycle {
    prevent_destroy = true
  }
}

resource "auth0_role_permission" "mcp_connector_use_mcp" {
  role_id                    = auth0_role.mcp_connector.id
  resource_server_identifier = var.api_identifier
  permission                 = auth0_resource_server_scope.use_mcp.scope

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
