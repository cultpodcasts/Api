# Auth0 read access for the Api MCP read tools (cultpodcasts/Api#359). See ../../modules/auth0-mcp-read.
module "mcp_read" {
  source = "../../modules/auth0-mcp-read"

  api_identifier = var.api_identifier

  # STAGING only: api-preview's own MCP API (Api#416). Must equal auth0McpAudience under env.preview in wrangler.jsonc.
  preview_host_mcp_identifier = "https://api-preview.cultpodcasts.com/mcp"

  # Both modules add a scope to the same Auth0 API: serialise the writes so the first apply cannot race.
  depends_on = [module.search_index_writer]
}
