import { AddResponseHeaders } from "./AddResponseHeaders";
import { Auth0ActionContext } from "./Auth0ActionContext";
import { Auth0JwtPayload } from "./Auth0JwtPayload";
import { Endpoint } from "./Endpoint";
import { hasPermission } from "./hasPermission";
import { LogCollector } from "./LogCollector";
import { canonicalJson, sha256Hex } from "./mcpAudit";
import { proxyToAzure } from "./proxyToAzure";
import { readCappedText } from "./readCappedText";
import { isAuth0M2mPayload } from "./verifyAuth0M2mBearer";

/**
 * Agent proposals (cultpodcasts/Api#569), D1 `apiDB` table `proposals` (migrations/0004): a supervised curator asks
 * for changes to an episode, and nothing changes until a person approves. The Worker reads `before` from the backend
 * itself, and at approval reads again: a field that moved meanwhile makes the proposal `stale` and nothing is written.
 * The change is applied through the ordinary episode update with the approver's own token.
 *
 * An approver without `curate` cannot use that update (cultpodcasts/Api#603). They send only the proposal id to the
 * backend, which reads the claimed proposal back from here with the Functions' managed identity
 * (privateProposals.ts), applies the same rule again and writes exactly the proposed values.
 */

export const PROPOSAL_FIELDS = ["title", "description", "subjects", "searchTerms", "ignored", "removed"] as const;
export type ProposalField = (typeof PROPOSAL_FIELDS)[number];
export type ProposalValue = string | boolean | string[];
export type ProposalValues = Partial<Record<ProposalField, ProposalValue>>;
type ProposalChanges = Partial<Record<ProposalField, { before: ProposalValue; after: ProposalValue }>>;

export const MAX_ITEMS_PER_SUBMIT = 20;
export const MAX_PENDING_PROPOSALS = 100;
export const MAX_PROPOSAL_BODY_BYTES = 256 * 1024;
/** A claim older than this is a request that died part-way, so the proposal may be decided again. */
export const CLAIM_TIMEOUT_MS = 5 * 60 * 1000;
/**
 * How long the backend may read a claimed proposal. It reads at once, inside the approval request; kept well under
 * {@link CLAIM_TIMEOUT_MS} so that nothing is applied from a claim another decision may already have replaced.
 */
export const CLAIM_READ_MS = 2 * 60 * 1000;
const HISTORY_LIMIT = 100;
const SUPERVISORS_CLAIM = "https://api.cultpodcasts.com/supervisors";
export const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const logName = "secure-proposals-endpoint";

export type ProposalRow = {
	id: string;
	type: string;
	parent_id: string;
	target_id: string;
	parent_label: string | null;
	target_label: string | null;
	changes: string;
	applied: string | null;
	current: string | null;
	reason: string;
	submitter: string;
	supervisors: string | null;
	item_hash: string;
	status: string;
	note: string | null;
	created_at: string;
	decided_by: string | null;
	claimed_at: string | null;
	decided_at: string | null;
};
type Row = ProposalRow;

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => value !== null && typeof value === "object" && !Array.isArray(value);
const same = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);

/** The value as it would be stored, or why it is refused. */
function checked(field: ProposalField, value: unknown): { value: ProposalValue } | { error: string } {
	switch (field) {
		case "title":
			return typeof value === "string" && value.trim() && value.length <= 500
				? { value }
				: { error: "title must be 1 to 500 characters" };
		case "description":
			return typeof value === "string" && value.length <= 10_000
				? { value }
				: { error: "description must be at most 10000 characters" };
		case "searchTerms":
			return typeof value === "string" && value.length <= 1000
				? { value: value.trim() }
				: { error: "searchTerms must be at most 1000 characters" };
		case "subjects": {
			if (!Array.isArray(value) || value.length > 30 ||
				!value.every((s) => typeof s === "string" && s.trim() && s.length <= 100)) {
				return { error: "subjects must be at most 30 names" };
			}
			return { value: [...new Set((value as string[]).map((s) => s.trim()))] };
		}
		default:
			return typeof value === "boolean" ? { value } : { error: `${field} must be true or false` };
	}
}

