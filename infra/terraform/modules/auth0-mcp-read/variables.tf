variable "api_identifier" {
  description = "Identifier (audience) of the EXISTING Auth0 API the Api Worker verifies tokens for (its auth0Audience). Terraform adds a permission to it; it does not own the API."
  type        = string

  validation {
    condition     = can(regex("^https://", var.api_identifier))
    error_message = "api_identifier must be the API's https:// identifier, e.g. https://api.cultpodcasts.com/."
  }
}

variable "client_name" {
  description = "Name of the MCP read tools' M2M application in this tenant."
  type        = string
  default     = "mcp-read-tools"
}

variable "mcp_identifier" {
  description = "Override ONLY if the Worker's auth0McpAudience is set. Default (null): derived from api_identifier as \"<api_identifier without trailing slash>/mcp\", exactly what the Worker's mcpAudience() derives from auth0Audience, so TF_VAR_api_identifier cannot desync Terraform and Worker. Must equal the `resource` in the Worker's protected-resource metadata."
  type        = string
  default     = null

  validation {
    condition     = var.mcp_identifier == null || can(regex("^https://.+/mcp$", var.mcp_identifier))
    error_message = "mcp_identifier, when set, must be the MCP resource's https:// URI ending in /mcp, e.g. https://api.cultpodcasts.com/mcp."
  }
}

variable "preview_host_mcp_identifier" {
  description = "STAGING root only: the api-preview Worker's MCP URI (its auth0McpAudience in wrangler.jsonc). Creates a second MCP API for it. Null (production): nothing is created."
  type        = string
  default     = null

  validation {
    condition     = var.preview_host_mcp_identifier == null || can(regex("^https://api-preview\\..+/mcp$", var.preview_host_mcp_identifier))
    error_message = "preview_host_mcp_identifier, when set, must be the api-preview MCP URI, e.g. https://api-preview.cultpodcasts.com/mcp."
  }
}

variable "mcp_connector_client_name" {
  description = "Name of the fixed pre-registered connector application (Claude and Cursor) in this tenant."
  type        = string
  default     = "mcp-connector"
}

variable "mcp_connector_callbacks" {
  description = <<-EOT
    Allowed callback URLs of the one connector client (Api#416; sources and status in docs/mcp-connector-signin.md).
    - https://claude.ai/api/mcp/auth_callback: VERIFIED, Claude's hosted apps (claude.ai, Desktop, mobile, Cowork), Claude docs "Authentication for connectors".
    - http://localhost:8787/callback: UNVERIFIED for Cursor, desktop; from the page cursor.com/docs/mcp 308-redirects to (docs.grok.com, Grok Build Agents Window).
    - https://www.cursor.com/agents/mcp/oauth/callback: UNVERIFIED for Cursor, web and cloud agents; same page.
    - cursor://anysphere.cursor-mcp/oauth/callback: UNVERIFIED, older Cursor builds; third-party guide (Splunk), not Cursor docs.
    Claude Code is NOT covered: it uses an ephemeral loopback port and a Client ID Metadata Document, which Auth0 cannot match exactly.
  EOT
  type        = list(string)
  default = [
    "https://claude.ai/api/mcp/auth_callback",
    "http://localhost:8787/callback",
    "https://www.cursor.com/agents/mcp/oauth/callback",
    "cursor://anysphere.cursor-mcp/oauth/callback"
  ]

  validation {
    condition     = length(var.mcp_connector_callbacks) > 0 && alltrue([for u in var.mcp_connector_callbacks : !can(regex("\\*", u))])
    error_message = "mcp_connector_callbacks must be a non-empty list of exact URLs (no wildcards)."
  }
}

variable "mcp_supervised_agent_callbacks" {
  description = "Extra callback URLs for the agent that signs in as a supervised curator (Api#549). Copy the exact value from the agent's first connect attempt; empty until then."
  type        = list(string)
  default     = []

  validation {
    condition     = alltrue([for u in var.mcp_supervised_agent_callbacks : !can(regex("\\*", u))])
    error_message = "mcp_supervised_agent_callbacks must be exact URLs (no wildcards)."
  }
}
