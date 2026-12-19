output "permission" {
  description = "The permission POST /mcp requires."
  value       = auth0_resource_server_scope.read_mcp.scope
}

output "use_permission" {
  description = "The permission a person's token needs for POST /mcp (connector sign-in, Api#416)."
  value       = auth0_resource_server_scope.use_mcp.scope
}

output "connector_role_id" {
  value = auth0_role.mcp_connector.id
}

output "role_id" {
  value = auth0_role.mcp_reader.id
}

output "client_id" {
  description = "Client id of the MCP read tools' M2M app (not a secret)."
  value       = auth0_client.mcp_read.client_id
}

output "client_secret" {
  description = "The MCP read tools' client secret. Sensitive: never printed by CI."
  value       = auth0_client_credentials.mcp_read.client_secret
  sensitive   = true
}

output "api_identifier" {
  value = var.api_identifier
}

output "mcp_identifier" {
  description = "The MCP resource's audience (not a secret)."
  value       = auth0_resource_server.mcp.identifier
}

output "connector_client_id" {
  description = "Client id of the fixed connector client (public PKCE client, not a secret): enter it in Claude's connector dialog and in Cursor's auth block."
  value       = auth0_client.mcp_connector.client_id
}
