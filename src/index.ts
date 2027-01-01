import { parseJwt } from '@cfworker/jwt';
import { fromHono } from 'chanfana';
import { Hono } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { cors } from 'hono/cors'
import { Env } from './Env';
import { Auth0JwtPayload } from './Auth0JwtPayload';
import { hasPermission } from './hasPermission';
import { corsOptions } from "./corsOptions";
import { PRIVATE_REDIRECTS_PATH, privateRedirects } from "./privateRedirects";
import { PRIVATE_PROPOSAL_PATH, privateProposal } from "./privateProposals";
import { ProfileDurableObject } from './ProfileDurableObject';
import { ProfileDurableObjectLegacy } from './ProfileDurableObjectLegacy';
import { HeroCurationDurableObject } from './HeroCurationDurableObject';
import { DiscoveryCurationDurableObject } from './DiscoveryCurationDurableObject';
import { pruneHeroCurationScheduled } from './pruneHeroCurationScheduled';
import { runSearchProbe, SEARCH_PROBE_CRON } from "./searchProbe";
import { buildDocsPageHtml } from './resources/docsPageHtml';
import { SEARCH_SHADOW_SOAK_PATH, searchShadowSoakPage } from './searchShadowSoakPage';
import { openApiDocumentVersion, openApiInfoForEnvironment, resolveApiEnvironment } from './apiEnvironment';
import { openApiTagDefinitions } from './openapiTags';
import { registerBearerAuthScheme } from './openapiRouteFactory';
import { registerOpenApiRoutes } from './registerOpenApiRoutes';
import { Auth0Middleware } from './Auth0Middleware';
import type { AppContext } from './AppContext';
import { mcpAudience, mcpReadRefusal } from './mcpReadAccess';
import { mcpProtectedResourceMetadata, mcpWwwAuthenticate } from './mcpProtectedResource';
import { handleMcpPayload, JSON_RPC_ERRORS } from './mcpServer';
import { mcpOriginAllowed } from './mcpOrigin';
import { readCappedText } from './readCappedText';
import { auditReadTools } from './mcpAuditedReadTool';
import { callMcpWriteTool } from './mcpWriteTools';
import { callMcpDiscoveryTool, isMcpDiscoveryToolName } from './mcpDiscoveryTools';
import { isSupervisedMcpPerson, markMcpDiscoveryRequest, markMcpProposalRequest, markMcpSupervisedReadRequest, MCP_SUPERVISED_READ_TOOLS } from './mcpSupervisedSignIn';
import { callMcpProposalTool, isMcpProposalToolName } from './mcpProposalTools';
import { purgeMcpAudit } from './mcpAudit';
import { isMcpRateLimited, MCP_RATE_LIMIT_PERIOD_SECONDS, MCP_RATE_LIMITED_MESSAGE } from './mcpRateLimit';

import { restrictedNetworks } from './restrictedNetworks';

const MCP_PATH = '/mcp';
const MCP_MAX_BODY_BYTES = 64 * 1024;
/** A discovery_submit carries a note for each of many cards (Api#538); every other call keeps the smaller cap. */
const MCP_MAX_SUBMIT_BODY_BYTES = 256 * 1024;
const app = new Hono<{ Bindings: Env }>();
const OPENAPI_AUTH_COOKIE = 'openapi_access_token';
const OPENAPI_AUTH_STATE_COOKIE = 'openapi_auth_state';

const trimValue = (value: string | undefined | null): string | undefined => {
	if (value == null) {
		return undefined;
	}
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : undefined;
};

const normalizeIssuer = (value: string | undefined | null): string | undefined => {
	const trimmed = trimValue(value);
	if (!trimmed) {
		return undefined;
	}
	try {
		return new URL(trimmed).toString();
	} catch {
		try {
			return new URL(`https://${trimmed}`).toString();
		} catch {
			return undefined;
		}
	}
};

const tryGetPayload = async (c: any, token: string | undefined): Promise<Auth0JwtPayload | null> => {
	const issuer = normalizeIssuer(c.env.auth0Issuer);
	const audience = trimValue(c.env.auth0Audience);
	if (!token || !issuer || !audience) {
		return null;
	}
	const result = await parseJwt(token, issuer, audience);
	if (!result.valid) {
		return null;
	}
	return result.payload as Auth0JwtPayload;
};