/** Proposed values, allow-listed: used for what an agent suggests and for what an approver edits it to. */
function checkedValues(input: unknown): { values: ProposalValues } | { error: string } {
	if (!isObject(input) || Object.keys(input).length === 0) {
		return { error: "changes must name at least one field" };
	}
	const values: ProposalValues = {};
	for (const [key, raw] of Object.entries(input)) {
		if (!(PROPOSAL_FIELDS as readonly string[]).includes(key)) {
			return { error: `Field not allowed: ${key.slice(0, 40)}. Allowed: ${PROPOSAL_FIELDS.join(", ")}` };
		}
		const result = checked(key as ProposalField, raw);
		if ("error" in result) return result;
		values[key as ProposalField] = result.value;
	}
	return { values };
}

/** The proposable fields of a backend episode, and nothing else of it. */
function editFields(episode: Json): Record<ProposalField, ProposalValue> {
	const text = (v: unknown) => (typeof v === "string" ? v : "");
	return {
		title: text(episode.title),
		description: text(episode.description),
		subjects: Array.isArray(episode.subjects) ? episode.subjects.filter((s): s is string => typeof s === "string") : [],
		searchTerms: text(episode.searchTerms),
		ignored: episode.ignored === true,
		removed: episode.removed === true
	};
}

type EpisodeRead =
	| { ok: true; fields: Record<ProposalField, ProposalValue>; title: string; podcastName: string }
	| { ok: false; status: number; error: string };

async function readEpisode(c: Auth0ActionContext, podcastId: string, episodeId: string): Promise<EpisodeRead> {
	const response = await proxyToAzure(c, {
		permission: "curate",
		endpoint: Endpoint.episode,
		method: "GET",
		pathSuffix: `/${encodeURIComponent(podcastId)}/${encodeURIComponent(episodeId)}`,
		successStatuses: [200],
		forwardStatuses: [401, 403, 404],
		logName
	});
	if (response.status === 404) return { ok: false, status: 404, error: "Episode not found" };
	if (response.status === 401 || response.status === 403) {
		return { ok: false, status: response.status, error: "The backend refused the episode read" };
	}
	if (response.status !== 200) return { ok: false, status: 502, error: "The episode could not be read" };
	const episode: unknown = await response.json().catch(() => null);
	// Both backend reads name the kind (RPP#2260); a body without it is refused rather than assumed to be an episode.
	if (!isObject(episode) || typeof episode.title !== "string" || episode.contentKind !== "Episode") {
		return { ok: false, status: 404, error: "Not a podcast episode" };
	}
	return {
		ok: true,
		fields: editFields(episode),
		title: episode.title,
		podcastName: typeof episode.podcastName === "string" ? episode.podcastName : ""
	};
}

function payloadOf(c: Auth0ActionContext): Auth0JwtPayload | null | undefined {
	return c.var.auth0("payload");
}

function denied(c: Auth0ActionContext, message = "Forbidden"): Response {
	return payloadOf(c) ? c.json({ error: message }, 403) : c.json({ error: "Unauthorised" }, 401);
}

function isSubmitter(payload: Auth0JwtPayload | null | undefined): payload is Auth0JwtPayload & { sub: string } {
	return !!payload?.sub && hasPermission(payload, "curate") && hasPermission(payload, "curate:supervised");
}

/** Who may look at all: an approver or a submitter. */
function isViewer(payload: Auth0JwtPayload | null | undefined): payload is Auth0JwtPayload & { sub: string } {
	return !!payload?.sub && ["admin", "supervise", "curate:supervised"].some((p) => hasPermission(payload, p));
}

function supervisorsOf(payload: Auth0JwtPayload): string[] | null {
	const claim = (payload as unknown as Json)[SUPERVISORS_CLAIM];
	return Array.isArray(claim) && claim.length > 0 && claim.every((s) => typeof s === "string") ? (claim as string[]) : null;
}

/**
 * For a person only, and never a supervised curator: an admin; otherwise a supervisor who is not the submitter and,
 * when the submitter's supervisors were named, is one of them.
 */
