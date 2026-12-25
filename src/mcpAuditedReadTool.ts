import { finishMcpAudit, McpAuditCaller, McpAuditStatus, startMcpAudit } from "./mcpAudit";
import { MCP_READ_TOOLS, McpReadToolDispatch, McpToolResult } from "./mcpReadTools";

export type McpToolAudit = (
	name: string,
	args: unknown,
	dispatch: McpReadToolDispatch,
	run: (dispatch: McpReadToolDispatch) => Promise<McpToolResult>
) => Promise<McpToolResult>;

function status(result: McpToolResult, httpStatus: number | undefined): McpAuditStatus {
	if (!result.isError) {
		return "ok";
	}
	return httpStatus === 401 || httpStatus === 403 || httpStatus === 429 ? "refused" : "error";
}

/**
 * Records a read tool call. Reads change nothing, so an unbound or failing audit database is logged and the call is
 * served anyway. (Write tools refuse instead: mcpDryRun.ts.)
 */
export function auditReadTools(db: D1Database | undefined, caller: McpAuditCaller): McpToolAudit {
	return async (name, args, dispatch, run) => {
		if (!db) {
			return run(dispatch);
		}
		const started = Date.now();
		let id: string | undefined;
		try {
			const declaredArgs = MCP_READ_TOOLS.find((tool) => tool.name === name)?.inputSchema.properties;
			id = await startMcpAudit(db, { ...caller, tool: name, mode: "read", args, declaredArgs });
		} catch (error) {
			console.error("mcp audit: could not record the call", error);
		}
		let httpStatus: number | undefined;
		const result = await run(async (path) => {
			const response = await dispatch(path);
			httpStatus = response.status;
			return response;
		});
		if (id) {
			try {
				await finishMcpAudit(db, id, { status: status(result, httpStatus), httpStatus, durationMs: Date.now() - started });
			} catch (error) {
				console.error("mcp audit: could not finish the record", error);
			}
		}
		return result;
	};
}