const getBearerToken = (c: any): string | undefined => {
	const authorization = c.req.header('Authorization');
	const bearer = 'Bearer ';
	if (!authorization || !authorization.startsWith(bearer)) {
		return undefined;
	}
	return authorization.slice(bearer.length);
};

const isAdmin = (payload: Auth0JwtPayload | null): boolean => {
	return hasPermission(payload, 'admin');
};

const isOpenApiAuthBypassPath = (pathname: string): boolean => {
	return pathname === '/docs/login' ||
		pathname === '/docs/callback' ||
		pathname === '/docs/auth/callback' ||
		pathname === '/docs/logout' ||
		pathname === '/docs/forbidden';
};

const PAGE_HARDENING_HEADERS = {
	'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
	'X-Content-Type-Options': 'nosniff'
};

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store', 'Vary': 'Accept' };

const wantsHtml = (c: any): boolean => !!c.req.header('Accept')?.includes('text/html');

// One rule for a signed-in caller without `admin`: browsers get the explanation page, API clients the
// JSON 403. The response varies on Accept, so it must never be cached (Api #354).
const forbiddenResponse = (c: any) => {
	for (const [name, value] of Object.entries(NO_STORE_HEADERS)) {
		c.header(name, value);
	}
	if (wantsHtml(c)) {
		return c.redirect('/docs/forbidden');
	}
	return c.json({ error: 'Forbidden' }, 403);
};

const requireOpenApiAuth = async (c: any, next: () => Promise<void>) => {
	const pathname = new URL(c.req.url).pathname;
	if (isOpenApiAuthBypassPath(pathname)) {
		await next();
		return;
	}

	// Each credential is verified on its own. A stale bearer (Swagger UI's saved token, sent on its
	// /openapi.json fetch) must not hide a valid docs-session cookie, or /docs loads but its API
	// definition 401s (Api #310). Either way the admin check below applies to whichever verified.
	const bearerToken = getBearerToken(c);
	const cookieToken = getCookie(c, OPENAPI_AUTH_COOKIE);
	let payload = await tryGetPayload(c, bearerToken);
	if (!payload && cookieToken && cookieToken !== bearerToken) {
		payload = await tryGetPayload(c, cookieToken);
	}
	if (!payload) {
		if (pathname.startsWith('/docs')) {
			return c.redirect('/docs/login');
		}
		return c.json({ error: 'Unauthorised' }, 401);
	}
	if (!isAdmin(payload)) {
		return forbiddenResponse(c);
	}

	await next();
};

// First in the chain: nothing else runs for a request it refuses.
app.use('/*', restrictedNetworks)
app.use('/*', cors(corsOptions))
app.use('/docs', requireOpenApiAuth);
app.use('/docs/*', requireOpenApiAuth);
app.use('/openapi.json', requireOpenApiAuth);
app.use('/openapi.json', async (c, next) => {
	await next();
	if (c.res.status < 200 || c.res.status >= 300) {
		return;
	}
	const environment = resolveApiEnvironment(
		c.env.apiEnvironment,
		new URL(c.req.url).hostname
	);
	if (environment === 'production') {
		return;
	}
	try {
		const body = await c.res.json() as {
			info?: { title?: string; version?: string; description?: string };
		};
		const info = openApiInfoForEnvironment(environment, body.info?.version ?? openApiDocumentVersion);
		body.info = { ...body.info, ...info };
		c.res = new Response(JSON.stringify(body), {
			status: c.res.status,
			headers: c.res.headers
		});
	} catch {
		// Leave original openapi.json if rewrite fails.
	}
});

// Azure only (RPP #2193). Every method, so that every refusal is logged.
app.all(PRIVATE_REDIRECTS_PATH, (c) => privateRedirects(c));
app.all(PRIVATE_PROPOSAL_PATH, (c) => privateProposal(c));

