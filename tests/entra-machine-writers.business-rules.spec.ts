import { readFileSync } from "node:fs";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Env } from "../src/Env";

vi.mock("workers-og", () => ({ ImageResponse: class ImageResponse {} }));
vi.mock("../src/HeroCurationDurableObject", () => ({
	HeroCurationDurableObject: class {},
	heroCurationStub: (env: Env) =>
		env.HERO_CURATION_DURABLE_OBJECT.get(env.HERO_CURATION_DURABLE_OBJECT.idFromName("global"))
}));

import { ENTRA_KEYS_FETCH_TIMEOUT_MS, ENTRA_KEYS_MAX_AGE_MS, ENTRA_KEYS_MIN_REFETCH_MS, resetEntraKeyCache } from "../src/entraToken";
import worker from "../src/index";
import { registerOpenApiRoutes, type RegisteredOpenApiRoute } from "../src/registerOpenApiRoutes";
import { testEnv } from "./support/honoRoute";

/**
 * cultpodcasts/RedditPodcastPoster#1918: the Azure Functions call the machine writer routes with a
 * Microsoft Entra ID token from their managed identity. Real RS256 keys and the real Worker; only
 * the two issuers' discovery and JWKS documents are stubbed.
 */
const TENANT = "11111111-1111-1111-1111-111111111111";
const APP = "22222222-2222-2222-2222-222222222222";
const IDENTITY = "33333333-3333-3333-3333-333333333333";
const ENTRA_ISSUER = `https://login.microsoftonline.com/${TENANT}/v2.0`;
const AUTH0_ISSUER = "https://auth.example.com/";
const SEARCH_ROLE = "SearchIndex.Write";
const HERO_ROLE = "HeroCuration.Write";
const BOTH_ROLES = [SEARCH_ROLE, HERO_ROLE];
const episodeId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

type Signer = { kid: string; privateKey: CryptoKey; jwk: JsonWebKey & { kid: string } };

async function signer(kid: string): Promise<Signer> {
	const pair = (await crypto.subtle.generateKey(
		{ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
		true,
		["sign", "verify"]
	)) as CryptoKeyPair;
	const jwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey;
	// Entra's JWKS entries carry no `alg`.
	delete jwk.alg;
	return { kid, privateKey: pair.privateKey, jwk: { ...jwk, kid } };
}

const base64url = (value: string | ArrayBuffer): string =>
	Buffer.from(typeof value === "string" ? value : new Uint8Array(value)).toString("base64url");

async function sign(key: Signer, claims: Record<string, unknown>, header: Record<string, unknown> = {}): Promise<string> {
	const data = `${base64url(JSON.stringify({ typ: "JWT", alg: "RS256", kid: key.kid, ...header }))}.${base64url(JSON.stringify(claims))}`;
	const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key.privateKey, new TextEncoder().encode(data));
	return `${data}.${base64url(signature)}`;
}

let entraKey: Signer;
let rotatedKey: Signer;
let forgedKey: Signer;
let auth0Key: Signer;

beforeAll(async () => {
	[entraKey, rotatedKey, forgedKey, auth0Key] = await Promise.all([
		signer("entra-1"),
		signer("entra-2"),
		signer("entra-1"),
		signer("auth0-1")
	]);
});

const nowSeconds = () => Math.floor(Date.now() / 1000);

function entraToken(
	overrides: Record<string, unknown> = {},
	key: Signer = entraKey,
	header: Record<string, unknown> = {}
): Promise<string> {
	return sign(key, {
		iss: ENTRA_ISSUER,
		aud: APP,
		tid: TENANT,
		azp: IDENTITY,
		sub: "identity-object-id",
		roles: BOTH_ROLES,
		iat: nowSeconds(),
		nbf: nowSeconds(),
		exp: nowSeconds() + 3600,
		ver: "2.0",
		...overrides
	}, header);
}

function auth0Token(claims: Record<string, unknown>): Promise<string> {
	return sign(auth0Key, {
		iss: AUTH0_ISSUER,
		aud: "https://api.cultpodcasts.com/",
		sub: "functions@clients",
		gty: "client_credentials",
		iat: nowSeconds(),
		exp: nowSeconds() + 3600,
		...claims
	});
}

