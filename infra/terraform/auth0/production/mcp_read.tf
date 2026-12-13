# Auth0 read access for the Api MCP read tools (cultpodcasts/Api#359). See ../../modules/auth0-mcp-read.
module "mcp_read" {
  source = "../../modules/auth0-mcp-read"

  api_identifier = var.api_identifier
}
