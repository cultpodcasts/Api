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
| Manual run on `main` | plan and guard, then, after approval in `cloudflare-api-production`, re-plan, guard and apply |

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
- Cloudflare API token (Custom), account `bae3f835f19899c6eee1ec48f2d658cf` only, with **Account, D1, Edit** and nothing
  else. It is used by this stack's apply alone.
- GitHub environment **`cloudflare-api-production`**: **Required reviewers: Jon**, deployment branches `main` only,
  secret **`TF_API_APPLY_CLOUDFLARE_API_TOKEN`** holding that token. Create it as an environment secret only; the
  workflow fails if it can see it elsewhere.

Plans use the existing repo secrets `TF_TOKEN_APP_TERRAFORM_IO` and `TF_PLAN_CLOUDFLARE_API_TOKEN` (D1 Read).

The separate token and approval separate who can change this stack, not who can read the data: Cloudflare D1
permissions cover every database in the account, so this token can edit the other D1 databases, and other tokens with
D1 access can read the audit log.
