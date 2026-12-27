import { Auth0JwtPayload } from "./Auth0JwtPayload";
import { hasPermission } from "./hasPermission";
import { MCP_WRITE_PERMISSION, McpApply, overApplyCap, replayApply, runMcpApply } from "./mcpApply";
import { canonicalJson, finishMcpAudit, McpAuditCaller, McpDeclaredArgs, redact, sha256Hex, startMcpAudit } from "./mcpAudit";
import { MCP_READ_PERMISSION } from "./mcpReadAccess";
import type { McpToolResult } from "./mcpReadTools";
import { isAuth0M2mPayload } from "./verifyAuth0M2mBearer";

/**
 * Framework for the write tools (cultpodcasts/Api#412). The tools are in mcpWriteTools.ts.
 *
 * - Azure works out the plan on a look-only preview route (D2); the Worker never predicts outcomes.
 * - M2M `read:mcp` only: a person's sign-in never reaches a write tool.
 * - `apply` is refused unless the tool declares one (mcpApply.ts). It then also needs `write:mcp`, the Worker's write
 *   proof, `approvedBy` and the `planHash` of the trial run that was reviewed.
 * - No audit record, no run.
 */
export type McpDryRunRequest = {
	/** What will be previewed, already validated. It is covered by `planHash`. */
	input: Record<string, unknown>;
	/** How many items the call acts on. */
	items: number;
};

export type McpDryRunTool = {
	name: string;
	/** The tool's own arguments (besides apply, reason and requestedBy); others are refused. */
	declaredArgs: McpDeclaredArgs;
	/** The request to preview, or why the arguments are refused. */
	parse: (args: Record<string, unknown>) => McpDryRunRequest | string;
	/** Calls the Azure look-only preview route. */
	preview: (input: Record<string, unknown>) => Promise<Response>;
	/** Allow-list serialiser: builds the plan from named fields of the preview body, never the body itself. */
	serialise: (body: unknown) => unknown;
	/** The real change. Without it the tool only trials. */
	apply?: McpApply;
};

export type McpDryRunContext = {
	db: D1Database | undefined;
	payload: Auth0JwtPayload;
	caller: McpAuditCaller;
	/** The secret that proves a write came through this Worker. Only Jon sets it; without it nothing is applied. */
	writeProof?: string;
};

const MAX_TEXT = 500;
/** Preview answers that refuse the call, so they are recorded `refused`, not `error`. */
const REFUSED_STATUSES = new Set([401, 403, 429]);

function errorResult(text: string): McpToolResult {
	return { content: [{ type: "text", text }], isError: true };
}

/** The trimmed string, or undefined when it is not a string of 1 to `max` characters. */
export function text(value: unknown, max = MAX_TEXT): string | undefined {
	const trimmed = typeof value === "string" ? value.trim() : "";
	return trimmed.length > 0 && trimmed.length <= max ? trimmed : undefined;
}

/**
 * A tool whose one argument is a list of ids, previewed de-duplicated as `items`. A list over `maxItems` is refused,
 * never truncated.
 */
export function idList(key: string, maxItems: number): Pick<McpDryRunTool, "declaredArgs" | "parse"> {
	return {
		declaredArgs: { [key]: { isId: true } },
		parse: (args) => {
			const given = args[key];
			if (!Array.isArray(given) || given.length === 0 || given.some((item) => !text(item))) {
				return `${key} must be a non-empty array of ids.`;
			}
			const items = [...new Set(given.map((item: string) => item.trim()))];
			return items.length > maxItems
				? `${key} takes at most ${maxItems} per call.`
				: { input: { items }, items: items.length };
		}
	};
}

