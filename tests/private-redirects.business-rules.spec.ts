import { readFileSync } from "node:fs";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/Env";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));

import { resetEntraKeyCache } from "../src/entraToken";
import worker from "../src/index";
import { MAX_REDIRECT_WRITES } from "../src/privateRedirects";
import { parseJsonc } from "./jsonc";
import { testEnv } from "./support/honoRoute";

/**
 * cultpodcasts/RedditPodcastPoster#2193: the website's redirects, for the Azure Functions only. Jon, 27 Dec 2026:
 * "this endpoint must be locked down". Real RS256 keys and the real Worker; only the issuers' key documents are stubbed.
 */
const TENANT = "11111111-1111-1111-1111-111111111111";
const APP = "22222222-2222-2222-2222-222222222222";
const IDENTITY = "33333333-3333-3333-3333-333333333333";
const ENTRA_ISSUER = `https://login.microsoftonline.com/${TENANT}/v2.0`;
const AUTH0_ISSUER = "https://auth.example.com/";
const ROLE = "Redirects.ReadWrite";
const PATH = "/private/redirects";

type Signer = { kid: string; privateKey: CryptoKey; jwk: JsonWebKey & { kid: string } };

async function signer(kid: string): Promise<Signer> {
	const pair = (await crypto.subtle.generateKey(
		{ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
		true,
		["sign", "verify"]
	)) as CryptoKeyPair;
	const jwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey;
	delete jwk.alg;
	return { kid, privateKey: pair.privateKey, jwk: { ...jwk, kid } };
}

const base64url = (value: string | ArrayBuffer): string =>
	Buffer.from(typeof value === "string" ? value : new Uint8Array(value)).toString("base64url");

async function sign(key: Signer, claims: Record<string, unknown>): Promise<string> {
	const data = `${base64url(JSON.stringify({ typ: "JWT", alg: "RS256", kid: key.kid }))}.${base64url(JSON.stringify(claims))}`;
	const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key.privateKey, new TextEncoder().encode(data));
	return `${data}.${base64url(signature)}`;
}

let entraKey: Signer;
let forgedKey: Signer;
let auth0Key: Signer;

beforeAll(async () => {
	[entraKey, forgedKey, auth0Key] = await Promise.all([signer("entra-1"), signer("entra-1"), signer("auth0-1")]);
});

const now = () => Math.floor(Date.now() / 1000);

const entraToken = (overrides: Record<string, unknown> = {}, key: Signer = entraKey) =>
	sign(key, {
		iss: ENTRA_ISSUER,
		aud: APP,
		tid: TENANT,
		azp: IDENTITY,
		sub: "identity-object-id",
		roles: [ROLE],
		iat: now(),
		nbf: now(),
		exp: now() + 3600,
		ver: "2.0",
		...overrides
	});

const auth0Token = (claims: Record<string, unknown>) =>
	sign(auth0Key, {
		iss: AUTH0_ISSUER,
		aud: "https://api.cultpodcasts.com/",
		sub: "someone",
		iat: now(),
		exp: now() + 3600,
		...claims
	});

let logged: string;

