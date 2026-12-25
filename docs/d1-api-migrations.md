# Applying D1 migrations to `cultpodcasts-api`

The files in `migrations/` belong to the `cultpodcasts-api` D1 database (binding `apiDB`). No workflow applies them:
an operator does, from a checkout of `main`.

| Migration | Does | Needed by |
|-----------|------|-----------|
| `0001_init.sql` | Creates `Submissions` | Signed-out submit |
| `0002_submissions_promoted_at.sql` | Adds `Submissions.promotedAt` | The `/signed-out-submissions` routes |
| `0003_submissions_dismissed_at.sql` | Adds `Submissions.dismissedAt` | `POST /signed-out-submissions/{id}/dismiss` (the list works without it) |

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
