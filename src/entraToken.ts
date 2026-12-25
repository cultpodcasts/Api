/**
 * Verifies Microsoft Entra ID v2 app-only tokens from the Azure Functions' managed identity
 * (cultpodcasts/RedditPodcastPoster#1918, docs/entra-machine-writers.md).
 *
 * Separate from the Auth0 path on purpose: only the machine writer routes call this
 * (entraWriterAuth.ts). Nothing here logs; a token never leaves this module.
 */
import { decodeJwt, parseJwt, type DecodedJwt } from "@cfworker/jwt";
import type { Env } from "./Env";

/** The delegated scope a person's console token must carry (cultpodcasts/RedditPodcastPoster#2023). */
export const ENTRA_CONSOLE_SCOPE = "access_as_user";

export type EntraConfig = { tenantId: string; audience: string; writerClientId: string; consoleClientId?: string };

/**
 * Null (Entra acceptance off) unless tenant, audience and writer client are all set. `consoleClientId` is
 * optional: without it no person's token is accepted anywhere. All are GUIDs.
 */
export function entraConfig(
	env: Pick<Env, "entraTenantId" | "entraAudience" | "entraWriterClientId" | "entraConsoleClientId">
): EntraConfig | null {
	const tenantId = env.entraTenantId?.trim().toLowerCase();
	const audience = env.entraAudience?.trim().toLowerCase();
	const writerClientId = env.entraWriterClientId?.trim().toLowerCase();
	const consoleClientId = env.entraConsoleClientId?.trim().toLowerCase() || undefined;
	return tenantId && audience && writerClientId ? { tenantId, audience, writerClientId, consoleClientId } : null;
}

export function entraIssuer(tenantId: string): string {
	return `https://login.microsoftonline.com/${tenantId}/v2.0`;
}

/** Unverified routing check: does the token say it comes from the configured tenant? */
export function claimsEntraIssuer(token: string, config: EntraConfig): boolean {
	try {
		return decodeJwt(token).payload?.iss === entraIssuer(config.tenantId);
	} catch {
		return false;
	}
}

/** Keys are re-read after this long, so a withdrawn key stops being trusted. */
export const ENTRA_KEYS_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** Shortest gap between refetches of a cached key set, so made-up `kid`s cannot flood Entra. */
export const ENTRA_KEYS_MIN_REFETCH_MS = 5 * 60 * 1000;
/** Longest one read of the keys (discovery document, then JWKS) may take, and longest a request waits for it. */
export const ENTRA_KEYS_FETCH_TIMEOUT_MS = 5000;

type KeyCache = { keys: Map<string, CryptoKey>; fetchedAt: number; attemptedAt: number };
const caches = new Map<string, KeyCache>();
/** The one read in progress per issuer, shared by every request that needs keys meanwhile. */
const inFlight = new Map<string, Promise<Map<string, CryptoKey>>>();

export function resetEntraKeyCache(): void {
	caches.clear();
	inFlight.clear();
}

async function readJson<T>(url: string, signal: AbortSignal): Promise<T> {
	const response = await fetch(url, { signal });
	if (!response.ok) throw new Error(`${response.status}`);
	return (await response.json()) as T;
}

/** `@cfworker/jwt`'s `getJwks` takes no abort signal, so the two documents are read here. */
async function fetchKeys(issuer: string, signal: AbortSignal): Promise<Map<string, CryptoKey>> {
	const metadata = await readJson<{ jwks_uri: string }>(`${issuer}/.well-known/openid-configuration`, signal);
	const jwks = await readJson<{ keys: JsonWebKey[] }>(metadata.jwks_uri, signal);
	const keys = new Map<string, CryptoKey>();
	for (const jwk of jwks.keys as (JsonWebKey & { kid?: string })[]) {
		if (jwk.kty !== "RSA" || !jwk.kid) continue;
		keys.set(
			jwk.kid,
			await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"])
		);
	}
	if (keys.size === 0) throw new Error("no signing keys");
	return keys;
}

/** `work`, or a rejection after {@link ENTRA_KEYS_FETCH_TIMEOUT_MS}. */
async function withTimeout<T>(work: Promise<T>, onTimeout?: () => void): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		return await Promise.race([
			work,
			new Promise<never>((_resolve, reject) => {
				timer = setTimeout(() => {
					onTimeout?.();
					reject(new Error("timed out"));
				}, ENTRA_KEYS_FETCH_TIMEOUT_MS);
			})
		]);
	} finally {
		clearTimeout(timer);
	}
}

