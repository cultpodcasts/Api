import { countMcpApplies, findMcpApply, McpAuditFinish, saveMcpAuditCopy } from "./mcpAudit";
import type { McpToolResult } from "./mcpReadTools";

/**
 * A write tool's real change (cultpodcasts/Api#526, decisions of Api#412). Only a tool that declares an
 * {@link McpApply} has one. It runs after mcpDryRun.ts has recorded the call, planned it again through Azure's
 * look-only preview and matched `planHash`:
 *
 * - the values the change replaces are saved in the audit log, and confirmed, before anything is written;
 * - Azure accepts the write only with `write:mcp` and the proof that only this Worker holds (D1);
 * - the answer is a command outcome (ids only), never a record.
 */
export const MCP_WRITE_PERMISSION = "write:mcp";

/** Header carrying the proof that the write came through this Worker (D1). */
export const MCP_WRITE_PROOF_HEADER = "x-mcp-write-proof";
/** Header carrying the audit id, for the record Azure keeps on the changed item. */
export const MCP_AUDIT_ID_HEADER = "x-mcp-audit-id";

/** D9: applies per tool per minute, and per client per hour. */
export const MCP_APPLIES_PER_TOOL_PER_MINUTE = 1;
export const MCP_APPLIES_PER_CLIENT_PER_HOUR = 60;

export type McpApplyChange =
	/** Why Azure would refuse the request. */
	| { refused: string }
	/** The write's body, and the values it replaces (what an undo restores). */
	| { body: Record<string, unknown>; before: unknown[] };

export type McpApply = {
	/** What the plan would change; null when there is nothing to change. */
	change: (plan: unknown) => McpApplyChange | null;
	write: (body: Record<string, unknown>, headers: Record<string, string>) => Promise<Response>;
	/** Allow-list serialiser of the write's answer: counts and ids only. */
	outcome: (body: unknown) => Record<string, unknown>;
	/** How an agent checks, or undoes, the change. */
	followUp: string;
};

export type McpApplyRun = {
	db: D1Database;
	auditId: string;
	tool: string;
	clientId: string;
	planHash: string;
	plan: unknown;
	finish: (outcome: Omit<McpAuditFinish, "durationMs">) => Promise<void>;
};

/** Statuses on which Azure has written nothing. */
const NOTHING_WRITTEN = new Set([400, 401, 403, 404, 409, 429]);

function reply(run: McpApplyRun, status: string, isError: boolean, extra: Record<string, unknown> = {}): McpToolResult {
	const body = { mode: "apply", status, auditId: run.auditId, planHash: run.planHash, ...extra };
	return { content: [{ type: "text", text: JSON.stringify(body) }], isError };
}

/**
 * A `batchId` changes something once. Sent again it answers what was recorded and calls nothing; a batch that did not
 * clearly succeed, or was for another plan, is refused so that it is looked at first. Undefined for a new `batchId`.
 */
export async function replayApply(
	run: Omit<McpApplyRun, "plan">,
	batchId: string
): Promise<McpToolResult | undefined> {
	const earlier = await findMcpApply(run.db, run.tool, run.clientId, batchId, run.auditId);
	if (!earlier) {
		return undefined;
	}
	const message = earlier.status !== "ok"
		? `this batchId was already used and ended "${earlier.status}"; check audit ${earlier.id} before a new batch`
		: earlier.plan_hash !== run.planHash ? "this batchId was already used for another plan" : undefined;
	await run.finish({ status: "refused", planHash: run.planHash, resultSummary: { replayOf: earlier.id } });
	if (message) {
		return { content: [{ type: "text", text: `HTTP 409: ${message}` }], isError: true };
	}
	const recorded = JSON.parse(earlier.result_summary ?? "{}") as { outcome?: unknown };
	// A success without an outcome is a call that had nothing to change.
	return reply({ ...run, plan: undefined }, recorded.outcome === undefined ? "nothing-to-do" : "applied", false, {
		replayed: true, originalAuditId: earlier.id, outcome: recorded.outcome
	});
}

/** Why the call may not apply now (D9), or undefined. */
export async function overApplyCap(db: D1Database, tool: string, clientId: string, auditId: string): Promise<string | undefined> {
	const now = Date.now();
	if (await countMcpApplies(db, "tool", tool, new Date(now - 60_000), auditId) >= MCP_APPLIES_PER_TOOL_PER_MINUTE) {
		return `at most ${MCP_APPLIES_PER_TOOL_PER_MINUTE} apply of this tool per minute; retry after 60 seconds`;
	}
	if (await countMcpApplies(db, "client_id", clientId, new Date(now - 3_600_000), auditId) >= MCP_APPLIES_PER_CLIENT_PER_HOUR) {
		return `at most ${MCP_APPLIES_PER_CLIENT_PER_HOUR} applies per hour; retry after 3600 seconds`;
	}
	return undefined;
}

export async function runMcpApply(apply: McpApply, run: McpApplyRun): Promise<McpToolResult> {
	const change = apply.change(run.plan);
	if (change === null) {
		await run.finish({ status: "ok", planHash: run.planHash, resultSummary: { changed: 0 } });
		return reply(run, "nothing-to-do", false, { plan: run.plan });
	}
	if ("refused" in change) {
		await run.finish({ status: "refused", planHash: run.planHash, resultSummary: { message: "the write would be refused" } });
		return reply(run, "refused", true, { message: change.refused, plan: run.plan });
	}
	const summary = { before: change.before };
	try {
		await saveMcpAuditCopy(run.db, run.auditId, change.before, summary);
	} catch (error) {
		console.error("mcp audit: could not save the copy", error);
		await run.finish({ status: "error", planHash: run.planHash, resultSummary: { message: "copy not saved" } });
		return { content: [{ type: "text", text: "HTTP 503: the copy could not be saved, so nothing was changed" }], isError: true };
	}

	let httpStatus: number | undefined;
	let outcome: Record<string, unknown> = {};
	try {
		const response = await apply.write(change.body, { [MCP_AUDIT_ID_HEADER]: run.auditId });
		httpStatus = response.status;
		try {
			outcome = apply.outcome(await response.json());
		} catch {
			// The status alone says what happened; a body that is not the outcome is never passed on.
		}
	} catch {
		// No answer: the change may or may not have been made.
	}
	const applied = httpStatus === 202;
	const refused = httpStatus !== undefined && NOTHING_WRITTEN.has(httpStatus);
	await run.finish({
		status: applied ? "ok" : refused ? "refused" : "error",
		httpStatus,
		planHash: run.planHash,
		resultSummary: { ...summary, outcome }
	});
	return reply(run, applied ? "applied" : refused ? "refused" : "failed", !applied, {
		outcome,
		downstream: { httpStatus: httpStatus ?? null },
		followUp: applied || !refused ? apply.followUp : undefined
	});
}