export function canDecide(
	payload: Auth0JwtPayload | null | undefined,
	proposal: { submitter: string; supervisors: string[] | null }
): boolean {
	if (!payload?.sub || isAuth0M2mPayload(payload) || hasPermission(payload, "curate:supervised")) return false;
	if (hasPermission(payload, "admin")) return true;
	return hasPermission(payload, "supervise") &&
		payload.sub !== proposal.submitter &&
		(proposal.supervisors === null || proposal.supervisors.includes(payload.sub));
}

const parsed = <T>(json: string | null): T | null => (json === null ? null : (JSON.parse(json) as T));
const rule = (row: Row) => ({ submitter: row.submitter, supervisors: parsed<string[]>(row.supervisors) });

function unavailable(c: Auth0ActionContext, event: string): Response {
	const logCollector = new LogCollector();
	logCollector.collectRequest(c);
	logCollector.add({ route: logName });
	logCollector.emitError({ event, outcome: "error" });
	return c.json({ error: "Proposals are unavailable" }, 503);
}

function headers(c: Auth0ActionContext, method: "GET" | "POST") {
	AddResponseHeaders(c, { omitCacheControlHeader: true, methods: [method, "OPTIONS"] });
	c.header("Cache-Control", "no-store");
}

async function jsonBody(c: Auth0ActionContext): Promise<Json | undefined> {
	const text = await readCappedText(c.req.raw, MAX_PROPOSAL_BODY_BYTES);
	if (text === undefined) return undefined;
	if (!text.trim()) return {};
	try {
		const body: unknown = JSON.parse(text);
		return isObject(body) ? body : undefined;
	} catch {
		return undefined;
	}
}

/** `GET /proposals/episode-fields/{podcastId}/{episodeId}`: what a proposal may change, as it is now. */
export async function getProposalEpisodeFields(c: Auth0ActionContext): Promise<Response> {
	headers(c, "GET");
	if (!isSubmitter(payloadOf(c))) return denied(c);
	const podcastId = c.req.param("podcastId") ?? "";
	const episodeId = c.req.param("episodeId") ?? "";
	if (!GUID.test(podcastId) || !GUID.test(episodeId)) return c.json({ error: "Ids must be GUIDs" }, 400);
	const read = await readEpisode(c, podcastId, episodeId);
	if (!read.ok) return c.json({ error: read.error }, read.status as 404);
	return c.json({ podcastId, episodeId, podcastName: read.podcastName, ...read.fields }, 200);
}

type ItemOutcome = {
	index: number;
	status: "held" | "refused";
	proposalId?: string;
	error?: string;
	/** Earlier pending proposals of this submitter that this one replaced, with every field they had. */
	superseded?: { id: string; fields: string[] }[];
};

