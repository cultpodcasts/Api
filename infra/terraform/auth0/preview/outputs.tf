output "permission" {
  value = module.search_index_writer.permission
}

output "api_identifier" {
  value = module.search_index_writer.api_identifier
}

output "role_id" {
  value = module.search_index_writer.role_id
}

# Not a secret: the writer's client id, for its caller's configuration.
output "client_id" {
  value = module.search_index_writer.client_id
}

# Sensitive (masked in plan/apply/output). Only for delivering the secret to the writer; see
# infra/terraform/README.md, "Where the writer's credentials go".
output "client_secret" {
  value     = module.search_index_writer.client_secret
  sensitive = true
}

# MCP read tools (cultpodcasts/Api#359). Names are prefixed so they never collide with the writer's outputs above.
output "mcp_read_permission" {
  value = module.mcp_read.permission
}

# Not a secret: the MCP read client's id, for its caller's configuration.
output "mcp_read_client_id" {
  value = module.mcp_read.client_id
}

# Sensitive (masked in plan/apply/output). Only for delivering the secret to the MCP caller; see
# infra/terraform/auth0/README.md, "MCP read tools (read:mcp)".
output "mcp_read_client_secret" {
  value     = module.mcp_read.client_secret
  sensitive = true
}

# MCP connector sign-in (cultpodcasts/Api#416). Neither is a secret: the connector is a public PKCE client.
output "mcp_connector_client_id" {
  value = module.mcp_read.connector_client_id
}

output "mcp_identifier" {
  value = module.mcp_read.mcp_identifier
}