/** The request to preview, or why the arguments are refused. */
function validate(tool: McpDryRunTool, args: Record<string, unknown>): McpDryRunRequest | string {
	const applying = args.apply === true && tool.apply !== undefined;
	if (args.apply !== undefined && args.apply !== false && !applying) {
		return "apply is not enabled: only trial runs are available.";
	}
	const common = ["apply", "reason", "requestedBy", ...(tool.apply ? ["approvedBy", "planHash", "batchId"] : [])];
	const unknown = Object.keys(args).find((key) =>
		!common.includes(key) && !Object.prototype.hasOwnProperty.call(tool.declaredArgs, key));
	if (unknown !== undefined) {
		return `Unknown argument: ${unknown}`;
	}
	if (applying && !/^[0-9a-f]{64}$/.test(String(args.planHash))) {
		return "planHash must be the planHash of the trial run being applied.";
	}
	if (applying && !/^[\w.:-]{1,64}$/.test(typeof args.batchId === "string" ? args.batchId : "")) {
		return "batchId must be 1 to 64 letters, digits or . : _ - naming this batch.";
	}
	for (const key of ["reason", "requestedBy", ...(applying ? ["approvedBy"] : [])]) {
		if (!text(args[key])) {
			return `${key} must be a string of 1 to ${MAX_TEXT} characters.`;
		}
	}
	return tool.parse(args);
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
			declaredArgs: {
				apply: {}, reason: {}, requestedBy: {},
				...(tool.apply ? { approvedBy: {}, planHash: { type: "string" }, batchId: { type: "string" } } : {}),
				...tool.declaredArgs
			},
			reason: text(args.reason),
			requestedBy: text(args.requestedBy),
			approvedBy: tool.apply ? text(args.approvedBy) : undefined,
			batchId: tool.apply && /^[\w.:-]{1,64}$/.test(text(args.batchId) ?? "") ? text(args.batchId) : undefined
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

	const request = validate(tool, args);
	if (typeof request === "string") {
		await finish({ status: "refused", resultSummary: { message: request.replace(/^(Unknown argument):.*/s, "$1") } });
		return errorResult(request);
	}
	const apply = args.apply === true ? tool.apply : undefined;
	if (apply) {
		if (!hasPermission(payload, MCP_WRITE_PERMISSION)) {
			await finish({ status: "refused", resultSummary: { message: "no write permission" } });
			return errorResult(`HTTP 403: apply needs ${MCP_WRITE_PERMISSION} as well as ${MCP_READ_PERMISSION}`);
		}
		if (!context.writeProof) {
			await finish({ status: "refused", resultSummary: { message: "apply is not configured" } });
			return errorResult("HTTP 503: apply is not configured, so nothing was changed");
		}
		let over: string | undefined;
		try {
			const replayed = await replayApply(
				{ db, auditId, tool: tool.name, clientId: caller.clientId, planHash: String(args.planHash), finish },
				String(args.batchId)
			);
			if (replayed) {
				return replayed;
			}
			over = await overApplyCap(db, tool.name, caller.clientId, auditId);
		} catch (error) {
			console.error("mcp audit: could not check the earlier applies", error);
			await finish({ status: "error" });
			return errorResult("HTTP 503: the audit log is unavailable, so nothing was changed");
		}
		if (over) {
			await finish({ status: "refused", httpStatus: 429, resultSummary: { message: over } });
			return errorResult(`HTTP 429: ${over}`);
		}
	}
	let plan: unknown;
	let httpStatus: number | undefined;
	try {
		const response = await tool.preview(request.input);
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
	const planHash = await sha256Hex(canonicalJson({ tool: tool.name, ...request.input, plan }));
	if (apply) {
		if (planHash !== args.planHash) {
			await finish({ status: "refused", planHash, resultSummary: { message: "stale plan" } });
			return errorResult("HTTP 409: the plan has changed since that trial run; run it again and review it");
		}
		return runMcpApply(apply, { db, auditId, tool: tool.name, clientId: caller.clientId, planHash, plan, finish });
	}
	const counts = { items: request.items };
	await finish({ status: "ok", httpStatus, planHash, resultSummary: counts });
	return {
		content: [{ type: "text", text: JSON.stringify({ mode: "dry-run", status: "planned", plan, planHash, counts, auditId }) }],
		isError: false
	};
}