async function submitItem(
	c: Auth0ActionContext,
	db: D1Database,
	payload: Auth0JwtPayload & { sub: string },
	key: string,
	index: number,
	item: unknown
): Promise<ItemOutcome> {
	const refuse = (error: string): ItemOutcome => ({ index, status: "refused", error });
	if (!isObject(item)) return refuse("Each item must be an object");
	const podcastId = String(item.podcastId ?? "").toLowerCase();
	const episodeId = String(item.episodeId ?? "").toLowerCase();
	if (!GUID.test(podcastId) || !GUID.test(episodeId)) return refuse("podcastId and episodeId must be GUIDs");
	const reason = typeof item.reason === "string" ? item.reason.trim() : "";
	if (!reason || reason.length > 2000) return refuse("reason must be 1 to 2000 characters");
	const after = checkedValues(item.changes);
	if ("error" in after) return refuse(after.error);
	const hash = await sha256Hex(canonicalJson({ podcastId, episodeId, changes: after.values }));

	const earlier = await db
		.prepare('SELECT id, item_hash FROM "proposals" WHERE submitter = ?1 AND idempotency_key = ?2 AND item_index = ?3')
		.bind(payload.sub, key, index)
		.first<{ id: string; item_hash: string }>();
	if (earlier) {
		return earlier.item_hash === hash
			? { index, status: "held", proposalId: earlier.id }
			: refuse("This idempotencyKey was used for a different item");
	}

	const read = await readEpisode(c, podcastId, episodeId);
	if (!read.ok) return refuse(read.error);
	const changes: ProposalChanges = {};
	for (const [field, value] of Object.entries(after.values) as [ProposalField, ProposalValue][]) {
		if (!same(read.fields[field], value)) changes[field] = { before: read.fields[field], after: value };
	}
	if (Object.keys(changes).length === 0) return refuse("Nothing would change");

	const pending = await db
		.prepare('SELECT id, changes FROM "proposals" WHERE type = \'episode\' AND target_id = ?1 AND submitter = ?2 AND status = \'pending\'')
		.bind(episodeId, payload.sub)
		.all<{ id: string; changes: string }>();
	const replaced = pending.results
		.map((row) => ({ id: row.id, fields: Object.keys(JSON.parse(row.changes)) }))
		.filter((row) => row.fields.some((field) => field in changes));
	const count = await db.prepare('SELECT COUNT(*) AS n FROM "proposals" WHERE status = \'pending\'').first<{ n: number }>();
	if ((count?.n ?? 0) - replaced.length >= MAX_PENDING_PROPOSALS) {
		return refuse(`There are already ${MAX_PENDING_PROPOSALS} proposals waiting; wait for decisions`);
	}

	const id = crypto.randomUUID();
	const now = new Date().toISOString();
	const supervisors = supervisorsOf(payload);
	await db.batch([
		db.prepare(
			'INSERT INTO "proposals" (id, type, parent_id, target_id, parent_label, target_label, changes, reason, submitter, supervisors, ' +
			"idempotency_key, item_index, item_hash, status, created_at) VALUES (?, 'episode', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)"
		).bind(id, podcastId, episodeId, read.podcastName, read.title, JSON.stringify(changes), reason, payload.sub,
			supervisors === null ? null : JSON.stringify(supervisors), key, index, hash, now),
		...replaced.map((row) => db
			.prepare('UPDATE "proposals" SET status = \'superseded\', note = ?1, decided_at = ?2 WHERE id = ?3 AND status = \'pending\'')
			.bind(`Replaced by ${id}`, now, row.id))
	]);
	return { index, status: "held", proposalId: id, ...(replaced.length ? { superseded: replaced } : {}) };
}

/** `POST /proposals`: command. Answers one outcome per item; nothing in the catalogue changes. */
export async function postProposals(c: Auth0ActionContext): Promise<Response> {
	headers(c, "POST");
	const payload = payloadOf(c);
	if (!isSubmitter(payload)) return denied(c, "Proposals are submitted by supervised curators");
	const body = await jsonBody(c);
	const key = typeof body?.idempotencyKey === "string" ? body.idempotencyKey.trim() : "";
	const items = body?.items;
	if (!key || key.length > 100 || !Array.isArray(items) || items.length === 0 || items.length > MAX_ITEMS_PER_SUBMIT) {
		return c.json({ error: `Send { idempotencyKey (1 to 100 characters), items (1 to ${MAX_ITEMS_PER_SUBMIT}) }` }, 400);
	}
	try {
		const results: ItemOutcome[] = [];
		for (const [index, item] of items.entries()) {
			results.push(await submitItem(c, c.env.apiDB, payload, key, index, item));
		}
		return c.json({ results }, 200);
	} catch {
		return unavailable(c, "proposals.submit_failed");
	}
}

function view(row: Row, payload: Auth0JwtPayload) {
	const changes = JSON.parse(row.changes) as ProposalChanges;
	const applied = parsed<ProposalValues>(row.applied);
	const current = parsed<ProposalValues>(row.current);
	return {
		id: row.id,
		type: row.type,
		podcastId: row.parent_id,
		episodeId: row.target_id,
		podcastName: row.parent_label ?? "",
		episodeTitle: row.target_label ?? "",
		changes: (Object.entries(changes) as [ProposalField, { before: ProposalValue; after: ProposalValue }][]).map(
			([field, change]) => ({
				field,
				before: change.before,
				after: change.after,
				...(applied && field in applied ? { applied: applied[field] } : {}),
				...(current && field in current ? { current: current[field] } : {})
			})),
		removesEpisode: changes.removed?.after === true,
		reason: row.reason,
		submitter: row.submitter,
		status: row.status,
		note: row.note ?? undefined,
		createdAt: row.created_at,
		decidedAt: row.decided_at ?? undefined,
		canDecide: (row.status === "pending" || row.status === "applying") && canDecide(payload, rule(row))
	};
}