app.get('/docs/login', (c) => {
	const issuer = normalizeIssuer(c.env.auth0Issuer);
	const audience = trimValue(c.env.auth0Audience);
	const clientId = trimValue(c.env.auth0ClientId);

	if (!issuer || !audience || !clientId) {
		return c.json({ error: 'Auth0 docs login not configured' }, 500);
	}

	const requestUrl = new URL(c.req.url);
	const state = crypto.randomUUID();
	setCookie(c, OPENAPI_AUTH_STATE_COOKIE, state, {
		httpOnly: true,
		secure: true,
		sameSite: 'Strict',
		path: '/docs',
		maxAge: 300
	});

	const authorizeUrl = new URL('/authorize', issuer);
	authorizeUrl.searchParams.set('response_type', 'token');
	authorizeUrl.searchParams.set('client_id', clientId);
	authorizeUrl.searchParams.set('redirect_uri', `${requestUrl.origin}/docs/callback`);
	authorizeUrl.searchParams.set('audience', audience);
	authorizeUrl.searchParams.set('scope', 'openid profile email');
	authorizeUrl.searchParams.set('state', state);
	// Lets "Sign in again" force Auth0 to ask for credentials instead of silently reusing its SSO session.
	const prompt = c.req.query('prompt');
	if (prompt === 'login' || prompt === 'select_account') {
		authorizeUrl.searchParams.set('prompt', prompt);
	}

	return c.redirect(authorizeUrl.toString());
});

app.get('/docs/callback', (c) => {
	const html = `<!doctype html>
<html>
  <head><meta charset="utf-8"><title>Authenticating...</title></head>
  <body>
    <script>
      const hashParams = new URLSearchParams(window.location.hash.slice(1));
      const accessToken = hashParams.get('access_token');
      const state = hashParams.get('state');
      if (!accessToken || !state) {
        window.location.replace('/docs/login');
      } else {
        const next = '/docs/auth/callback?access_token=' + encodeURIComponent(accessToken) + '&state=' + encodeURIComponent(state);
        window.location.replace(next);
      }
    </script>
  </body>
</html>`;
	return c.html(html);
});

app.get('/docs/auth/callback', async (c) => {
	const state = c.req.query('state');
	const token = c.req.query('access_token');
	const stateCookie = getCookie(c, OPENAPI_AUTH_STATE_COOKIE);

	if (!state || !stateCookie || state !== stateCookie) {
		return c.json({ error: 'Invalid auth state' }, 401);
	}

	const payload = await tryGetPayload(c, token);
	if (!payload) {
		return c.json({ error: 'Unauthorised' }, 401);
	}
	if (!isAdmin(payload)) {
		return forbiddenResponse(c);
	}

	setCookie(c, OPENAPI_AUTH_COOKIE, token!, {
		httpOnly: true,
		secure: true,
		sameSite: 'Strict',
		path: '/'
	});
	setCookie(c, OPENAPI_AUTH_STATE_COOKIE, '', {
		httpOnly: true,
		secure: true,
		sameSite: 'Strict',
		path: '/docs',
		maxAge: 0,
		expires: new Date(0)
	});

	return c.redirect('/docs');
});