beforeEach(() => {
	resetEntraKeyCache();
	logged = "";
	for (const level of ["log", "info", "warn", "error"] as const) {
		vi.spyOn(console, level).mockImplementation((...args) => void (logged += JSON.stringify(args)));
	}
	vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
		const url = String(input instanceof Request ? input.url : input);
		for (const [issuer, key, keys] of [
			[ENTRA_ISSUER, entraKey, "https://entra.test/keys"],
			[AUTH0_ISSUER, auth0Key, `${AUTH0_ISSUER}keys`]
		] as const) {
			if (url === `${issuer.replace(/\/$/, "")}/.well-known/openid-configuration`) {
				return Response.json({ issuer, jwks_uri: keys });
			}
			if (url === keys) return Response.json({ keys: [key.jwk] });
		}
		throw new Error(`unexpected fetch ${url}`);
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

/** A KV namespace that lists in pages and bulk-reads as Workers KV does. */
function kv(entries: [string, string][], pageSize = 1000) {
	const data = new Map(entries);
	const store = {
		list: vi.fn(async ({ cursor }: { cursor?: string } = {}) => {
			const start = Number(cursor ?? 0);
			const keys = [...data.keys()].slice(start, start + pageSize).map((name) => ({ name }));
			const end = start + pageSize;
			return end >= data.size ? { keys, list_complete: true } : { keys, list_complete: false, cursor: String(end) };
		}),
		get: vi.fn(async (keys: string[]) => {
			if (keys.length > 100) throw new Error("too many keys");
			return new Map(keys.map((key) => [key, data.get(key) ?? null]));
		}),
		put: vi.fn(async (key: string, value: string) => void data.set(key, value))
	};
	return { data, store };
}

type Send = {
	method?: string;
	token?: string | null;
	body?: unknown;
	headers?: Record<string, string>;
	env?: Partial<Env>;
	entries?: [string, string][];
	pageSize?: number;
};

async function send({ method = "GET", token, body, headers = {}, env, entries = [["old", "new"]], pageSize }: Send) {
	const { data, store } = kv(entries, pageSize);
	const bearer = token === undefined ? await entraToken() : token;
	const response = await worker.fetch(
		new Request(`https://api.example${PATH}`, {
			method,
			headers: { ...(bearer === null ? {} : { authorization: `Bearer ${bearer}` }), ...headers },
			body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body)
		}),
		testEnv({
			auth0Issuer: AUTH0_ISSUER,
			entraTenantId: TENANT,
			entraAudience: APP,
			entraWriterClientId: IDENTITY,
			redirects: store as unknown as KVNamespace,
			...env
		}),
		{ waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext
	);
	return { response, data, store };
}

const write = { method: "PUT", body: { redirects: [{ key: "Old Name", value: "New Name" }] } };

const untouched = (store: ReturnType<typeof kv>["store"]) => {
	expect(store.list).not.toHaveBeenCalled();
	expect(store.get).not.toHaveBeenCalled();
	expect(store.put).not.toHaveBeenCalled();
};

describe.each<[string, Send, number]>([
	["read", {}, 200],
	["write", write, 202]
])("who may %s the redirects", (_name, call, ok) => {
	const refused: [string, number, () => Promise<Send>][] = [
		["no token", 401, async () => ({ token: null })],
		["a token that is not a JWT", 401, async () => ({ token: "letmein" })],
		["an Auth0 admin's token", 401, async () => ({ token: await auth0Token({ permissions: ["admin", "curate"] }) })],
		["an Auth0 token claiming the role", 401, async () => ({ token: await auth0Token({ roles: [ROLE], permissions: [ROLE], scope: ROLE }) })],
		["an Entra token with no roles", 403, async () => ({ token: await entraToken({ roles: undefined }) })],
		["an Entra token with only the other writer roles", 403, async () => ({ token: await entraToken({ roles: ["SearchIndex.Write", "HeroCuration.Write"] }) })],
		["an Entra token with the role as a scope", 403, async () => ({ token: await entraToken({ roles: [], scp: ROLE }) })],
		["another caller in the tenant, such as a person at a console (azp)", 401, async () => ({ token: await entraToken({ azp: "04b07795-8ddb-461a-bbee-02f9e1bf7b46" }) })],
		["an Entra token for another audience", 401, async () => ({ token: await entraToken({ aud: "99999999-9999-9999-9999-999999999999" }) })],
		["an expired Entra token", 401, async () => ({ token: await entraToken({ exp: now() - 3600 }) })],
		["a token signed with another key", 401, async () => ({ token: await entraToken({}, forgedKey) })],
		["a token from another tenant", 401, async () => ({ token: await entraToken({ iss: "https://login.microsoftonline.com/99999999-9999-9999-9999-999999999999/v2.0" }) })],
		["any token while the Entra settings are missing", 401, async () => ({ env: { entraTenantId: undefined } })],
		["a browser, even with the right token", 403, async () => ({ headers: { origin: "https://cultpodcasts.com" } })]
	];

	it.each(refused)("refuses %s with %i, and logs it", async (_case, status, make) => {
		const { response, store } = await send({ ...call, ...(await make()) });

		expect(response.status).toBe(status);
		untouched(store);
		expect(logged).toContain("redirects.refused");
	});

	it("accepts the Functions' identity with the role", async () => {
		const { response } = await send(call);
		expect(response.status).toBe(ok);
	});
});

describe("what the endpoint does", () => {
	it.each(["POST", "DELETE", "PATCH"])("offers no %s", async (method) => {
		const { response, store } = await send({ method });

		expect(response.status).toBe(405);
		untouched(store);
	});

	it("returns every redirect across pages of keys", async () => {
		const entries = Array.from({ length: 250 }, (_, i) => [`name ${i}`, `new ${i}`] as [string, string]);

		const { response } = await send({ entries, pageSize: 120 });

		const body = (await response.json()) as { redirects: { key: string; value: string }[] };
		expect(body.redirects).toEqual(entries.map(([key, value]) => ({ key, value })));
		expect(response.headers.get("cache-control")).toBe("no-store");
	});

	it.each<[string, (store: ReturnType<typeof kv>["store"]) => unknown]>([
		["the list fails", (store) => store.list.mockRejectedValue(new Error("down"))],
		["a read fails", (store) => store.get.mockRejectedValue(new Error("down"))],
		["a listed key has no value", (store) => store.get.mockResolvedValue(new Map())]
	])("answers 502, never a short list, when %s", async (_name, breakIt) => {
		const { store } = kv([["old", "new"]]);
		breakIt(store);

		const { response } = await send({ env: { redirects: store as unknown as KVNamespace } });

		expect(response.status).toBe(502);
		expect(await response.json()).toEqual({ error: "Redirect store unavailable" });
	});

	it("answers 503 where the store is not bound, as on api-preview", async () => {
		const { response } = await send({ env: { redirects: undefined } });
		expect(response.status).toBe(503);
	});

	it("writes each redirect and returns no body", async () => {
		const { response, data } = await send(write);

		expect(response.status).toBe(202);
		expect(await response.text()).toBe("");
		expect(data.get("Old Name")).toBe("New Name");
		expect(logged).toContain("redirects.written");
	});

	it("answers 502 when a write fails", async () => {
		const { store } = kv([]);
		store.put.mockRejectedValue(new Error("down"));

		const { response } = await send({ ...write, env: { redirects: store as unknown as KVNamespace } });

		expect(response.status).toBe(502);
	});

	const one = (key: unknown, value: unknown = "v") => ({ redirects: [{ key, value }] });

	it.each<[string, unknown]>([
		["not JSON", "nonsense"],
		["without redirects", {}],
		["an empty list", { redirects: [] }],
		["naming one key twice", { redirects: [{ key: "k", value: "a" }, { key: "k", value: "b" }] }],
		["too many", { redirects: Array.from({ length: MAX_REDIRECT_WRITES + 1 }, (_, i) => ({ key: `k${i}`, value: "v" })) }],
		["carrying an extra field", { redirects: [{ key: "k", value: "v", expiration: 1 }] }],
		["an empty key", one("")],
		["a dot key", one("..")],
		["a key over 512 bytes", one("é".repeat(257))],
		["a control character", one("a\nb")],
		["an empty value", one("k", "")],
		["a value that is not text", one("k", 1)],
		["a value too long", one("k", "v".repeat(1025))]
	])("writes nothing when the body is %s", async (_name, body) => {
		const { response, store } = await send({ method: "PUT", body });

		expect(response.status).toBe(400);
		expect(store.put).not.toHaveBeenCalled();
	});
});

describe("where the store is bound", () => {
	type Config = { kv_namespaces?: { binding: string; id: string }[]; env: Record<string, Config> };
	const config = parseJsonc(readFileSync("wrangler.jsonc", "utf8")) as Config;
	const bound = (c: Config) => c.kv_namespaces?.find((n) => n.binding === "redirects")?.id;

	it("is the website's namespace on production, and nothing on api-preview", () => {
		expect(bound(config)).toBe("19eea88f0cb14548bcab925238a68cc4");
		expect(bound(config.env.preview)).toBeUndefined();
	});
});
