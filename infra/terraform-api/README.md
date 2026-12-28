# API Terraform stack

Infrastructure of the `api` Worker that Terraform owns: today one D1 database, `cultpodcasts-mcp-audit`, the MCP audit
log (cultpodcasts/Api#559). It is separate from the search stacks in [`../terraform`](../terraform): its own root,
HCP workspace and workflow, and it never gates a search or Worker deploy. Terraform creates the database only; the
`api` deploy applies `migrations-mcp-audit/` and wrangler owns the binding.

## Workflow ([`api-stack.yml`](../../.github/workflows/api-stack.yml))

| Run | What it does |
|-----|--------------|
| PR touching this folder or the workflow | fmt, validate, production **plan** and guard (read token). Never applies |
| Merge to `main` | nothing |
| Manual run on `main` | plan and guard, then, after approval in `cloudflare-production`, re-plan, guard and apply |

Protection: `prevent_destroy` on the database, and the plan guard
([`../terraform/scripts/plan-guard.mjs`](../terraform/scripts/plan-guard.mjs)) refuses any delete or replace, and any
create unless the manual run ticks **`allow_d1_create`**. No workflow runs destroy.

The first apply is a create, so the PR that adds the database shows a red guard. After the merge, run the workflow on
`main` with `allow_d1_create`, check that the plan creates that one database and nothing else, and approve. The id is
the `mcp_audit_database_id` output in the apply log (see
[`../../docs/mcp-read-tools.md`](../../docs/mcp-read-tools.md) for the binding).

## What Jon sets up

- HCP Terraform, organisation `cultpodcasts`: workspace **`cultpodcasts-api-d1`**, CLI-driven, **Execution Mode:
  Local**, no variables. The team behind `TF_TOKEN_APP_TERRAFORM_IO` must be able to write it.
- Nothing else new: the repo secrets `TF_TOKEN_APP_TERRAFORM_IO` and `TF_PLAN_CLOUDFLARE_API_TOKEN` (D1 Read), and the
  `cloudflare-production` environment (required reviewer, `main` only) with `TF_APPLY_CLOUDFLARE_API_TOKEN` (D1 Edit),
  are the ones the search stack already documents.
