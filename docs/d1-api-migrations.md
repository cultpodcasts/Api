# Applying D1 migrations to `cultpodcasts-api`

The files in `migrations/` belong to the `cultpodcasts-api` D1 database (binding `apiDB`). The production deploy of
the `api` Worker applies pending files before the new Worker goes live, once the owner has done the
[one-off setup](#one-off-owner-setup). Until then an operator applies them [by hand](#applying-by-hand).

| Migration | Does | Needed by |
|-----------|------|-----------|
| `0001_init.sql` | Creates `Submissions` | Signed-out submit |
| `0002_submissions_promoted_at.sql` | Adds `Submissions.promotedAt` | The `/signed-out-submissions` routes |
| `0003_submissions_dismissed_at.sql` | Adds `Submissions.dismissedAt` | `POST /signed-out-submissions/{id}/dismiss` (the list works without it) |
| `0004_proposals.sql` | Creates `proposals` | The `/proposals` routes and the proposal MCP tools (503 without it) |

## Rules

- **Migrations are additive.** The Worker already running keeps serving while they apply, and stays if the deploy
  then fails. Add tables, indexes, and columns that are nullable or have a default. Do not drop, rename or delete;
  do that in a later release, once no deployed Worker uses the thing.
- **Never edit an applied file.** Add the next numbered one.
- **Production only.** `api-preview` binds the **same** database, so preview and PR builds never apply migrations.
  A PR that needs a new column must work without it until the merge to `main` is deployed.

## The production deploy

The `api` project in Workers Builds runs `npm run deploy:production`
([`scripts/deploy-production.mjs`](../scripts/deploy-production.mjs)):

1. `wrangler d1 migrations apply cultpodcasts-api --remote`
2. `wrangler d1 migrations apply cultpodcasts-mcp-audit --remote`, for the `mcpAuditDB` binding of `wrangler.jsonc`
   ([mcp-read-tools.md](mcp-read-tools.md#audit-log-api412))
3. `wrangler deploy`, only if the steps before succeeded. A failed migration stops the deploy.

It refuses, applying and deploying nothing, unless it is a Workers Build (`WORKERS_CI=1`) of branch `main` for the
`api` Worker, with no arguments and no `CLOUDFLARE_ENV`. Only the `api` project is configured to run it:
`api-preview` keeps `npx wrangler deploy --env preview`.

## One-off owner setup

In this order. Switching the command before the first two would make production deploys fail or act on a wrong
migration history.

1. **Confirm the remote history** (below, steps 1 and 2): nothing already applied may be listed as pending,
   `0001_init.sql` in particular.
2. **Give the build token D1 access.** Workers Builds' default API token has no D1 permission. In the `api`
   project, under Settings, Build, API token, use a token that also has **Account, D1, Edit**.
3. **Change the deploy command** of the `api` project only, from `npx wrangler deploy` to
   `npm run deploy:production`. Leave `api-preview` and the non-production branch command as they are.
4. Check the next build log of `main` for the migration step before the deploy.

To roll back, restore `npx wrangler deploy`.

## Applying by hand

From a checkout of `main`:

1. List what is pending:

   ```powershell
   npx wrangler d1 migrations list cultpodcasts-api --remote
   ```

2. If `0001_init.sql` is listed as pending, **stop: do not apply blindly**. It creates `Submissions` without
   `IF NOT EXISTS`, so it fails on a database that already has the table. Check the remote schema and the migration
   history first.

3. Otherwise apply:

   ```powershell
   npx wrangler d1 migrations apply cultpodcasts-api --remote
   ```

The audit database (`migrations-mcp-audit/`, see [mcp-read-tools.md](mcp-read-tools.md)) and the search database
(`workers/search/migrations/`) are separate.
