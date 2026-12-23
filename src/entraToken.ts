/**
 * Verifies Microsoft Entra ID v2 app-only tokens from the Azure Functions' managed identity
 * (cultpodcasts/RedditPodcastPoster#1918, docs/entra-machine-writers.md).
 *
 * Separate from the Auth0 path on purpose: only the machine writer routes call this
 * (entraWriterAuth.ts). Nothing here logs; a token never leaves this module.
 */
import { decodeJwt, getJwks, parseJwt, type DecodedJwt } from "@cfworker/jwt";
import type { Env } from "./Env";

export type EntraConfig = { tenantId: string; audience: string; writerClientId: string };

/** Null (Entra acceptance off) unless all three Worker vars are set. All three are GUIDs. */
export function entraConfig(
	env: Pick<Env, "entraTenantId" | "entraAudience" | "entraWriterClientId">
): EntraConfig | null {
	const tenantId = env.entraTenantId?.trim().toLowerCase();
	const audience = env.entraAudience?.trim().toLowerCase();
	const writerClientId = env.entraWriterClientId?.trim().toLowerCase();
	return tenantId && audience && writerClientId ? { tenantId, audience, writerClientId } : null;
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

type KeyCache = { keys: Map<string, CryptoKey>; fetchedAt: number; attemptedAt: number };
const caches = new Map<string, KeyCache>();

export function resetEntraKeyCache(): void {
	caches.clear();
}

async function fetchKeys(issuer: string): Promise<Map<string, CryptoKey>> {
	const jwks = await getJwks(issuer);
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
		const keys = await fetchKeys(issuer);
		caches.set(issuer, { keys, fetchedAt: Date.now(), attemptedAt: Date.now() });
		return keys.get(kid) ?? null;
	} catch (e) {
		if (!cache) throw e;
		cache.attemptedAt = Date.now();
		return known ?? null;
	}
}

export type EntraVerification =
	| { ok: true; roles: string[] }
	| { ok: false; reason: "invalid_token" | "keys_unavailable" | "tid" | "azp" };

/**
 * Valid only when signed by the tenant's keys with `iss` = the tenant's v2.0 issuer, `aud` = the app's
 * client id, `tid` = the tenant and `azp` = the managed identity's client id. Never throws.
 */
export async function verifyEntraToken(token: string, config: EntraConfig): Promise<EntraVerification> {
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
		if (claims.azp !== config.writerClientId) return { ok: false, reason: "azp" };
		const roles = Array.isArray(claims.roles) ? claims.roles.filter((r): r is string => typeof r === "string") : [];
		return { ok: true, roles };
	} catch {
		return { ok: false, reason: "invalid_token" };
	}
}
