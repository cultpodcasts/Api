# Cult Podcasts API Worker — agent notes

Cloudflare Worker gateway (`api` / `api-preview`) in front of Azure Functions (`api-infra`).

## No deploys (HARD)

**Never** run `wrangler deploy` / `npm run deploy` (preview or production) unless the user
explicitly names that exact deploy in the current conversation. Git push to a PR branch is OK
when asked; do not treat “enable” / “ship” / feature flips as deploy approval.

- Rule: [`.cursor/rules/no-api-website-deploys.mdc`](.cursor/rules/no-api-website-deploys.mdc)

## Auth0 permissions (Worker)

JWT **`permissions[]`** and OAuth **`scope`** are checked via `hasPermission` (not ID-token roles). Submit/lookup Azure gate: `canCallAzureSubmitBackend` in `src/submitAccess.ts` (`submit` or `curate`).

- Cross-repo map: [`website/cultpodcasts/docs/auth0-roles-and-permissions.md`](../website/cultpodcasts/docs/auth0-roles-and-permissions.md)

## Planned catalogue content types epic (not scheduled)

Separate TvShow / **Film** (made-as-film one-off, cinema or TV; no parent) / News Cosmos containers + unified search `contentKind` (`Episode | TvShowEpisode | Film | NewsReport`). Worker search passthrough, kind-aware page-details/shortener, and new proxy routes — **planning only** until a phase is explicitly started. Phase 0 sign-off 2026-09-23. Do not use product name Movie.

RPP docs:

- Epic: `RedditPodcastPoster/docs/catalogue-content-types-epic.md`
- Search storage impact: `RedditPodcastPoster/docs/catalogue-content-types-search-storage-impact.md`

## Preview ↔ production secrets (HARD)

Any new Worker secret for preview/staging **must** also be planned for production.

- Rule: [`.cursor/rules/preview-production-secrets-parity.mdc`](.cursor/rules/preview-production-secrets-parity.mdc)
- Docs: [`docs/worker-secrets.md`](docs/worker-secrets.md)
- PR body **must** include `## Config / secrets` with **secret names** (never values)
- Parity check: `pwsh ./scripts/assert-secrets-example-parity.ps1`
- Live production secrets go on top-level Worker **`api`** (`set-secrets-production.ps1` / `--env=`). Do **not** use `--env production` (that is `api-production`, not serving `api.cultpodcasts.com`).

## Public metadata comes from search (HARD)

Film, TV show and news details, links included, reach public pages through search. If search does not have them yet, the feature waits. Do not build another file or web address for them. What already exists stays.

## CQRS (HARD)

A command changes state and returns an acknowledgement (empty 202) or a command outcome. It does not return the resource read model. A query returns the read model and changes nothing.

The Worker proxies that contract. OpenAPI for an acknowledgement is an empty body. Do not document or require a resource body on an acknowledgement. A proxied command that returns the resource is a CQRS breach. After an acknowledgement, the client GETs the resource.

Authoritative: `RedditPodcastPoster/Cloud/Api/architecture.md` § CQRS.

## Streaming submit orchestration (contracts)

Cross-repo streaming ingest (membership `service`, prepare HTML fetch, BR allowlist): canonical fixture + rules in [`docs/streaming-submit-orchestration.md`](docs/streaming-submit-orchestration.md). Prefer GitHub Packages `@cultpodcasts/streaming-submit-contract` ([`docs/contract-publish.md`](docs/contract-publish.md)); do not fork enums.

## Version

Semver patch (or higher) in `package.json` + `package-lock.json` on every shipping PR. A new cross-client contract is a **minor** bump.

## Review gate (HARD, cultpodcasts/RedditPodcastPoster#1507 / #1563 / #1754)