app.get('/docs/logout', (c) => {
	setCookie(c, OPENAPI_AUTH_COOKIE, '', {
		httpOnly: true,
		secure: true,
		sameSite: 'Strict',
		path: '/',
		maxAge: 0,
		expires: new Date(0)
	});
	setCookie(c, OPENAPI_AUTH_STATE_COOKIE, '', {
		httpOnly: true,
		secure: true,
		sameSite: 'Strict',
		path: '/docs',
		maxAge: 0,
		expires: new Date(0)
	});
	if (wantsHtml(c)) {
		return c.html(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Signed out of docs</title>
<style>body{font-family:system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem;line-height:1.5}a.button{display:inline-block;padding:.5rem .9rem;border-radius:6px;background:#2d6cdf;color:#fff;text-decoration:none}</style>
</head>
<body>
<h1>Signed out of docs</h1>
<p>Your docs session has ended. Choose an account when you sign in again.</p>
<p><a class="button" href="/docs/login?prompt=login">Sign in</a></p>
</body>
</html>`, 200, { ...NO_STORE_HEADERS, ...PAGE_HARDENING_HEADERS });
	}
	return c.json({ message: 'Logged out from docs session' }, 200, NO_STORE_HEADERS);
});

// Shown to a signed-in browser user who lacks the admin permission. Does not echo the token or email.
app.get('/docs/forbidden', (c) => {
	return c.html(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Docs access: admin permission required</title>
<style>body{font-family:system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem;line-height:1.5}a.button{display:inline-block;margin:.25rem .5rem .25rem 0;padding:.5rem .9rem;border-radius:6px;background:#2d6cdf;color:#fff;text-decoration:none}</style>
</head>
<body>
<h1>Admin permission required</h1>
<p>You are signed in, but the account you used does not have the <code>admin</code> permission needed for the API docs.</p>
<p>To use another account, sign out, then sign in again and choose the account that has access.</p>
<p>
<a class="button" href="/docs/logout">Sign out of docs</a>
<a class="button" href="/docs/login?prompt=login">Sign in again</a>
</p>
</body>
</html>`, 200, { ...NO_STORE_HEADERS, ...PAGE_HARDENING_HEADERS });
});

// Admin-only via requireOpenApiAuth on /docs/* (cultpodcasts/Api#304).
app.get(SEARCH_SHADOW_SOAK_PATH, (c) => searchShadowSoakPage(c));

// Read-only MCP tools (cultpodcasts/Api#359). The read:mcp M2M client or a person with use:mcp may call it (mcpReadAccess.ts).
// A supervised curator's sign-in may call it for the discovery tools, the proposal tools and four read tools alone (mcpSupervisedSignIn.ts, Api#547, #569, #570).
// Tool calls are dispatched through this same app with the caller's token, so the read routes run
// the same gate as a direct call.
// RFC 9728 protected-resource metadata for the MCP connector sign-in (cultpodcasts/Api#416). Public by design.
for (const wellKnownPath of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
	app.get(wellKnownPath, (c) => c.json(mcpProtectedResourceMetadata(c.env.auth0Issuer, mcpAudience(c.env)), 200, { 'Cache-Control': 'public, max-age=300' }));
}

const mcpApp = new Hono<{ Bindings: Env } & AppContext>();
// Origin is checked first, on every method, before any token work (cultpodcasts/Api#364).
mcpApp.use('/', async (c, next) => {
	if (!mcpOriginAllowed(c.req.header('Origin'))) {
		return c.json({ error: 'Forbidden: Origin not allowed' }, 403);
	}
	await next();
});
mcpApp.use('/', Auth0Middleware);
// Streamable HTTP clients may probe for an SSE stream with GET; this server offers none.
mcpApp.get('/', (c) => c.body(null, 405, { Allow: 'POST' }));
mcpApp.post('/', async (c) => {
	const payload = c.var.auth0("payload");
	const supervised = isSupervisedMcpPerson(payload);
	const refusal = supervised ? null : mcpReadRefusal(payload);
	if (refusal) {
		const headers: Record<string, string> = refusal.status === 401
			? { 'WWW-Authenticate': mcpWwwAuthenticate(c.req.url, mcpAudience(c.env), !!c.req.header('Authorization')) }
			: {};
		return c.json({ error: refusal.message }, refusal.status, headers);
	}
	if (await isMcpRateLimited(c.env, payload!, 'mcp')) {
		return c.json({ error: MCP_RATE_LIMITED_MESSAGE }, 429, { 'Retry-After': String(MCP_RATE_LIMIT_PERIOD_SECONDS) });
	}
	// Reject an oversized body before parsing it (the read tools take a few short strings): first by the declared
	// length, then by counting the bytes as they are read.
	const declaredLength = Number(c.req.header('Content-Length') ?? '0');
	if (Number.isFinite(declaredLength) && declaredLength > MCP_MAX_SUBMIT_BODY_BYTES) {
		return c.json({ error: 'Request body too large' }, 413);
	}
	const authorization = c.req.header('Authorization') ?? '';
	let body: unknown;
	try {
		const text = await readCappedText(c.req.raw, MCP_MAX_SUBMIT_BODY_BYTES);
		if (text === undefined) {
			return c.json({ error: 'Request body too large' }, 413);
		}
		body = JSON.parse(text);
		if (new TextEncoder().encode(text).byteLength > MCP_MAX_BODY_BYTES &&
			!['discovery_submit', 'proposal_submit'].includes(String((body as { params?: { name?: unknown } } | null)?.params?.name))) {
			return c.json({ error: 'Request body too large' }, 413);
		}
	} catch {
		return c.json({ jsonrpc: '2.0', id: null, error: { code: JSON_RPC_ERRORS.parse, message: 'Parse error' } }, 400);
	}
	const caller = {
		clientId: payload!.azp || payload!.sub || 'unknown',
		subject: payload!.sub,
		requestIp: c.req.header('CF-Connecting-IP'),
		workerVersion: openApiDocumentVersion
	};
	const reply = await handleMcpPayload(body, {
		serverInfo: { name: 'cultpodcasts-api', version: openApiDocumentVersion },
		...(supervised ? { offers: (name: string) => isMcpDiscoveryToolName(name) || isMcpProposalToolName(name) || MCP_SUPERVISED_READ_TOOLS.includes(name) } : {}),
		audit: auditReadTools(c.env.mcpAuditDB, caller),
		write: (name, args) => callMcpWriteTool(name, args, {
			db: c.env.mcpAuditDB, payload: payload!, caller, request: c.req, env: c.env
		}),
		discovery: (name, args) => callMcpDiscoveryTool(name, args, {
			db: c.env.mcpAuditDB, payload: payload!, caller,
			dispatch: async (path, json) => app.fetch(markMcpDiscoveryRequest(new Request(new URL(path, c.req.url), {
				method: json === undefined ? 'GET' : 'POST',
				headers: { Authorization: authorization, ...(json === undefined ? {} : { 'Content-Type': 'application/json' }) },
				body: json === undefined ? undefined : JSON.stringify(json)
			})), c.env)
		}),
		proposals: (name, args) => callMcpProposalTool(name, args, {
			db: c.env.mcpAuditDB, payload: payload!, caller,
			dispatch: async (path, json) => app.fetch(markMcpProposalRequest(new Request(new URL(path, c.req.url), {
				method: json === undefined ? 'GET' : 'POST',
				headers: { Authorization: authorization, ...(json === undefined ? {} : { 'Content-Type': 'application/json' }) },
				body: json === undefined ? undefined : JSON.stringify(json)
			})), c.env)
		}),
		dispatch: async (path) => {
			const read = new Request(new URL(path, c.req.url), { method: 'GET', headers: { Authorization: authorization } });
			// Only an offered tool gets here, so for a supervised sign-in this is one of its read tools' calls.
			return app.fetch(supervised ? markMcpSupervisedReadRequest(read) : read, c.env);
		}
	});
	if (reply === null) {
		return c.newResponse(null, 202);
	}
	return c.json(reply.body, reply.status as 200);
});
app.route(MCP_PATH, mcpApp);

app.get('/docs', (c) => {
	return c.html(buildDocsPageHtml({
		auth0Issuer: normalizeIssuer(c.env.auth0Issuer),
		auth0Audience: trimValue(c.env.auth0Audience),
		auth0ClientId: trimValue(c.env.auth0ClientId),
		apiEnvironment: resolveApiEnvironment(
			c.env.apiEnvironment,
			new URL(c.req.url).hostname
		)
	}));
});

const openapi = fromHono(app, {
	docs_url: null,
	openapi_url: '/openapi.json',
	schema: {
		info: {
			title: 'Cult Podcasts API',
			version: openApiDocumentVersion
		},
		tags: openApiTagDefinitions
	}
});
registerBearerAuthScheme(
	(openapi as unknown as {
		registry: Parameters<typeof registerBearerAuthScheme>[0];
	}).registry
);

registerOpenApiRoutes(openapi);

export default {
	fetch: app.fetch,
	async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext) {
		if (controller?.cron === SEARCH_PROBE_CRON) {
			ctx.waitUntil(runSearchProbe(env));
			return;
		}
		ctx.waitUntil(pruneHeroCurationScheduled(env));
		if (env.mcpAuditDB) {
			ctx.waitUntil(purgeMcpAudit(env.mcpAuditDB, openApiDocumentVersion)
				.catch((error) => console.error('mcp audit: purge failed', error)));
		}
	}
};
export {
	ProfileDurableObject,
	ProfileDurableObjectLegacy,
	HeroCurationDurableObject,
	DiscoveryCurationDurableObject
};