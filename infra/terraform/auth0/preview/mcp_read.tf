# Auth0 read access for the Api MCP read tools (cultpodcasts/Api#359). See ../../modules/auth0-mcp-read.
module "mcp_read" {
  source = "../../modules/auth0-mcp-read"

  api_identifier = var.api_identifier

  # Both modules add a scope to the same Auth0 API: serialise the writes so the first apply cannot race.
  depends_on = [module.search_index_writer]
}
