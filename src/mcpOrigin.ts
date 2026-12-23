/**
 * MCP Streamable HTTP Origin validation (cultpodcasts/Api#364). The spec requires servers to validate
 * `Origin` and answer 403 when it is present and invalid. The callers are non-browser clients (the M2M
 * client, and the connector sign-in of Api#416), expected to send no `Origin`, so no origin is valid:
 * any request that carries the header is refused. Unverified for the Claude and Cursor connectors until
 * the staging connect test (docs/mcp-connector-signin.md).
 */
export function mcpOriginAllowed(origin: string | null | undefined): boolean {
	return origin === undefined || origin === null;
}