`.github/workflows/review-gate.yml` publishes the commit status `review-gate` on every PR head SHA, mirrored byte-identical from RedditPodcastPoster (#1555 / #1754 / #1755; this repo: #368). A head is acceptable only when a trusted account (OWNER, MEMBER or COLLABORATOR) posts a PR comment or review whose rendered text has `Acceptable to merge on head <full 40-char head sha>` on its own line plus substantive review text (200+ characters, 25+ distinct words). The hidden marker and a bare Approve never turn it green; raw HTML beyond the small allow-list fails closed. Pure merge-from-base tips carry an earlier visible acceptance. Only the reviewer posts the verdict and adds `review-acceptable`; the implementor never does. Change the gate here only by re-mirroring RPP. This is a process interlock, not a security boundary: the reviewer, implementor and Jon all post as OWNER, so "only the reviewer posts the verdict" is enforced by agent rules, not GitHub. The job is named `publish-status` so the only thing called `review-gate` is the commit status.

- Authoritative rule, reviewer steps and carry rules: [RedditPodcastPoster `AGENTS.md` § Review gate (HARD)](https://github.com/cultpodcasts/RedditPodcastPoster/blob/main/AGENTS.md#review-gate-hard-cultpodcastsredditpodcastposter1507--1563)
- Tests: `.github/scripts/review-gate.test.cjs`, `.github/scripts/merge-only-tip.test.cjs` (`node --test '.github/scripts/*.test.cjs'`, run by `workflow-scripts-test.yml`)
- `main` is protected: `review-gate` is a required status check (source GitHub Actions, app 15368), strict, `enforce_admins` on; no required PR reviews, no force pushes or deletions, no rulesets. `test` and `workflow-scripts-test` are not required contexts; changing protection needs Jon's OK.

## Linking PRs to tickets (HARD)

- Every PR for a ticket links it with a **closing keyword** so it shows under the issue's **Development** panel: same repo `Closes #N`; another repo `Closes cultpodcasts/<repo>#N` (e.g. Api / website companions of an RPP ticket: `Closes cultpodcasts/RedditPodcastPoster#N`). Do **not** use `Refs` for the ticket a PR delivers — `Refs` PRs are invisible under Development.
- A ticket with PRs in several repos stays **open until ALL of its PRs are merged**. GitHub closes it on the first `Closes` merge; `.github/workflows/issue-close-sibling-guard.yml` (mirrored in RedditPodcastPoster, Api and website) reopens it while any PR for it is still open (Development links, cross-references incl. `Refs`, trio search) and restores the board card to In Progress (cultpodcasts/RedditPodcastPoster#1423).
- List companion PRs in the PR body (`Companions: cultpodcasts/Api#…, cultpodcasts/website#…`) with the merge order.

## Cursor Cloud specific instructions <!-- pragma: allowlist secret -->

Multi-repo workspace: this repo is at `/agent/repos/api` alongside `/agent/repos/website` and <!-- pragma: allowlist secret -->
`/agent/repos/redditpodcastposter`. The startup update script runs `npm ci` + `./build.sh` <!-- pragma: allowlist secret -->
(`prisma generate`) here. <!-- pragma: allowlist secret -->
`npm ci` needs `NODE_AUTH_TOKEN` (classic GitHub PAT with **only** `read:packages`, with an expiry) for the private `@cultpodcasts/contracts` package (`.npmrc`; `docs/openapi-schemas-from-csharp.md`; scope, rotation and Dependabot in `docs/workers-builds-deploy.md`). <!-- pragma: allowlist secret -->

- **HARD**: Never use the `pin-github-identity` skill (or `GH_TOKEN` process-override from `gh auth token --user …`) on Cursor Cloud / Cloud Agent VMs; GitHub identity is whatever Cursor assigned to the run. <!-- pragma: allowlist secret -->
- **Node**: the app needs Node 22.22.3 (installed via nvm). Login shells (`bash -lc`, tmux) get it <!-- pragma: allowlist secret -->
  from `~/.bashrc`. The sandbox ships an older `/exec-daemon/node` (22.14.0) that shadows PATH in <!-- pragma: allowlist secret -->
  bare non-login shells — prefer `bash -lc "…"` or prepend `$HOME/.nvm/versions/node/v22.22.3/bin`. <!-- pragma: allowlist secret -->
- **Local dev**: `npm run start` serves the Worker at `https://127.0.0.1:8787` and requires <!-- pragma: allowlist secret -->
  `.cert/dev-cert.pem` + `.cert/dev-key.pem` (self-signed, gitignored, persisted in the snapshot). <!-- pragma: allowlist secret -->
  If missing, regenerate a SAN cert for `local.cultpodcasts.com`, `localhost`, `127.0.0.1`. A hosts <!-- pragma: allowlist secret -->
  entry `127.0.0.1 local.cultpodcasts.com` is set so the website can reach the worker by hostname. <!-- pragma: allowlist secret -->
- **Local bindings/data**: D1/KV/R2/DO/Analytics all run under Miniflare (`--env local`), but the <!-- pragma: allowlist secret -->
  buckets are empty. Self-contained endpoints work offline: `GET /og-image?u=<img>&a=wide&t=<title>&pl=spotify,apple` <!-- pragma: allowlist secret -->
  returns a composed 1200×630 PNG; `GET /docs` (302→Swagger). `/homepage`, `/subjects`, `/search` <!-- pragma: allowlist secret -->
  etc. need seeded R2 or the Azure Functions backend + secrets. To demo homepage content locally, <!-- pragma: allowlist secret -->
  seed the R2 `content/homepage` object: `npx wrangler r2 object put content/homepage --file=<json> --local` <!-- pragma: allowlist secret -->
  (shape: `{ recentEpisodes: HomepageEpisode[], episodeCount, totalDuration }`). <!-- pragma: allowlist secret -->
- Never deploy (see the No-deploys rule); local `wrangler dev` only. <!-- pragma: allowlist secret -->
