/**
 * MCP Streamable HTTP Origin validation (cultpodcasts/Api#364). The spec requires servers to validate
 * `Origin` and answer 403 when it is present and invalid. The only caller is a non-browser M2M client,
 * which sends no `Origin`, so no origin is valid: any request that carries the header is refused.
 */
export function mcpOriginAllowed(origin: string | null | undefined): boolean {
	return origin === undefined || origin === null;
}
