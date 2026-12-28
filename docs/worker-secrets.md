# Cloudflare Worker secrets (Api)

Worker secrets (Search API key, Auth0 client id, Azure Functions origin, etc.) must **never** be committed to git.

## Preview ↔ production parity (required)

New secrets added for preview/staging **must** be mirrored for production. Forgetting this has caused production 500s on release (Aug 2026: supported-languages / title-casing endpoint secrets).

| Requirement | Detail |
|-------------|--------|
| Same **key names** | Preview and production `.env.example` files + both `set-secrets-*.ps1` lists |
| PR documents names | PR body section **`## Config / secrets`** lists every new secret **name** (never values) for preview **and** production |
| Deploy reads the PR | Before calling a release done / production switchover, set each named key on both Workers |
| Production switchover | Tick the PR checklist; do not treat “preview works” as production-ready until production keys are confirmed |
| Live production target | Top-level Worker **`api`** via `.\scripts\set-secrets-production.ps1` (`--env=`). **Not** `--env production` (`api-production`) |

Mechanical check:

```powershell
pwsh ./scripts/assert-secrets-example-parity.ps1
```

Agent rule: [`.cursor/rules/preview-production-secrets-parity.mdc`](../.cursor/rules/preview-production-secrets-parity.mdc).

## Preferred pattern

1. Copy the tracked example file:
   - Preview: `scripts/local-secrets.preview.env.example` → `scripts/local-secrets.preview.env`
   - Production: `scripts/local-secrets.production.env.example` → `scripts/local-secrets.production.env`
2. Fill real values in the `.env` copy (gitignored).
3. Run:
   - `.\scripts\set-secrets-preview.ps1` or `scripts\set-secrets-preview.cmd`
   - `.\scripts\set-secrets-production.ps1` or `scripts\set-secrets-production.cmd`

The scripts read `KEY=VALUE` lines and pipe each value to `npx wrangler secret put`:

- Preview → `--env preview` (`api-preview`)
- Production → top-level Worker `api` (`--env=` / no named env). **Not** `--env production` — that targets a separate `api-production` service that does not serve `api.cultpodcasts.com`.

Process environment variables with the same key names override file values if set.

## Browser Rendering allowlist

`browserRenderingServices` — comma-separated streaming ServiceKeys (e.g. `itvx`) that use CF Browser Rendering on prepare. Empty = no BR (all Azure `HttpClient`).

- **Secret** (not `wrangler.jsonc` vars) so deploys do not wipe dashboard/ops values.
- Same key in preview + production `.env.example` and both `set-secrets-*.ps1` lists (not in `$mustBeNonEmpty`).
- Local: also set in `.dev.vars` for `wrangler dev` if testing prepare locally.
- Recommended starting value: `itvx` (see `docs/streaming-submit-orchestration.md`).

### Related bindings (not secrets)

- `BROWSER` — Cloudflare Browser Rendering binding (`wrangler.jsonc` `browser.binding`)
- `StreamMeta` — KV namespace for prepare meta cache (`stream-meta:v2:<url>`)

## Restricted networks

`RESTRICTED_NETWORK_ASNS`: comma-separated network numbers, compared with `request.cf.asn`. A caller on a listed network
is served `/mcp`, `/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp` alone; other
`oauth-*` and `openid-configuration` probes get 404 and everything else 403, each logged as a warning
(`src/restrictedNetworks.ts`). Unset or empty: no change. Optional on `api` and `api-preview`.

Set it on the Worker as type **Secret** (a plain variable is wiped by the next deploy; a secret is kept), or with
`npx wrangler secret put RESTRICTED_NETWORK_ASNS --env=` (production) and `--env preview`. The upload scripts skip it
when it is empty. Never commit a value.

## Entra machine writers

`entraTenantId`, `entraAudience`, `entraWriterClientId`: all three or Entra tokens are not accepted. Optional on every
Worker; the upload scripts skip an empty one. `entraConsoleClientId` (optional, on top of those three) lets a
developer's Azure CLI token call `POST /hero-curation/episodes`; unset means off. Where the values come from, and the rollout:
[entra-machine-writers.md](entra-machine-writers.md).