/**
 * `GET /proposals?status=pending|decided`: an admin sees all, a supervisor those they may decide, a submitter their
 * own. `pendingCount` is how many are waiting for this caller to decide.
 */
export async function getProposals(c: Auth0ActionContext): Promise<Response> {
	headers(c, "GET");
	const payload = payloadOf(c);
	if (!isViewer(payload)) return denied(c);
	const status = c.req.query("status") ?? "pending";
	if (status !== "pending" && status !== "decided") return c.json({ error: "status must be pending or decided" }, 400);
	try {
		const db = c.env.apiDB;
		const visible = (row: Row) => row.submitter === payload.sub || canDecide(payload, rule(row));
		const pending = (await db
			.prepare('SELECT * FROM "proposals" WHERE status IN (\'pending\', \'applying\') ORDER BY created_at')
			.all<Row>()).results;
		const rows = status === "pending" ? pending : (await db
			.prepare(
				'SELECT * FROM "proposals" WHERE status NOT IN (\'pending\', \'applying\') AND (?1 = 1 OR submitter = ?2 OR ?3 = 1) ' +
				"ORDER BY decided_at DESC LIMIT ?4"
			)
			.bind(hasPermission(payload, "admin") ? 1 : 0, payload.sub, hasPermission(payload, "supervise") ? 1 : 0, HISTORY_LIMIT)
			.all<Row>()).results;
		return c.json({
			proposals: rows.filter(visible).map((row) => view(row, payload)),
			pendingCount: pending.filter((row) => canDecide(payload, rule(row))).length
		}, 200);
	} catch {
		return unavailable(c, "proposals.list_failed");
	}
}

type Claimed = { row: Row; claimedAt: string };

/**
 * The proposal, taken by this caller's decision; or the response that says why not. `applier` names the caller on a
 * claim the backend is to apply, and is what makes the proposal readable to it; every other claim leaves it empty.
 */
async function claim(
	c: Auth0ActionContext,
	payload: Auth0JwtPayload & { sub: string },
	applier: string | null = null
): Promise<Claimed | Response> {
	const id = c.req.param("id") ?? "";
	const db = c.env.apiDB;
	const row = await db.prepare('SELECT * FROM "proposals" WHERE id = ?1').bind(id).first<Row>();
	// One answer for "no such proposal" and "not yours to decide".
	if (!row || !canDecide(payload, rule(row))) return c.json({ error: "Proposal not found" }, 404);
	const now = new Date();
	const result = await db
		.prepare(
			'UPDATE "proposals" SET status = \'applying\', claimed_at = ?1, decided_by = ?4 WHERE id = ?2 AND ' +
			"(status = 'pending' OR (status = 'applying' AND claimed_at < ?3))"
		)
		.bind(now.toISOString(), id, new Date(now.getTime() - CLAIM_TIMEOUT_MS).toISOString(), applier)
		.run();
	return result.meta.changes === 1
		? { row, claimedAt: now.toISOString() }
		: c.json({ error: "Already decided", status: row.status }, 409);
}

/** Only the caller's own claim: a later one is left alone. */
async function release(db: D1Database, { row, claimedAt }: Claimed): Promise<void> {
	await db
		.prepare(
			'UPDATE "proposals" SET status = \'pending\', claimed_at = NULL, decided_by = NULL ' +
			"WHERE id = ?1 AND status = 'applying' AND claimed_at = ?2"
		)
		.bind(row.id, claimedAt)
		.run();
}

