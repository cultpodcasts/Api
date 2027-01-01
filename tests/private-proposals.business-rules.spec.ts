import type { DatabaseSync } from "node:sqlite";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/Env";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));

import { resetEntraKeyCache } from "../src/entraToken";
import worker from "../src/index";
import { CLAIM_READ_MS } from "../src/proposals";
import { testEnv } from "./support/honoRoute";
import { d1, proposalsDatabase } from "./support/proposalsD1";

/**
 * cultpodcasts/Api#603: a claimed proposal, read by the Azure Functions alone. Real RS256 keys and the real Worker;
 * only the issuers' key documents and the backend are stubbed.
 */
const TENANT = "11111111-1111-1111-1111-111111111111";
const APP = "22222222-2222-2222-2222-222222222222";
const IDENTITY = "33333333-3333-3333-3333-333333333333";
const ENTRA_ISSUER = `https://login.microsoftonline.com/${TENANT}/v2.0`;
const AUTH0_ISSUER = "https://auth.example.com/";
const ROLE = "Proposals.Read";
const ID = "4d000000-0000-4000-8000-000000000001";
const PODCAST = "1a000000-0000-4000-8000-000000000001";
const EPISODE = "2b000000-0000-4000-8000-000000000001";
const API = "https://api.cultpodcasts.com";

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
		iss: ENTRA_ISSUER, aud: APP, tid: TENANT, azp: IDENTITY, sub: "identity-object-id", roles: [ROLE],
		iat: now(), nbf: now(), exp: now() + 3600, ver: "2.0", ...overrides
	});

const auth0Token = (claims: Record<string, unknown>) =>
	sign(auth0Key, { iss: AUTH0_ISSUER, aud: `${API}/`, sub: "someone", iat: now(), exp: now() + 3600, ...claims });

let sqlite: DatabaseSync;
let logged: string;
let backend: (url: URL) => Promise<Response>;

const env = (overrides: Partial<Env> = {}) => testEnv({
	auth0Issuer: AUTH0_ISSUER,
	entraTenantId: TENANT,
	entraAudience: APP,
	entraWriterClientId: IDENTITY,
	apiDB: d1(sqlite),
	...overrides
});

const context = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;

