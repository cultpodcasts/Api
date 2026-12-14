/**
 * Read-only MCP tools (phase 1, cultpodcasts/Api#359).
 *
 * Every tool reads the D1 search index through a read-only Api route (`/search/...`, see
 * searchLookups.ts). The MCP endpoint dispatches a tool call through the Worker's own router with
 * the caller's token, so the same read:mcp gate runs on the MCP endpoint and on the route. The
 * curate-gated Azure proxies are not used by these tools.
 */

export const MCP_PROTOCOL_VERSION = "2025-06-18";

export type McpToolDefinition = {
	name: string;
	description: string;
	inputSchema: {
		type: "object";
		properties: Record<string, { type: "string"; description: string; enum?: readonly string[] }>;
		required: readonly string[];
		additionalProperties: false;
	};
};

export type McpToolResult = {
	content: { type: "text"; text: string }[];
	isError: boolean;
};

export type McpReadToolDispatch = (path: string) => Promise<Response>;

const CATALOGUE_KINDS = ["film", "newsreport"] as const;
const LOOKUP_SERVICES = ["spotify", "apple", "youtube"] as const;

export const MCP_READ_TOOLS: readonly McpToolDefinition[] = [
	{
		name: "lookup_episode_by_service_id",
		description:
			"Look up an episode by its Spotify, Apple or YouTube id. Returns the episode id (`id`), its `kind` and the Apple " +
			"podcast id (`podcastAppleId`, when stored). Read only; needs the read:mcp scope. 404 when no episode has the id; " +
			"409 with `ids` when more than one does.",
		inputSchema: {
			type: "object",
			properties: {
				service: { type: "string", enum: LOOKUP_SERVICES, description: "spotify, apple or youtube." },
				id: { type: "string", description: "The Spotify, Apple or YouTube id." }
			},
			required: ["service", "id"],
			additionalProperties: false
		}
	},
	{
		name: "get_catalogue_item",
		description:
			"Get a film or news report by id from the search index (read only; needs read:mcp). " +
			"TV shows are not in the search index, so kind tvshow is refused.",
		inputSchema: {
			type: "object",
			properties: {
				kind: { type: "string", enum: CATALOGUE_KINDS, description: "film or newsreport." },
				id: { type: "string", description: "The guid of the film or news report." }
			},
			required: ["kind", "id"],
			additionalProperties: false
		}
	},
	{
		name: "get_podcast_episode",
		description:
			"Get a podcast episode by podcast name and episode id from the search index (read only; needs read:mcp). " +
			"The podcast must be given by name (the search index does not hold podcast ids).",
		inputSchema: {
			type: "object",
			properties: {
				podcast: { type: "string", description: "The podcast name (case-insensitive)." },
				episodeId: { type: "string", description: "The episode guid." }
			},
			required: ["podcast", "episodeId"],
			additionalProperties: false
		}
	}
];

export type ReadToolRequest =
	| { ok: true; path: string; expectKind?: string }
	| { ok: false; message: string };

function requiredString(args: Record<string, unknown>, key: string): string | undefined {
	const value = args[key];
	if (typeof value !== "string") {
		return undefined;
	}
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

/** Maps a tool name and its arguments to the read route it uses. Pure: no I/O. */
export function buildReadToolRequest(name: string, args: unknown): ReadToolRequest {
	if (args == null || typeof args !== "object" || Array.isArray(args)) {
		return { ok: false, message: "Arguments must be an object." };
	}
	const input = args as Record<string, unknown>;
	switch (name) {
		case "lookup_episode_by_service_id": {
			const service = input.service;
			const id = requiredString(input, "id");
			if (typeof service !== "string" || !(LOOKUP_SERVICES as readonly string[]).includes(service)) {
				return { ok: false, message: "service must be one of: spotify, apple, youtube." };
			}
			if (!id) {
				return { ok: false, message: "id is required." };
			}
			return { ok: true, path: `/search/lookup/episode/${service}/${encodeURIComponent(id)}` };
		}
		case "get_catalogue_item": {
			const kind = input.kind;
			const id = requiredString(input, "id");
			if (kind === "tvshow") {
				return { ok: false, message: "TV shows are not in the search index, so get_catalogue_item does not serve them yet." };
			}
			if (kind !== "film" && kind !== "newsreport") {
				return { ok: false, message: "kind must be one of: film, newsreport." };
			}
			if (!id) {
				return { ok: false, message: "id is required." };
			}
			return {
				ok: true,
				path: `/search/docs/${encodeURIComponent(id)}`,
				expectKind: kind === "film" ? "Film" : "NewsReport"
			};
		}
		case "get_podcast_episode": {
			const podcast = requiredString(input, "podcast");
			const episodeId = requiredString(input, "episodeId");
			if (!podcast) {
				return { ok: false, message: "podcast is required." };
			}
			if (!episodeId) {
				return { ok: false, message: "episodeId is required." };
			}
			return {
				ok: true,
				path: `/search/docs/${encodeURIComponent(episodeId)}?series=${encodeURIComponent(podcast)}`,
				expectKind: "Episode"
			};
		}
		default:
			return { ok: false, message: `Unknown tool: ${name}` };
	}
}

export function isMcpReadToolName(name: string): boolean {
	return MCP_READ_TOOLS.some((tool) => tool.name === name);
}

function errorResult(text: string): McpToolResult {
	return { content: [{ type: "text", text }], isError: true };
}

/** Runs a read tool through `dispatch` and maps the outcome to an MCP tool result. */
export async function callMcpReadTool(
	name: string,
	args: unknown,
	dispatch: McpReadToolDispatch
): Promise<McpToolResult> {
	const request = buildReadToolRequest(name, args);
	if (!request.ok) {
		return errorResult(request.message);
	}
	let resp: Response;
	let text: string;
	try {
		resp = await dispatch(request.path);
		text = await resp.text();
	} catch {
		return errorResult("HTTP 502: tool dispatch failed");
	}
	if (resp.status < 200 || resp.status >= 300) {
		return errorResult(`HTTP ${resp.status}: ${text}`);
	}
	if (request.expectKind !== undefined) {
		let kind: unknown;
		try {
			kind = (JSON.parse(text) as { contentKind?: unknown }).contentKind;
		} catch {
			return errorResult("HTTP 502: search returned a body that is not JSON");
		}
		if (kind !== request.expectKind) {
			return errorResult(`HTTP 404: no ${request.expectKind} with that id`);
		}
	}
	return { content: [{ type: "text", text }], isError: false };
}