async function decide(
	db: D1Database,
	{ row, claimedAt }: Claimed,
	by: string,
	outcome: { status: "applied" | "rejected" | "stale" | "failed"; applied?: ProposalValues; current?: ProposalValues; note?: string }
): Promise<void> {
	await db
		.prepare(
			'UPDATE "proposals" SET status = ?1, applied = ?2, current = ?3, note = ?4, decided_by = ?5, decided_at = ?6 ' +
			"WHERE id = ?7 AND status = 'applying' AND claimed_at = ?8"
		)
		.bind(outcome.status, outcome.applied ? JSON.stringify(outcome.applied) : null,
			outcome.current ? JSON.stringify(outcome.current) : null, outcome.note ?? null, by, new Date().toISOString(), row.id, claimedAt)
		.run();
}

const UNKNOWN_OUTCOME = "The update may or may not have been written: check the episode";

/** The named fields of `values` that have a proposable type; nothing else of what the backend sent. */
function reported(values: unknown, fields: ProposalField[]): ProposalValues {
	if (!isObject(values)) return {};
	return Object.fromEntries(fields.flatMap((field) => {
		const value = values[field];
		const typed = typeof value === "string" || typeof value === "boolean" ||
			(Array.isArray(value) && value.every((s) => typeof s === "string"));
		return typed ? [[field, value]] : [];
	})) as ProposalValues;
}

/**
 * Approval by an admin or supervisor without `curate` (cultpodcasts/Api#603): the backend gets the proposal id and
 * nothing else, and reads what to write from the claimed proposal, so the approver cannot change the values. Its
 * answers: 202 applied; 409 `{ status: "stale", current }`; 422 refused; 400, 401, 403, 404 or any other 409 mean
 * nothing was written and the proposal goes back to waiting (404 also before the backend has the route).
 */
async function approveThroughBackend(
	c: Auth0ActionContext,
	payload: Auth0JwtPayload & { sub: string },
	body: Json | undefined
): Promise<Response> {
	if (body === undefined) return c.json({ error: "Body must be a JSON object" }, 400);
	if (body.changes !== undefined) return c.json({ error: "Changing proposed values needs curate" }, 403);
	const db = c.env.apiDB;
	const claimed = await claim(c, payload, payload.sub);
	if (claimed instanceof Response) return claimed;
	const changes = JSON.parse(claimed.row.changes) as ProposalChanges;
	const fields = Object.keys(changes) as ProposalField[];
	const applied = Object.fromEntries(fields.map((field) => [field, changes[field]!.after])) as ProposalValues;

	const response = await proxyToAzure(c, {
		permission: ["admin", "supervise"],
		endpoint: Endpoint.proposal,
		method: "POST",
		pathSuffix: `/${encodeURIComponent(claimed.row.id)}/apply`,
		successStatuses: [202],
		forwardStatuses: [400, 401, 403, 404, 409, 422],
		logName
	});
	if (response.status === 202) {
		await decide(db, claimed, payload.sub, { status: "applied", applied });
		return c.newResponse(null, 202);
	}
	if (response.status === 409) {
		const answer: unknown = await response.json().catch(() => null);
		if (isObject(answer) && answer.status === "stale") {
			const current = reported(answer.current, fields);
			await decide(db, claimed, payload.sub, { status: "stale", current });
			return c.json({ status: "stale", current }, 409);
		}
	}
	if ([400, 401, 403, 404, 409].includes(response.status)) {
		await release(db, claimed);
		const error = "The backend did not apply the proposal; it is still waiting";
		if (response.status === 401 || response.status === 403) return c.json({ error }, response.status);
		return response.status === 409 ? c.json({ status: "pending", error }, 409) : c.json({ error }, 502);
	}
	if (response.status === 422) {
		const note = "The update was refused (HTTP 422)";
		await decide(db, claimed, payload.sub, { status: "failed", applied, note });
		return c.json({ status: "failed", error: note }, 422);
	}
	await decide(db, claimed, payload.sub, { status: "failed", applied, note: UNKNOWN_OUTCOME });
	return c.json({ status: "failed", error: UNKNOWN_OUTCOME }, 502);
}

