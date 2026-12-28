# The API's own Terraform stack, production (cultpodcasts/Api#559). Separate from the search stacks under
# ../../terraform: its own HCP workspace and workflow (.github/workflows/api-stack.yml). See ../README.md.

# The MCP audit log of the production `api` Worker, bound there as mcpAuditDB; its schema is migrations-mcp-audit/,
# applied by the api deploy. api-preview binds no audit database, so there is no preview root.
resource "cloudflare_d1_database" "mcp_audit" {
  account_id            = var.cloudflare_account_id
  name                  = "cultpodcasts-mcp-audit"
  primary_location_hint = "weur"

  read_replication = {
    mode = "disabled"
  }

  lifecycle {
    prevent_destroy = true
    # The API does not return the location hint; without this an import or refresh would plan a replace.
    ignore_changes = [primary_location_hint]
  }
}
