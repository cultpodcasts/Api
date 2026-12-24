import { Auth0ActionContext } from "./Auth0ActionContext";
import { recentMcpAudit } from "./mcpAudit";
import { AUDIT_RECENT_MAX_LIMIT } from "./mcpReadTools";
import { mcpReadRouteRefusal } from "./searchLookups";

const DEFAULT_LIMIT = 20;

/** The route behind the `audit_recent` MCP tool (cultpodcasts/Api#412). A query: nothing can edit the log through it. */
export async function mcpAuditRecent(c: Auth0ActionContext): Promise<Response> {
	const refused = await mcpReadRouteRefusal(c);
	if (refused) return refused;
	c.header("Cache-Control", "no-store");
	const given = c.req.query("limit");
	const limit = given === undefined ? DEFAULT_LIMIT : Number(given);
	if (!Number.isInteger(limit) || limit < 1 || limit > AUDIT_RECENT_MAX_LIMIT) {
		return c.json({ error: `limit must be an integer from 1 to ${AUDIT_RECENT_MAX_LIMIT}` }, 400);
	}
	if (!c.env.mcpAuditDB) {
		return c.json({ error: "The audit log is not configured" }, 503);
	}
	try {
		const calls = await recentMcpAudit(c.env.mcpAuditDB, limit);
		return c.json({ calls, count: calls.length });
	} catch (error) {
		console.error("mcp audit: could not read the log", error);
		return c.json({ error: "The audit log is unavailable" }, 503);
	}
}