/** What Entra's JWKS endpoint serves now; null is an outage. */
let entraJwks: (JsonWebKey & { kid: string })[] | null;
let jwksReads: number;
/** Holds the JWKS answer back: `"hang"` never answers. */
let jwksGate: Promise<void> | "hang" | null;
let jwksSignal: AbortSignal | null | undefined;
let logged: unknown[][];

beforeEach(() => {
	resetEntraKeyCache();
	entraJwks = [entraKey.jwk];
	jwksReads = 0;
	jwksGate = null;
	jwksSignal = undefined;
	logged = [];
	for (const level of ["log", "info", "warn", "error"] as const) {
		vi.spyOn(console, level).mockImplementation((...args) => void logged.push(args));
	}
	vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
		const url = String(input instanceof Request ? input.url : input);
		if (url === `${ENTRA_ISSUER}/.well-known/openid-configuration`) {
			return Response.json({ issuer: ENTRA_ISSUER, jwks_uri: "https://entra.test/keys" });
		}
		if (url === "https://entra.test/keys") {
			jwksReads++;
			jwksSignal = init?.signal;
			if (jwksGate === "hang") return new Promise<Response>(() => {});
			await jwksGate;
			return entraJwks ? Response.json({ keys: entraJwks }) : new Response("secret upstream detail", { status: 500 });
		}
		if (url === `${AUTH0_ISSUER}.well-known/openid-configuration`) {
			return Response.json({ issuer: AUTH0_ISSUER, jwks_uri: `${AUTH0_ISSUER}keys` });
		}
		if (url === `${AUTH0_ISSUER}keys`) {
			return Response.json({ keys: [auth0Key.jwk] });
		}
		throw new Error(`unexpected fetch ${url}`);
	});
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function env(overrides: Partial<Env> = {}) {
	const searchCalls: string[] = [];
	const hero = {
		get: vi.fn(async () => ({ episodeIds: [episodeId], railSubjects: [], updatedAt: null })),
		appendEpisodes: vi.fn(async () => ({ episodeIds: [episodeId] })),
		removeEpisodes: vi.fn(async () => ({ episodeIds: [] })),
		replace: vi.fn(async () => ({ ok: true }))
	};
	const value = testEnv({
		auth0Issuer: AUTH0_ISSUER,
		entraTenantId: TENANT,
		entraAudience: APP,
		entraWriterClientId: IDENTITY,
		SEARCH: {
			fetch: async (input: RequestInfo | URL) => {
				searchCalls.push(String(input));
				return Response.json({});
			}
		} as unknown as Fetcher,
		HERO_CURATION_DURABLE_OBJECT: {
			idFromName: () => ({}),
			get: () => hero
		} as unknown as Env["HERO_CURATION_DURABLE_OBJECT"],
		...overrides
	});
	return { value, searchCalls, hero };
}

type Call = { method: string; path: string; body?: unknown };