beforeEach(() => {
	resetEntraKeyCache();
	sqlite = proposalsDatabase();
	logged = "";
	backend = async (url) => { throw new Error(`unexpected fetch ${url}`); };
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
		return backend(new URL(url));
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function seed({ status = "applying", decidedBy = "auth0|boss" as string | null, claimedAt = new Date().toISOString() as string | null } = {}) {
	sqlite.prepare(
		'INSERT INTO "proposals" (id, type, parent_id, target_id, changes, reason, submitter, supervisors, idempotency_key, item_index, ' +
		"item_hash, status, decided_by, claimed_at, created_at) VALUES (?, 'episode', ?, ?, ?, 'why', 'auth0|agent', ?, 'k', 0, 'h', ?, ?, ?, 'then')"
	).run(ID, PODCAST, EPISODE, JSON.stringify({ title: { before: "Old", after: "New" } }), JSON.stringify(["auth0|boss"]), status, decidedBy, claimedAt);
}

async function read({ token, method = "GET", headers = {}, overrides = {}, id = ID }:
	{ token?: string | null; method?: string; headers?: Record<string, string>; overrides?: Partial<Env>; id?: string } = {}) {
	const bearer = token === undefined ? await entraToken() : token;
	return worker.fetch(new Request(`${API}/private/proposals/${id}`, {
		method, headers: { ...(bearer === null ? {} : { authorization: `Bearer ${bearer}` }), ...headers }
	}), env(overrides), context);
}

const claimedBody = {
	id: ID, type: "episode", podcastId: PODCAST, episodeId: EPISODE,
	changes: [{ field: "title", before: "Old", after: "New" }],
	submitter: "auth0|agent", supervisors: ["auth0|boss"], claimedBy: "auth0|boss"
};

describe("who may read a claimed proposal", () => {
	const refused: [string, number, () => Promise<Parameters<typeof read>[0]>][] = [
		["no token", 401, async () => ({ token: null })],
		["an Auth0 admin's token", 401, async () => ({ token: await auth0Token({ permissions: ["admin", "curate", "supervise"] }) })],
		["an Auth0 token claiming the role", 401, async () => ({ token: await auth0Token({ roles: [ROLE], permissions: [ROLE], scope: ROLE }) })],
		["an Entra token with only the other roles", 403, async () => ({ token: await entraToken({ roles: ["SearchIndex.Write", "HeroCuration.Write", "Redirects.ReadWrite"] }) })],
		["an Entra token with the role as a scope", 403, async () => ({ token: await entraToken({ roles: [], scp: ROLE }) })],
		["a person at a console (azp)", 401, async () => ({ token: await entraToken({ azp: "04b07795-8ddb-461a-bbee-02f9e1bf7b46" }) })],
		["an Entra token for another audience", 401, async () => ({ token: await entraToken({ aud: "99999999-9999-9999-9999-999999999999" }) })],
		["an expired Entra token", 401, async () => ({ token: await entraToken({ exp: now() - 3600 }) })],
		["a token signed with another key", 401, async () => ({ token: await entraToken({}, forgedKey) })],
		["any token while the Entra settings are missing", 401, async () => ({ overrides: { entraTenantId: undefined } })],
		["a browser, even with the right token", 403, async () => ({ headers: { origin: "https://cultpodcasts.com" } })]
	];

	it.each(refused)("refuses %s with %i, and logs it", async (_case, status, make) => {
		seed();
		const response = await read(await make());

		expect(response.status).toBe(status);
		expect(await response.text()).not.toContain(EPISODE);
		expect(logged).toContain("private_proposal.refused");
	});

	it("gives the Functions' identity the stored values and the approver", async () => {
		seed();
		const response = await read();

		expect(response.status).toBe(200);
		expect(response.headers.get("cache-control")).toBe("no-store");
		expect(await response.json()).toMatchObject(claimedBody);
	});

	it.each(["POST", "PUT", "DELETE"])("offers no %s", async (method) => {
		seed();
		expect((await read({ method })).status).toBe(405);
	});
});

describe("what is readable", () => {
	it.each<[string, Parameters<typeof seed>[0]]>([
		["waiting", { status: "pending", decidedBy: null, claimedAt: null }],
		["already applied", { status: "applied" }],
		["rejected", { status: "rejected" }],
		["claimed for the Worker to apply", { decidedBy: null }],
		["claimed too long ago", { claimedAt: new Date(Date.now() - CLAIM_READ_MS - 1000).toISOString() }]
	])("nothing for a proposal %s", async (_case, row) => {
		seed(row);
		expect((await read()).status).toBe(404);
	});

	it("nothing for an unknown or malformed id", async () => {
		seed();
		expect((await read({ id: PODCAST })).status).toBe(404);
		expect((await read({ id: "x" })).status).toBe(404);
	});
});

describe("approval by a supervisor without curate, end to end", () => {
	it("lets the backend read the claim during the approval only", async () => {
		seed({ status: "pending", decidedBy: null, claimedAt: null });
		let seen: unknown;
		backend = async (url) => {
			expect(url.pathname).toBe(`/api/proposal/${ID}/apply`);
			seen = await (await read()).json();
			return new Response(null, { status: 202 });
		};
		const token = await auth0Token({ sub: "auth0|boss", permissions: ["supervise"] });

		const response = await worker.fetch(new Request(`${API}/proposals/${ID}/approve`, {
			method: "POST", headers: { authorization: `Bearer ${token}` }
		}), env(), context);

		expect(response.status).toBe(202);
		expect(seen).toMatchObject(claimedBody);
		expect((await read()).status).toBe(404);
	});
});