/**
 * Reads the keys, or joins the read already in progress, and caches what it gets. Each waiter keeps
 * its own clock: the Workers runtime can drop the I/O of the request that started a read (a client
 * that went away), and a read that never settles must not be joined for ever.
 */
async function sharedKeys(issuer: string): Promise<Map<string, CryptoKey>> {
	let pending = inFlight.get(issuer);
	if (!pending) {
		const abort = new AbortController();
		pending = withTimeout(fetchKeys(issuer, abort.signal), () => abort.abort()).then(
			(keys) => {
				caches.set(issuer, { keys, fetchedAt: Date.now(), attemptedAt: Date.now() });
				return keys;
			},
			(e) => {
				const cache = caches.get(issuer);
				if (cache) cache.attemptedAt = Date.now();
				throw e;
			}
		);
		inFlight.set(issuer, pending);
	}
	try {
		return await withTimeout(pending);
	} finally {
		if (inFlight.get(issuer) === pending) inFlight.delete(issuer);
	}
}

/**
 * The signing key for this token. `@cfworker/jwt`'s own `getKey` never refetches once it has a key
 * set, so Entra's key rotation would refuse every token until the isolate is recycled. Here an
 * unknown `kid` or an old key set refetches; when the refetch fails, a key already held keeps
 * working. Throws only when there is no key set at all and it cannot be read.
 */
async function resolveEntraKey(decoded: DecodedJwt): Promise<CryptoKey | null> {
	const { alg, kid } = decoded.header;
	if (alg !== "RS256" || typeof kid !== "string" || !kid) return null;
	const issuer = decoded.payload.iss;
	const cache = caches.get(issuer);
	const known = cache?.keys.get(kid);
	const now = Date.now();
	if (cache && known && now - cache.fetchedAt < ENTRA_KEYS_MAX_AGE_MS) return known;
	if (cache && now - cache.attemptedAt < ENTRA_KEYS_MIN_REFETCH_MS) return known ?? null;
	try {
		return (await sharedKeys(issuer)).get(kid) ?? null;
	} catch (e) {
		if (!cache) throw e;
		return known ?? null;
	}
}

export type EntraVerification =
	| { ok: true; roles: string[]; isConsole: boolean }
	| { ok: false; reason: "invalid_token" | "keys_unavailable" | "tid" | "azp" | "scp" };

/**
 * Valid only when signed by the tenant's keys with `iss` = the tenant's v2.0 issuer, `aud` = the app's
 * client id, `tid` = the tenant and `azp` = the managed identity's client id. With `allowConsole`, a
 * person's token from the console client (`azp`) with the `access_as_user` scope is also valid. Never throws.
 */
export async function verifyEntraToken(
	token: string,
	config: EntraConfig,
	{ allowConsole = false } = {}
): Promise<EntraVerification> {
	let keysUnavailable = false;
	try {
		const result = await parseJwt(token, entraIssuer(config.tenantId), config.audience, async (decoded) => {
			try {
				return await resolveEntraKey(decoded);
			} catch {
				keysUnavailable = true;
				return null;
			}
		});
		if (!result.valid) {
			return { ok: false, reason: keysUnavailable ? "keys_unavailable" : "invalid_token" };
		}
		const claims = result.payload as unknown as Record<string, unknown>;
		// `parseJwt` also allows an `aud` array that merely contains the audience; Entra sends a string.
		if (claims.aud !== config.audience) return { ok: false, reason: "invalid_token" };
		if (claims.tid !== config.tenantId) return { ok: false, reason: "tid" };
		const isConsole = claims.azp !== config.writerClientId;
		if (isConsole) {
			if (!allowConsole || !config.consoleClientId || claims.azp !== config.consoleClientId) {
				return { ok: false, reason: "azp" };
			}
			const scopes = typeof claims.scp === "string" ? claims.scp.split(" ") : [];
			if (!scopes.includes(ENTRA_CONSOLE_SCOPE)) return { ok: false, reason: "scp" };
		}
		const roles = Array.isArray(claims.roles) ? claims.roles.filter((r): r is string => typeof r === "string") : [];
		return { ok: true, roles, isConsole };
	} catch {
		return { ok: false, reason: "invalid_token" };
	}
}