async function send(call: Call, token: string | null, bindings = env()) {
	const headers: Record<string, string> = { "content-type": "application/json" };
	if (token !== null) headers.authorization = `Bearer ${token}`;
	const response = await worker.fetch(
		new Request(`https://api.example${call.path}`, {
			method: call.method,
			headers,
			body: call.method === "GET" ? undefined : JSON.stringify(call.body ?? {})
		}),
		bindings.value,
		{ waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext
	);
	return { response, ...bindings };
}

const writerRoutes = [
	{ method: "POST", path: "/search/admin/docs", role: SEARCH_ROLE, ok: 200 },
	{ method: "GET", path: "/search/admin/docs/inventory", role: SEARCH_ROLE, ok: 200 },
	{ method: "GET", path: "/search/admin/rebuild", role: SEARCH_ROLE, ok: 200 },
	{ method: "POST", path: "/search/admin/rebuild/start", role: SEARCH_ROLE, ok: 200 },
	{ method: "GET", path: "/hero-curation/episodes", role: HERO_ROLE, ok: 200 },
	{ method: "POST", path: "/hero-curation/episodes", role: HERO_ROLE, ok: 202, body: { episodeIds: [episodeId] } }
] as const;

const noWrites = (result: Awaited<ReturnType<typeof send>>) => {
	expect(result.searchCalls).toEqual([]);
	expect(result.hero.get).not.toHaveBeenCalled();
	expect(result.hero.appendEpisodes).not.toHaveBeenCalled();
	expect(result.hero.removeEpisodes).not.toHaveBeenCalled();
	expect(result.hero.replace).not.toHaveBeenCalled();
};

describe.each(writerRoutes)("Entra writer on $method $path", (route) => {
	const otherRole = route.role === SEARCH_ROLE ? HERO_ROLE : SEARCH_ROLE;

	it(`accepts a managed identity token with the ${route.role} role`, async () => {
		const { response } = await send(route, await entraToken({ roles: [route.role] }));
		expect(response.status).toBe(route.ok);
	});

	it.each([
		["has no roles claim", { roles: undefined }],
		["has an empty roles claim", { roles: [] }],
		["has only the other writer role", { roles: [otherRole] }],
		["carries the role as a scope, not a role", { roles: [], scp: route.role, scope: route.role }],
		["carries Auth0 permissions instead of the role", { roles: [], permissions: ["curate", "write:search-index"] }]
	])("is 403 when the token %s", async (_name, claims) => {
		const result = await send(route, await entraToken(claims));
		expect(result.response.status).toBe(403);
		noWrites(result);
	});

	it.each([
		["is for another audience", { aud: "99999999-9999-9999-9999-999999999999" }],
		["has an audience array", { aud: [APP, "other"] }],
		["is from another tenant id", { tid: "99999999-9999-9999-9999-999999999999" }],
		["has no tenant id", { tid: undefined }],
		["is from another client (azp)", { azp: "99999999-9999-9999-9999-999999999999" }],
		["has no azp", { azp: undefined }],
		["has expired", { exp: nowSeconds() - 3600 }],
		["has no exp", { exp: undefined }],
		["is not valid yet", { nbf: nowSeconds() + 3600 }]
	])("is 401 when the token %s", async (_name, claims) => {
		const result = await send(route, await entraToken(claims));
		expect(result.response.status).toBe(401);
		noWrites(result);
	});

	it.each([
		["names an alg other than RS256", { alg: "RS384" }],
		["has no kid", { kid: undefined }]
	])("is 401 when the token header %s", async (_name, header) => {
		const result = await send(route, await entraToken({}, entraKey, header));
		expect(result.response.status).toBe(401);
		noWrites(result);
	});

	it("is 401 when the signature is not from the tenant's key", async () => {
		const result = await send(route, await entraToken({}, forgedKey));
		expect(result.response.status).toBe(401);
		noWrites(result);
	});

	it.each([
		["another tenant's issuer", `https://login.microsoftonline.com/99999999-9999-9999-9999-999999999999/v2.0`],
		["the v1.0 issuer", `https://sts.windows.net/${TENANT}/`]
	])("refuses %s", async (_name, iss) => {
		const result = await send(route, await entraToken({ iss }));
		expect(result.response.status).toBe(401);
		noWrites(result);
	});

	it.each(["entraTenantId", "entraAudience", "entraWriterClientId"] as const)(
		"refuses a valid Entra token, as before, when %s is unset",
		async (name) => {
			for (const unset of ["", "  ", undefined]) {
				const result = await send(route, await entraToken(), env({ [name]: unset }));
				expect(result.response.status).toBe(401);
				noWrites(result);
				expect(jwksReads).toBe(0);
			}
		}
	);
});

describe("Auth0 keeps working on the writer routes", () => {
	it.each(writerRoutes)("$method $path", async (route) => {
		const claims = route.role === SEARCH_ROLE ? { scope: "write:search-index" } : { scope: "curate" };
		for (const bindings of [env(), env({ entraTenantId: "", entraAudience: "", entraWriterClientId: "" })]) {
			const { response } = await send(route, await auth0Token(claims), bindings);
			expect(response.status).toBe(route.ok);
		}
		const refused = await send(route, await auth0Token({ scope: "submit", roles: [route.role] }));
		expect(refused.response.status).toBe(403);
		expect((await send(route, null)).response.status).toBe(401);
		expect(jwksReads).toBe(0);
	});
});

describe("an Entra token grants nothing on any other route", () => {
	const registered: RegisteredOpenApiRoute[] = (() => {
		const noop = () => {};
		return registerOpenApiRoutes({ get: noop, post: noop, put: noop, patch: noop, delete: noop });
	})();
	const entraRoleOf = (r: RegisteredOpenApiRoute) =>
		typeof r.route.openApiAuth === "object" ? r.route.openApiAuth.entraRole : undefined;
	const concrete = (path: string) => path.replace(/\{\.\+\}/g, "").replace(/:[A-Za-z_]+/g, episodeId);
	const protectedElsewhere = registered
		.filter((r) => r.route.openApiAuth && !entraRoleOf(r))
		.map((r) => ({ method: r.method.toUpperCase(), path: concrete(r.path) }));

	it("accepts Entra on exactly the writer routes, each with its own role", () => {
		expect(
			registered.filter(entraRoleOf).map((r) => `${r.method.toUpperCase()} ${r.path} ${entraRoleOf(r)}`).sort()
		).toEqual(
			writerRoutes
				.map((r) => `${r.method} ${r.path.replace("/start", "/:action")} ${r.role}`)
				.sort()
		);
	});

	it("covers the other protected routes", () => {
		expect(protectedElsewhere.length).toBeGreaterThan(50);
		expect(protectedElsewhere).toContainEqual({ method: "DELETE", path: "/hero-curation/episodes" });
		expect(protectedElsewhere).toContainEqual({ method: "PUT", path: "/hero-curation" });
		expect(protectedElsewhere).toContainEqual({ method: "POST", path: "/submit" });
	});

	it.each([...protectedElsewhere, { method: "GET", path: "/openapi.json" }, { method: "POST", path: "/mcp" }])(
		"$method $path treats it like any token it cannot verify",
		async (call) => {
			// A submit body naming an attach target needs a permission; a URL-only body is anonymous.
			const withBody = { ...call, body: { url: "https://example.com/e", podcastId: episodeId, episodeIds: [episodeId] } };
			const claims = { roles: [...BOTH_ROLES, "curate", "submit", "admin"], permissions: ["curate", "submit", "admin"] };
			const entra = await send(withBody, await entraToken(claims));
			const unverifiable = await send(withBody, "not-a-jwt");
			expect(entra.response.status).toBe(unverifiable.response.status);
			expect(entra.response.ok).toBe(false);
			noWrites(entra);
			expect(jwksReads).toBe(0);
		}
	);
});

/**
 * cultpodcasts/RedditPodcastPoster#2023: the Index and SubmitUrl consoles promote hero episodes with the
 * developer's own Azure CLI token (a person's delegated token, not an app token).
 */
describe("a person's console token", () => {
	const CONSOLE = "04b07795-8ddb-461a-bbee-02f9e1bf7b46";
	const append = writerRoutes.find((r) => r.method === "POST" && r.path === "/hero-curation/episodes")!;
	const consoleToken = (overrides: Record<string, unknown> = {}) =>
		entraToken({ azp: CONSOLE, sub: "person-object-id", scp: "access_as_user", roles: [HERO_ROLE], ...overrides });
	const consoleEnv = (overrides: Partial<Env> = {}) => env({ entraConsoleClientId: CONSOLE, ...overrides });

	it("appends hero episodes, and the log says it came from a console", async () => {
		const result = await send(append, await consoleToken(), consoleEnv());
		expect(result.response.status).toBe(202);
		expect(result.hero.appendEpisodes).toHaveBeenCalled();
		expect(JSON.stringify(logged)).toContain(`role=${HERO_ROLE} POST /hero-curation/episodes caller=console`);
	});

	it("is accepted when access_as_user is one of several scopes", async () => {
		const { response } = await send(append, await consoleToken({ scp: "other access_as_user" }), consoleEnv());
		expect(response.status).toBe(202);
	});

	it.each([
		["has no scp", { scp: undefined }],
		["has another scope", { scp: "access_as_user.read" }],
		["is from another client (azp)", { azp: "99999999-9999-9999-9999-999999999999" }],
		["is for another audience", { aud: "99999999-9999-9999-9999-999999999999" }],
		["is from another tenant id", { tid: "99999999-9999-9999-9999-999999999999" }],
		["has expired", { exp: nowSeconds() - 3600 }]
	])("is 401 when it %s", async (_name, claims) => {
		const result = await send(append, await consoleToken(claims), consoleEnv());
		expect(result.response.status).toBe(401);
		noWrites(result);
	});

	it.each([
		["has no role", { roles: undefined }],
		["has only the search role", { roles: [SEARCH_ROLE] }]
	])("is 403 when it %s", async (_name, claims) => {
		const result = await send(append, await consoleToken(claims), consoleEnv());
		expect(result.response.status).toBe(403);
		noWrites(result);
	});

	it.each(["", "  ", undefined])("is 401, as before, when entraConsoleClientId is %j", async (unset) => {
		const result = await send(append, await consoleToken(), consoleEnv({ entraConsoleClientId: unset }));
		expect(result.response.status).toBe(401);
		noWrites(result);
	});

	it.each(writerRoutes.filter((r) => r !== append))(
		"is 401 on $method $path, even with that route's role",
		async (route) => {
			const result = await send(route, await consoleToken({ roles: BOTH_ROLES }), consoleEnv());
			expect(result.response.status).toBe(401);
			noWrites(result);
		}
	);

	it("leaves the managed identity accepted on every writer route", async () => {
		for (const route of writerRoutes) {
			const { response } = await send(route, await entraToken(), consoleEnv());
			expect(response.status).toBe(route.ok);
		}
	});
});

describe("Entra signing keys", () => {
	const route = writerRoutes[0];
	const status = async (token: Promise<string>) => (await send(route, await token)).response.status;

	it("are cached", async () => {
		expect(await status(entraToken())).toBe(200);
		expect(await status(entraToken())).toBe(200);
		expect(jwksReads).toBe(1);
	});

	it("are refetched for an unknown kid after rotation, at most once per interval", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		expect(await status(entraToken())).toBe(200);
		entraJwks = [entraKey.jwk, rotatedKey.jwk];
		expect(await status(entraToken({}, rotatedKey))).toBe(401);
		expect(jwksReads).toBe(1);
		vi.setSystemTime(Date.now() + ENTRA_KEYS_MIN_REFETCH_MS);
		expect(await status(entraToken({}, rotatedKey))).toBe(200);
		expect(jwksReads).toBe(2);
	});

	it("stop being trusted once Entra withdraws them and the cache is old", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		expect(await status(entraToken())).toBe(200);
		entraJwks = [rotatedKey.jwk];
		vi.setSystemTime(Date.now() + ENTRA_KEYS_MAX_AGE_MS);
		expect(await status(entraToken())).toBe(401);
	});

	it("already held keep working while the JWKS endpoint is down", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		expect(await status(entraToken())).toBe(200);
		entraJwks = null;
		vi.setSystemTime(Date.now() + ENTRA_KEYS_MAX_AGE_MS);
		expect(await status(entraToken())).toBe(200);
		expect(await status(entraToken({}, rotatedKey))).toBe(401);
	});

	it("that cannot be read give 401 with no detail, and are read again on the next request", async () => {
		entraJwks = null;
		const token = await entraToken();
		const { response, searchCalls } = await send(route, token);
		expect(response.status).toBe(401);
		expect(await response.json()).toEqual({ error: "Unauthorised" });
		expect(searchCalls).toEqual([]);
		expect(JSON.stringify(logged)).toContain("entra.keys_unavailable");
		expect(JSON.stringify(logged)).not.toContain("secret upstream detail");
		entraJwks = [entraKey.jwk];
		expect(await status(Promise.resolve(token))).toBe(200);
	});
});