/**
 * `POST /proposals/{id}/approve`, body `{ changes? }` to edit proposed values first. Command: empty 202 once applied.
 * 409 `stale` when a field moved since it was proposed (nothing written), 422 `failed` when the update was refused,
 * 502 when it may or may not have been written. Without `curate`, `changes` is refused and the backend applies it.
 */
export async function postProposalApprove(c: Auth0ActionContext): Promise<Response> {
	headers(c, "POST");
	const payload = payloadOf(c);
	if (!isViewer(payload)) return denied(c);
	const body = await jsonBody(c);
	if (!hasPermission(payload, "curate")) {
		try {
			return await approveThroughBackend(c, payload, body);
		} catch {
			return unavailable(c, "proposals.approve_failed");
		}
	}
	const edits = body === undefined ? undefined : body.changes === undefined ? { values: {} } : checkedValues(body.changes);
	if (!edits || "error" in edits) return c.json({ error: edits?.error ?? "Body must be a JSON object" }, 400);
	const db = c.env.apiDB;
	try {
		const claimed = await claim(c, payload);
		if (claimed instanceof Response) return claimed;
		const { row } = claimed;
		const changes = JSON.parse(row.changes) as ProposalChanges;
		const fields = Object.keys(changes) as ProposalField[];
		if (Object.keys(edits.values).some((field) => !(field in changes))) {
			await release(db, claimed);
			return c.json({ error: "Only proposed fields can be edited" }, 400);
		}
		const applied = Object.fromEntries(
			fields.map((field) => [field, edits.values[field] ?? changes[field]!.after])) as ProposalValues;

		const read = await readEpisode(c, row.parent_id, row.target_id);
		if (!read.ok) {
			await release(db, claimed);
			return c.json({ error: read.error }, read.status as 502);
		}
		if (fields.some((field) => !same(read.fields[field], changes[field]!.before))) {
			const current = Object.fromEntries(fields.map((field) => [field, read.fields[field]])) as ProposalValues;
			await decide(db, claimed, payload.sub, { status: "stale", current });
			return c.json({ status: "stale", current }, 409);
		}

		const response = await proxyToAzure(c, {
			permission: "curate",
			endpoint: Endpoint.episode,
			method: "PATCH",
			pathSuffix: `/${encodeURIComponent(row.parent_id)}/${encodeURIComponent(row.target_id)}`,
			body: JSON.stringify(applied),
			successStatuses: [202],
			forwardStatuses: [400, 401, 403, 404, 409],
			logName
		});
		if (response.status === 202) {
			await decide(db, claimed, payload.sub, { status: "applied", applied });
			return c.newResponse(null, 202);
		}
		if (response.status === 401 || response.status === 403) {
			await release(db, claimed);
			return c.json({ error: "The backend refused the update" }, response.status);
		}
		if ([400, 404, 409].includes(response.status)) {
			const note = `The update was refused (HTTP ${response.status})`;
			await decide(db, claimed, payload.sub, { status: "failed", applied, note });
			return c.json({ status: "failed", error: note }, 422);
		}
		const note = UNKNOWN_OUTCOME;
		await decide(db, claimed, payload.sub, { status: "failed", applied, note });
		return c.json({ status: "failed", error: note }, 502);
	} catch {
		return unavailable(c, "proposals.approve_failed");
	}
}

/** `POST /proposals/{id}/reject`, body `{ note? }`. Command: empty 202. */
export async function postProposalReject(c: Auth0ActionContext): Promise<Response> {
	headers(c, "POST");
	const payload = payloadOf(c);
	if (!isViewer(payload)) return denied(c);
	const body = await jsonBody(c);
	if (body === undefined || (body.note !== undefined && (typeof body.note !== "string" || body.note.length > 2000))) {
		return c.json({ error: "Body must be { note? } with at most 2000 characters" }, 400);
	}
	try {
		const claimed = await claim(c, payload);
		if (claimed instanceof Response) return claimed;
		await decide(c.env.apiDB, claimed, payload.sub, { status: "rejected", note: body.note as string | undefined });
		return c.newResponse(null, 202);
	} catch {
		return unavailable(c, "proposals.reject_failed");
	}
}
