import { Auth0JwtPayload } from "./Auth0JwtPayload";
import { hasPermission } from "./hasPermission";
import { canonicalJson, finishMcpAudit, McpAuditCaller, redact, sha256Hex, startMcpAudit } from "./mcpAudit";
import { MCP_READ_PERMISSION } from "./mcpReadAccess";
import type { McpToolResult } from "./mcpReadTools";
import { isAuth0M2mPayload } from "./verifyAuth0M2mBearer";

/**
 * Framework for the write tools' trial runs (cultpodcasts/Api#412). No tool uses it yet and none is listed by `/mcp`.
 *
 * - Azure works out the plan on a look-only preview route (D2); the Worker never predicts outcomes.
 * - M2M `read:mcp` only: a person's sign-in never reaches a write tool.
 * - `apply` is always refused here: there is no apply path.
 * - No audit record, no run.
 */
export type McpDryRunTool = {
	name: string;
	/** The argument holding the ids to act on. */
	itemsKey: string;
	/** Per-call cap. A larger request is refused, never truncated. */
	maxItems: number;
	/** Calls the Azure look-only preview route. */
	preview: (items: string[]) => Promise<Response>;
	/** Allow-list serialiser: builds the plan from named fields of the preview body, never the body itself. */
	serialise: (body: unknown) => unknown;
};

export type McpDryRunContext = {
	db: D1Database | undefined;
	payload: Auth0JwtPayload;
	caller: McpAuditCaller;
};

const MAX_TEXT = 500;
/** Preview answers that refuse the call, so they are recorded `refused`, not `error`. */
const REFUSED_STATUSES = new Set([401, 403, 429]);

function errorResult(text: string): McpToolResult {
	return { content: [{ type: "text", text }], isError: true };
}

function text(value: unknown): string | undefined {
	const trimmed = typeof value === "string" ? value.trim() : "";
	return trimmed.length > 0 && trimmed.length <= MAX_TEXT ? trimmed : undefined;
}

/** The de-duplicated items, or why the arguments are refused. */
function validate(tool: McpDryRunTool, args: Record<string, unknown>): string[] | string {
	if (args.apply !== undefined && args.apply !== false) {
		return "apply is not enabled: only trial runs are available.";
	}
	const unknown = Object.keys(args).find((key) => !["apply", "reason", "requestedBy", tool.itemsKey].includes(key));
	if (unknown !== undefined) {
		return `Unknown argument: ${unknown}`;
	}
	for (const key of ["reason", "requestedBy"]) {
		if (!text(args[key])) {
			return `${key} must be a string of 1 to ${MAX_TEXT} characters.`;
		}
	}
	const given = args[tool.itemsKey];
	if (!Array.isArray(given) || given.length === 0 || given.some((item) => !text(item))) {
		return `${tool.itemsKey} must be a non-empty array of ids.`;
	}
	const items = [...new Set(given.map((item: string) => item.trim()))];
	return items.length > tool.maxItems ? `${tool.itemsKey} takes at most ${tool.maxItems} per call.` : items;
}

export async function runMcpDryRun(tool: McpDryRunTool, rawArgs: unknown, context: McpDryRunContext): Promise<McpToolResult> {
	const { db, payload, caller } = context;
	if (!isAuth0M2mPayload(payload) || !hasPermission(payload, MCP_READ_PERMISSION)) {
		return errorResult(`HTTP 403: write tools need an M2M token with ${MCP_READ_PERMISSION}`);
	}
	if (!db) {
		return errorResult("HTTP 503: the audit log is not configured, so write tools are unavailable");
	}
	const args = rawArgs !== null && typeof rawArgs === "object" && !Array.isArray(rawArgs)
		? (rawArgs as Record<string, unknown>)
		: {};
	const started = Date.now();
	let auditId: string;
	try {
		auditId = await startMcpAudit(db, {
			...caller,
			tool: tool.name,
			mode: args.apply === true ? "apply" : "dry-run",
			args,
			declaredArgs: { apply: {}, reason: {}, requestedBy: {}, [tool.itemsKey]: { isId: true } },
			reason: text(args.reason),
			requestedBy: text(args.requestedBy)
		});
	} catch (error) {
		console.error("mcp audit: could not record the call", error);
		return errorResult("HTTP 503: the audit log is unavailable, so nothing was run");
	}
	const finish = async (outcome: Omit<Parameters<typeof finishMcpAudit>[2], "durationMs">) => {
		try {
			await finishMcpAudit(db, auditId, { ...outcome, durationMs: Date.now() - started });
		} catch (error) {
			console.error("mcp audit: could not finish the record", error);
		}
	};

	const items = validate(tool, args);
	if (typeof items === "string") {
		await finish({ status: "refused", resultSummary: { message: items.replace(/^(Unknown argument):.*/s, "$1") } });
		return errorResult(items);
	}
	let plan: unknown;
	let httpStatus: number | undefined;
	try {
		const response = await tool.preview(items);
		httpStatus = response.status;
		if (!response.ok) {
			// Never the downstream body: an error page can carry connection details.
			const refused = REFUSED_STATUSES.has(response.status);
			await finish({ status: refused ? "refused" : "error", httpStatus });
			return errorResult(`HTTP ${httpStatus}: the preview ${refused ? "was refused" : "failed"}`);
		}
		plan = redact(tool.serialise(await response.json()));
	} catch {
		await finish({ status: "error", httpStatus });
		return errorResult("HTTP 502: the preview failed");
	}
	const planHash = await sha256Hex(canonicalJson({ tool: tool.name, items, plan }));
	const counts = { items: items.length };
	await finish({ status: "ok", httpStatus, planHash, resultSummary: counts });
	return {
		content: [{ type: "text", text: JSON.stringify({ mode: "dry-run", status: "planned", plan, planHash, counts, auditId }) }],
		isError: false
	};
}