describe("Entra signing key reads", () => {
	const route = writerRoutes[0];
	const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

	/** Sends one request per token while the JWKS answer is held, then releases it. */
	async function together(tokens: string[]) {
		let release!: () => void;
		jwksGate = new Promise<void>((resolve) => (release = resolve));
		const reads = jwksReads;
		const responses = Promise.all(tokens.map(async (token) => (await send(route, token)).response.status));
		await vi.waitFor(() => expect(jwksReads).toBeGreaterThan(reads));
		await settle();
		release();
		return responses;
	}

	it("are shared by concurrent requests when nothing is cached", async () => {
		const token = await entraToken();
		expect(await together([token, token, token, token])).toEqual([200, 200, 200, 200]);
		expect(jwksReads).toBe(1);
	});

	it("are shared by concurrent requests for a rotated key", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		await send(route, await entraToken());
		entraJwks = [entraKey.jwk, rotatedKey.jwk];
		vi.setSystemTime(Date.now() + ENTRA_KEYS_MIN_REFETCH_MS);
		const token = await entraToken({}, rotatedKey);
		expect(await together([token, token, token])).toEqual([200, 200, 200]);
		expect(jwksReads).toBe(2);
	});

	it("that fail are shared too, and the next request reads again", async () => {
		entraJwks = null;
		const token = await entraToken();
		expect(await together([token, token, token])).toEqual([401, 401, 401]);
		expect(jwksReads).toBe(1);
		entraJwks = [entraKey.jwk];
		jwksGate = null;
		expect((await send(route, token)).response.status).toBe(200);
		expect(jwksReads).toBe(2);
	});

	it("time out with a 401, abort the request, and are not joined afterwards", async () => {
		const token = await entraToken();
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
		jwksGate = "hang";
		const first = send(route, token);
		const second = send(route, token);
		await vi.waitFor(() => expect(jwksReads).toBe(1));
		await vi.advanceTimersByTimeAsync(ENTRA_KEYS_FETCH_TIMEOUT_MS);
		expect((await first).response.status).toBe(401);
		expect((await second).response.status).toBe(401);
		expect(jwksSignal?.aborted).toBe(true);
		expect(jwksReads).toBe(1);
		jwksGate = null;
		expect((await send(route, token)).response.status).toBe(200);
		expect(jwksReads).toBe(2);
	});

	it("that time out leave a held key working", async () => {
		const token = await entraToken({ exp: nowSeconds() + 3 * 86400 });
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
		expect((await send(route, token)).response.status).toBe(200);
		vi.setSystemTime(Date.now() + ENTRA_KEYS_MAX_AGE_MS);
		jwksGate = "hang";
		const later = send(route, token);
		await vi.waitFor(() => expect(jwksReads).toBe(2));
		await vi.advanceTimersByTimeAsync(ENTRA_KEYS_FETCH_TIMEOUT_MS);
		expect((await later).response.status).toBe(200);
	});
});

