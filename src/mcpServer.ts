import { callMcpReadTool, isMcpReadToolName, MCP_PROTOCOL_VERSION, MCP_READ_TOOLS, McpReadToolDispatch } from "./mcpReadTools";
import type { McpToolAudit } from "./mcpAuditedReadTool";
import type { McpToolResult } from "./mcpReadTools";
import { isMcpWriteToolName, MCP_WRITE_TOOLS } from "./mcpWriteTools";
import { isMcpDiscoveryToolName, MCP_DISCOVERY_TOOLS } from "./mcpDiscoveryTools";
import { isMcpProposalToolName, MCP_PROPOSAL_TOOLS } from "./mcpProposalTools";

/**
 * Minimal MCP server over JSON-RPC 2.0 (Streamable HTTP, single JSON responses, no SSE).
 * Supports initialize, ping, tools/list and tools/call. Batches are rejected.
 */

export type McpServerInfo = { name: string; version: string };

type JsonRpcId = string | number | null;

export type McpReply = { status: number; body: unknown };

export const JSON_RPC_ERRORS = {
	parse: -32700,
	invalidRequest: -32600,
	methodNotFound: -32601,
	invalidParams: -32602
} as const;

function rpcError(id: JsonRpcId, code: number, message: string): McpReply {
	return { status: 200, body: { jsonrpc: "2.0", id, error: { code, message } } };
}

function rpcResult(id: JsonRpcId, result: unknown): McpReply {
	return { status: 200, body: { jsonrpc: "2.0", id, result } };
}

export async function handleMcpPayload(
	payload: unknown,
	deps: {
		serverInfo: McpServerInfo;
		dispatch: McpReadToolDispatch;
		audit?: McpToolAudit;
		/** Which tools this caller is offered. All of them when absent. */
		offers?: (name: string) => boolean;
		/** Runs a write tool (a trial run, or an apply where it has one); it keeps its own audit record. */
		write: (name: string, args: unknown) => Promise<McpToolResult>;
		/** Runs a discovery curation tool (mcpDiscoveryTools.ts), which keeps its own audit record. */
		discovery: (name: string, args: unknown) => Promise<McpToolResult>;
		/** Runs a proposal tool (mcpProposalTools.ts), which keeps its own audit record. */
		proposals: (name: string, args: unknown) => Promise<McpToolResult>;
	}
): Promise<McpReply | null> {
	if (Array.isArray(payload)) {
		return rpcError(null, JSON_RPC_ERRORS.invalidRequest, "JSON-RPC batching is not supported.");
	}
	if (payload == null || typeof payload !== "object") {
		return rpcError(null, JSON_RPC_ERRORS.invalidRequest, "Request must be a JSON-RPC object.");
	}
	const message = payload as Record<string, unknown>;
	const rawId = message.id;
	const id: JsonRpcId = typeof rawId === "string" || typeof rawId === "number" ? rawId : null;
	if (message.jsonrpc !== "2.0" || typeof message.method !== "string") {
		return rpcError(id, JSON_RPC_ERRORS.invalidRequest, "Expected jsonrpc \"2.0\" and a method.");
	}
	const isNotification = !Object.prototype.hasOwnProperty.call(message, "id");
	const params = (message.params ?? {}) as Record<string, unknown>;

	if (isNotification) {
		// Notifications such as notifications/initialized get no JSON-RPC response.
		return null;
	}

	switch (message.method) {
		case "initialize":
			return rpcResult(id, {
				protocolVersion: MCP_PROTOCOL_VERSION,
				capabilities: { tools: {} },
				serverInfo: deps.serverInfo
			});
		case "ping":
			return rpcResult(id, {});
		case "tools/list":
			return rpcResult(id, {
				tools: [...MCP_READ_TOOLS, ...MCP_WRITE_TOOLS, ...MCP_DISCOVERY_TOOLS, ...MCP_PROPOSAL_TOOLS].filter((tool) => deps.offers?.(tool.name) ?? true)
			});
		case "tools/call": {
			const name = params.name;
			if (typeof name !== "string" || !(isMcpReadToolName(name) || isMcpWriteToolName(name) || isMcpDiscoveryToolName(name) || isMcpProposalToolName(name)) ||
				deps.offers?.(name) === false) {
				return rpcError(id, JSON_RPC_ERRORS.invalidParams, `Unknown tool: ${String(name)}`);
			}
			const args = params.arguments ?? {};
			if (isMcpWriteToolName(name)) {
				return rpcResult(id, await deps.write(name, args));
			}
			if (isMcpDiscoveryToolName(name)) {
				return rpcResult(id, await deps.discovery(name, args));
			}
			if (isMcpProposalToolName(name)) {
				return rpcResult(id, await deps.proposals(name, args));
			}
			const run = (dispatch: McpReadToolDispatch) => callMcpReadTool(name, args, dispatch);
			const result = deps.audit ? await deps.audit(name, args, deps.dispatch, run) : await run(deps.dispatch);
			return rpcResult(id, result);
		}
		default:
			return rpcError(id, JSON_RPC_ERRORS.methodNotFound, `Method not found: ${message.method}`);
	}
}
