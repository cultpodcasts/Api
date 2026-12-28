# Search stack, production (SP-1.11, cultpodcasts/Api#273). See ../../modules/search-stack and
# ../../README.md. Names must match wrangler.search.jsonc (checked by tests).

module "search" {
  source = "../../modules/search-stack"

  account_id    = var.cloudflare_account_id
  database_name = "cultpodcasts-search"
  worker_name   = "search"
}

# The MCP audit log of the production `api` Worker (cultpodcasts/Api#559), bound there as mcpAuditDB; its schema is
# migrations-mcp-audit/, applied by the api deploy. It lives in this stack so the plan guard protects it from delete,
# replace and unexpected create. api-preview binds no audit database.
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
