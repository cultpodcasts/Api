/**
 * A claimed proposal, for the Azure Functions only (cultpodcasts/Api#603): when an approver without `curate` approves,
 * the backend gets the proposal id from them and reads what to write from here, so the values cannot come from the
 * approver. Query: it changes nothing.
 *
 * The only credential is a Microsoft Entra app token from the Functions' managed identity carrying `Proposals.Read`,
 * checked on every call. A proposal is readable only while an approval that the backend is to apply holds its claim.
 * `claimedBy` is that approver: the backend must apply it for that caller alone.
 */
import type { Context } from "hono";
import type { Env } from "./Env";
import { authenticateEntraWriter } from "./entraWriterAuth";
import { ENTRA_PROPOSALS_ROLE } from "./entraWriterRoles";
import { LogCollector } from "./LogCollector";
import { CLAIM_READ_MS, GUID, type ProposalRow } from "./proposals";

export const PRIVATE_PROPOSAL_PATH = "/private/proposals/:id";

export async function privateProposal(c: Context<{ Bindings: Env }>): Promise<Response> {
	const log = new LogCollector();
	log.collectRequest(c as any);
	log.add({ route: "privateProposal" });
	c.header("cache-control", "no-store");
	const refuse = (status: 401 | 403 | 405, reason: string) => {
		log.addMessage(`reason=${reason} method=${c.req.method}`);
		log.emitError({ event: "private_proposal.refused", outcome: status === 401 ? "unauthorised" : "forbidden", status });
		return c.json({ error: status === 401 ? "Unauthorised" : status === 403 ? "Forbidden" : "Method not allowed" }, status);
	};

	// Only browsers send Origin, and no browser may call this.
	if (c.req.header("Origin") !== undefined) return refuse(403, "browser");
	const auth = await authenticateEntraWriter(c, ENTRA_PROPOSALS_ROLE);
	// authenticateEntraWriter logs why it refused a token from the tenant.
	if (auth instanceof Response) return refuse(auth.status === 403 ? 403 : 401, "entra_refused");
	// No Entra settings, no token, or a token from anyone else. Auth0 is never tried.
	if (auth !== "accepted") return refuse(401, "not_entra");
	if (c.req.method !== "GET") return refuse(405, "method");

	const id = c.req.param("id") ?? "";
	try {
		const row = GUID.test(id)
			? await c.env.apiDB
				.prepare(
					'SELECT * FROM "proposals" WHERE id = ?1 AND status = \'applying\' AND decided_by IS NOT NULL AND claimed_at >= ?2'
				)
				.bind(id, new Date(Date.now() - CLAIM_READ_MS).toISOString())
				.first<ProposalRow>()
			: null;
		if (!row) {
			log.addMessage("reason=not_claimed");
			log.emit({ event: "private_proposal.not_found", outcome: "success" });
			return c.json({ error: "Proposal not found" }, 404);
		}
		const changes = JSON.parse(row.changes) as Record<string, { before: unknown; after: unknown }>;
		const body = {
			id: row.id,
			type: row.type,
			podcastId: row.parent_id,
			episodeId: row.target_id,
			changes: Object.entries(changes).map(([field, { before, after }]) => ({ field, before, after })),
			submitter: row.submitter,
			supervisors: row.supervisors === null ? null : (JSON.parse(row.supervisors) as string[]),
			claimedBy: row.decided_by,
			claimedAt: row.claimed_at
		};
		log.addMessage(`id=${row.id}`);
		log.emit({ event: "private_proposal.read", outcome: "success" });
		return c.json(body);
	} catch {
		log.emitError({ event: "private_proposal.failed", outcome: "error", status: 503 });
		return c.json({ error: "Proposals are unavailable" }, 503);
	}
}
