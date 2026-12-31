import { Auth0ActionContext } from "./Auth0ActionContext";
import { admitsSupervisedRead, mcpReadRouteRefusal } from "./searchLookups";

/**
 * Read route behind the `list_subjects` MCP tool (cultpodcasts/Api#570): the published R2 `subjects` object that
 * `GET /subjects` streams, relayed unchanged, so fields the publisher adds to it need no change here. Same gate as
 * the other MCP read routes; `GET /subjects` itself stays `curate` only.
 */
export async function getMcpSubjects(c: Auth0ActionContext): Promise<Response> {
	c.header("Cache-Control", "no-store");
	const refused = await mcpReadRouteRefusal(c, admitsSupervisedRead(c));
	if (refused) return refused;
	let object: R2ObjectBody | null;
	try {
		object = await c.env.Content.get("subjects");
	} catch {
		return c.json({ error: "The subject list is temporarily unavailable" }, 503);
	}
	if (object === null) {
		return c.json({ error: "Not found" }, 404);
	}
	return c.body(object.body, 200, { "Content-Type": "application/json; charset=utf-8" });
}