describe("Entra success and failure evidence", () => {
	it.each(writerRoutes)("logs entra.accepted with the role for $method $path", async (route) => {
		await send(route, await entraToken());
		const lines = JSON.stringify(logged);
		expect(lines).toContain("entra.accepted");
		expect(lines).toContain(`role=${route.role} ${route.method} ${route.path}`);
	});

	it("logs auth0.jwt_invalid, and nothing entra.*, for a token from the wrong issuer", async () => {
		await send(writerRoutes[0], await entraToken({ iss: `https://sts.windows.net/${TENANT}/` }));
		const lines = JSON.stringify(logged);
		expect(lines).toContain("auth0.jwt_invalid");
		expect(lines).not.toContain("entra.");
	});

	it("does not log entra.accepted for an Auth0 token", async () => {
		await send(writerRoutes[0], await auth0Token({ scope: "write:search-index" }));
		expect(JSON.stringify(logged)).not.toContain("entra.accepted");
	});
});

describe("the Entra settings are Worker secrets", () => {
	const names = ["entraTenantId", "entraAudience", "entraWriterClientId", "entraConsoleClientId"];
	const read = (path: string) => readFileSync(path, "utf8");

	it("are not wrangler vars, which would replace or block the secrets on deploy", () => {
		for (const name of names) expect(read("wrangler.jsonc")).not.toContain(name);
	});

	it.each(["production", "preview"])("are listed for %s, empty in the example, and skipped when empty", (env) => {
		const script = read(`scripts/set-secrets-${env}.ps1`);
		const skipped = /\$skipWhenEmpty = @\(([^)]*)\)/.exec(script)?.[1] ?? "";
		for (const name of names) {
			expect(skipped).toContain(`'${name}'`);
			expect(read(`scripts/local-secrets.${env}.env.example`)).toMatch(new RegExp(`^${name}=\\r?$`, "m"));
		}
	});
});

describe("Entra tokens are never logged", () => {
	it.each([
		["accepted", {}],
		["without a role", { roles: [] }],
		["invalid", { azp: "other" }]
	])("when %s", async (_name, claims) => {
		const token = await entraToken(claims);
		await send(writerRoutes[0], token);
		for (const part of token.split(".")) {
			expect(JSON.stringify(logged)).not.toContain(part);
		}
	});
});
