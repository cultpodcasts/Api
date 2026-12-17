/**
 * Cloudflare D1 REST transport for the live ranking proof (Api#394). Read-only by construction:
 * it re-checks every statement with {@link assertReadOnlySql}, and only ever POSTs to the
 * database's `/query` endpoint with one statement and its bound parameters.
 *
 * Credentials come from the environment (`CLOUDFLARE_API_TOKEN`, never written or logged). Use a
 * token that can only read the search database (D1 read), so the token, not just this code, is
 * read-only.
 */
import { assertReadOnlySql, type D1Transport } from "./read-only-d1";

export type LiveConfig = {
	accountId: string;
	databaseId: string;
	apiToken: string;
	/** Free-text label recorded in the report (Worker version id under test, from `cf workers deployments list --worker search`). */
	workerVersion: string;
	/** Optional cap on film cases, for a quick first run. */
	filmLimit: number | null;
};

export type LiveConfigResult = { ok: true; config: LiveConfig } | { ok: false; message: string };

/**
 * Opt-in gate. All of: `SEARCH_RANKING_LIVE=1`, `SEARCH_LIVE_CONFIRM` equal to the database id
 * (so a stray env cannot run it), and the three Cloudflare values. Pure, so it is unit tested.
 */
export function liveConfigFromEnv(env: Record<string, string | undefined>): LiveConfigResult {
	if (env.SEARCH_RANKING_LIVE !== "1") return { ok: false, message: "SEARCH_RANKING_LIVE=1 is not set; the live mode is opt-in." };
	const accountId = env.CLOUDFLARE_ACCOUNT_ID?.trim();
	const databaseId = env.SEARCH_LIVE_D1_ID?.trim();
	const apiToken = env.CLOUDFLARE_API_TOKEN?.trim();
	const missing = [!accountId && "CLOUDFLARE_ACCOUNT_ID", !databaseId && "SEARCH_LIVE_D1_ID", !apiToken && "CLOUDFLARE_API_TOKEN"].filter(Boolean);
	if (missing.length) return { ok: false, message: `Missing environment: ${missing.join(", ")}.` };
	if (env.SEARCH_LIVE_CONFIRM?.trim().toLowerCase() !== databaseId!.toLowerCase()) {
		return { ok: false, message: `Set SEARCH_LIVE_CONFIRM=${databaseId} to confirm the (read-only) run against that database.` };
	}
	const limit = env.SEARCH_LIVE_FILM_LIMIT ? Number(env.SEARCH_LIVE_FILM_LIMIT) : null;
	if (limit !== null && (!Number.isInteger(limit) || limit < 1)) return { ok: false, message: "SEARCH_LIVE_FILM_LIMIT must be a positive integer." };
	return {
		ok: true,
		config: { accountId: accountId!, databaseId: databaseId!, apiToken: apiToken!, workerVersion: env.SEARCH_LIVE_WORKER_VERSION?.trim() || "unrecorded", filmLimit: limit }
	};
}

export function restTransport(config: Pick<LiveConfig, "accountId" | "databaseId" | "apiToken">, fetchImpl: typeof fetch = fetch): D1Transport {
	const url = `https://api.cloudflare.com/client/v4/accounts/${config.accountId}/d1/database/${config.databaseId}/query`;
	return async (sql, params) => {
		assertReadOnlySql(sql);
		await new Promise((r) => setTimeout(r, 150)); // polite: sequential and spaced
		const resp = await fetchImpl(url, {
			method: "POST",
			headers: { "content-type": "application/json", authorization: `Bearer ${config.apiToken}` },
			body: JSON.stringify({ sql, params })
		});
		const json = (await resp.json().catch(() => null)) as { success?: boolean; errors?: { message?: string }[]; result?: { results?: Record<string, unknown>[]; meta?: Record<string, unknown> }[] } | null;
		if (!resp.ok || !json?.success || !json.result?.[0]) {
			throw new Error(`D1 REST query failed (${resp.status}): ${json?.errors?.map((e) => e.message).join("; ") ?? "no body"}`);
		}
		return { results: json.result[0].results ?? [], meta: json.result[0].meta };
	};
}
