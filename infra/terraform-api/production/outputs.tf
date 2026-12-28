# For the mcpAuditDB binding in wrangler.jsonc. Not a secret.
output "mcp_audit_database_id" {
  value = cloudflare_d1_database.mcp_audit.id
}
