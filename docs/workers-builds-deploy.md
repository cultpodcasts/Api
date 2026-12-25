# Workers Builds (Api)

Api Builds only publishes Api. US scrape Workers are separate local/ops deploys (one Builds project = one Worker name).

| Worker | Git Builds (as of 2026-12-13) | Typical deploy command |
|--------|-------------------------------|------------------------|
| **api** | Connected: production `api` auto-deploys from `main` via Workers Builds | `npm run deploy:production` (applies D1 migrations first; [owner setup](d1-api-migrations.md#one-off-owner-setup)). Until that is set: `npx wrangler deploy` |
| **api-preview** | Connected (`main` + PR branches) | `npx wrangler deploy --env preview` or `npm run deploy -- --env preview` |

Evidence for **api** (2026-12-13): Api#362 merged on 12 Dec 2026 at 17:46 UTC and the production `api` Worker deployed at 17:48 UTC as version `7db366c8` via Workers Builds from `main`. Production `api` has been observed to deploy within minutes (Api#362: merged 17:46 UTC, deployed 17:48 UTC as version `7db366c8`; Workers Builds: `api` check run success on the merge commit).

The `streaming-scrape-us` and `streaming-scrape-us-preview` Builds state is **unverified since 2026-11-21**, when only the preview twin was recorded as connected and production `streaming-scrape-us` had no Builds trigger. Check the dashboard before relying on either. The search Worker (`search` / `search-preview`) is not a Workers Builds project: it deploys from `.github/workflows/search-stack.yml` (`wrangler.search.jsonc`).

## Build variable: `NODE_AUTH_TOKEN` (required)

`npm ci` installs the private `@cultpodcasts/contracts` package from GitHub Packages (`.npmrc`, RedditPodcastPoster#1502). Each Workers Builds project that builds this repo (**api**, **api-preview**, **streaming-scrape-us** and **streaming-scrape-us-preview**) needs a **build** variable (secret) named `NODE_AUTH_TOKEN`: a GitHub PAT with `read:packages`. It is a build-time variable (Settings → Build → Variables and secrets), not a Worker runtime secret. Without it the build fails at `npm ci` with 401/403 and the previous deployment keeps serving. Set it on both the **Production** and **Preview** build settings (PR branches use Preview, which has its own variables list). **api** (production, confirmed 2026-12-13) and **api-preview** are connected to Workers Builds, so both need it on Production and Preview build settings. The two `streaming-scrape-us` projects were last recorded on 2026-11-21 (only **streaming-scrape-us-preview** connected; production had no Builds trigger) and are unverified since then: set it on any that is connected.

**PAT scope and expiry.** Use a **classic** PAT with **only** `read:packages` (no `repo`, no `write:packages`) and an expiry. The same token is the `NODE_AUTH_TOKEN` Actions secret, and `search-stack.yml` deliberately passes it to the `npm ci` step whose dependency install scripts run (all other secrets are blanked there; `--ignore-scripts` is not an option because wrangler needs `workerd`'s postinstall), so a malicious install script could read it. Keeping it read-only on packages limits that to reading `@cultpodcasts` packages. When it expires, rotate it everywhere at once: the Actions secret (plus a Dependabot secret, `gh secret set NODE_AUTH_TOKEN -R cultpodcasts/Api --app dependabot`, if Dependabot PRs need `npm ci`) and each Builds project's build variable, Production and Preview build settings.

Consuming `@cultpodcasts/contracts` (above) is live. What is still deferred is *publishing this repo's own* streaming-submit contract: do **not** wire `deploy:*:with-contract` into Builds ([`contract-publish.md`](./contract-publish.md)).

## US scrape (product geo prepare)

| Worker | Role |
|--------|------|
| **streaming-scrape-us** (prod) | Live geo prepare for top-level **`api`** (`SCRAPE_US`) — keep deployed |
| **streaming-scrape-us-preview** | Preview twin for **`api-preview`** — keep deployed like api-preview |

Survey (`POST /ops/streaming-scrape-survey`) does **not** deploy or tear down these Workers. They are product regional scrape Workers, not survey-only.

```powershell
npm run deploy:scrape-us:preview   # preview twin (before api-preview needs SCRAPE_US)
npm run deploy:scrape-us           # production — only when explicitly requested
```

Config: root `wrangler.streaming-scrape-us.jsonc`.

## Survey (local → deployed Api)

```powershell
npm run survey:streaming-scrape -- `
  -ApiBaseUrl https://api-preview.jonbreen.workers.dev `
  -SecretsFile ./scripts/local-secrets.preview.env `
  -ExpectedEdgeLocs GB -ExpectedEdgeColos LHR `
  -IncludeUsFetch -ExpectedUsColos IAD
```

`-IncludeUsFetch` requires `streaming-scrape-us-preview` already bound as `SCRAPE_US` on api-preview. Compare: `npm run survey:compare-contract`. Skill: `.cursor/skills/streaming-scrape-survey/SKILL.md`.
