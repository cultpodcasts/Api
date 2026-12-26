import { Auth0ActionContext } from "./Auth0ActionContext";
import { Endpoint } from "./Endpoint";
import { proxyToAzure } from "./proxyToAzure";
import { mcpReadRouteRefusal } from "./searchLookups";

/**
 * Read routes behind the `get_newsshow`, `get_film` and `get_tv_show` MCP tools (cultpodcasts/Api#498, slice of
 * #412 D3). They proxy the Azure GET with the caller's own token (Azure must also accept the MCP callers there).
 * Same gate as the other MCP read routes. Azure's 500 bodies are never relayed.
 */
function mcpRecordRead(endpoint: Endpoint, logName: string) {
	return async (c: Auth0ActionContext): Promise<Response> => {
		c.header("Cache-Control", "no-store");
		const refused = await mcpReadRouteRefusal(c);
		if (refused) return refused;
		const identifier = c.req.param("identifier") ?? "";
		// A dot segment would resolve to another Azure route.
		if (identifier === "" || identifier === "." || identifier === "..") {
			return c.json({ error: "Not found" }, 404);
		}
		// No `permission`: the MCP gate above is the permission check; Azure checks the forwarded token again.
		return proxyToAzure(c, {
			endpoint,
			method: "GET",
			pathSuffix: `/${encodeURIComponent(identifier)}`,
			successStatuses: [200],
			forwardStatuses: [401, 403, 404, 409],
			logName
		});
	};
}

export const getMcpNewsShow = mcpRecordRead(Endpoint.newsShow, "mcp-newsshow-get");
export const getMcpFilm = mcpRecordRead(Endpoint.film, "mcp-film-get");
export const getMcpTvShow = mcpRecordRead(Endpoint.tvShow, "mcp-tvshow-get");