## Search shadow soak page

`cfAnalyticsReadToken` — Cloudflare account API token with **only** `Account → Account Analytics → Read`,
scoped to the cultpodcasts account. Used by `/docs/search-shadow-soak` to read the soak's Analytics
Engine dataset through the SQL API ([Api #304](https://github.com/cultpodcasts/Api/issues/304)).

- Same key in preview + production `.env.example` and both `set-secrets-*.ps1` lists (not in `$mustBeNonEmpty`: the rest of the Worker works without it).
- `npx wrangler secret put cfAnalyticsReadToken --env=` (production `api`) and `--env preview` (`api-preview`).
- Non-secret companions in `wrangler.jsonc` `vars`: `cloudflareAccountId`, `searchShadowAnalyticsDataset`. Binding: `SearchShadowAnalytics` (Analytics Engine).
- Setup steps: `docs/search-shadow-soak.md` § Dashboard page.

## Local Wrangler / Pages vars

- `.dev.vars` — local Worker secrets for `wrangler dev` (gitignored). Copy keys from `scripts/local-secrets.preview.env.example` (includes `azureApiOrigin`; Azure Function *paths* are in `src/azureResources.ts`).
- `.env` — also gitignored; do not commit.

## Gitignore

These paths are ignored (do not track):

- `.dev.vars`
- `.env`
- `.env.*` (except `*.example` if added later under scripts)
- `scripts/local-secrets.*.env` (real values only; `*.env.example` is tracked)

Tracked scripts (`set-secrets-*.ps1` / `.cmd`) contain **no** real secrets or `*.azurewebsites.net` hosts — only loaders and placeholder examples.

## Azure Functions origin

The Worker does **not** store per-route Function URLs as secrets. RPP already publishes HTTP `Route` values.

| Secret | Role |
|--------|------|
| `azureApiOrigin` | Function app origin only, e.g. `https://api-infra.azurewebsites.net` (no path) |
| `overrideHost` | Optional host override (local Azure Functions). Empty in preview/production |

Lookup: `getEndpoint(Endpoint.tvShow, env)` → origin + `AzureResourcePaths` then `overrideHost` if set.

New catalogue types: add a path in `src/azureResources.ts`. Do **not** add another `secure*Endpoint` secret.

Azure HTTP is authenticated with the forwarded Auth0 JWT (Function URLs are not key-in-query). `apihost` / `apikey` remain Azure **Search**, not Functions. There is no `azureApiKey` secret — do not add one.

## Retired Cloudflare secrets

Worker source does not read `azureApiKey`, `gatewayKey`, `secureAdminTermsEndpoint`, or `securePodcastsEndpoint`. Delete them with:

```powershell
.\scripts\delete-retired-worker-secrets.ps1
```

After the origin-catalog Worker (`azureApiOrigin` + `src/azureResources.ts`) is live on an environment, drop leftover `secure*Endpoint` secrets there. Re-runs are safe (wrangler “not found” is ignored). It never deletes `apikey`, `apihost`, `azureApiOrigin`, Auth0, or `overrideHost`.

```powershell
# Both api-preview and top-level api
.\scripts\delete-retired-worker-secrets.ps1 -AfterOriginCutover

# One target
.\scripts\delete-retired-worker-secrets.ps1 -AfterOriginCutover -PreviewOnly
.\scripts\delete-retired-worker-secrets.ps1 -AfterOriginCutover -ProductionOnly
```

Oct 2026: preview and production both run the origin catalog; `secure*` delete already ran on both. Do **not** pass `-AfterOriginCutover` for an environment that still builds Azure URLs from `secureEpisodeEndpoint` / `securePodcastEndpoint` / ….

## After a historical plaintext leak

Rotate the Azure Cognitive Search API key (and any other exposed credentials) in Azure / Auth0, then re-run the set-secrets script from your local file.
