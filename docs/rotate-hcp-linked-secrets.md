# Rotating the CI secrets linked to HCP Terraform (Api#410)

Script: [`scripts/rotate-hcp-linked-secrets.ps1`](../scripts/rotate-hcp-linked-secrets.ps1). **A person runs it.** Agents
and workflows never rotate, create or enter credentials. No value goes into a PR, ticket, comment or log.

HashiCorp's bulletin for this (HCSEC-2026-64, as updated on 17 December 2026 and read again on 28 December) does not ask
customers to rotate. This is Jon's decision to rotate anyway.

## What is rotated

| GitHub secret | Where | How | Old value |
|---|---|---|---|
| `TF_TOKEN_APP_TERRAFORM_IO` | repository | new HCP team token | stays valid until you delete it |
| `TF_PLAN_CLOUDFLARE_API_TOKEN` | repository | `cf user tokens roll` | dies at once |
| `TF_PREVIEW_CLOUDFLARE_API_TOKEN` | environment `cloudflare-preview` | `cf user tokens roll` | dies at once |
| `TF_APPLY_CLOUDFLARE_API_TOKEN` | environment `cloudflare-production` | `cf user tokens roll` | dies at once |
| `TF_AUTH0_CLIENT_SECRET` | environment `cloudflare-preview` (staging tenant) | Auth0 rotate-secret | dies within about 30 s |
| `TF_AUTH0_CLIENT_SECRET` | environment `cloudflare-production` (production tenant) | Auth0 rotate-secret | dies within about 30 s |

Rolling a Cloudflare token keeps its permissions and id. Auth0 domain and client id do not change. The RPP and website
repositories' secrets are not covered.

## Before

- A quiet moment: no unfinished `Search stack` or `Auth0 stack` run, including one waiting for approval (the script
  checks the latest 100 of each), no search flip window. Do not start or approve a run until the script has finished.
- PowerShell 7.2 or later, `gh` signed in as `cultpodcasts` (the script never switches accounts), and for Cloudflare the
  `cf` CLI signed in with your own login. If `CLOUDFLARE_API_TOKEN` is set in the shell, `cf` may use it instead of your
  login: clear it first.
- **HCP:** in the HCP UI (organisation `cultpodcasts`), find which token CI uses.
  - A **team token**: note the team id (`team-...`) and have a token that may manage that team.
  - A **user token** (User Settings, Tokens): the script cannot do this one. Create a new token there, run
    `gh secret set TF_TOKEN_APP_TERRAFORM_IO --repo cultpodcasts/Api`, paste it at the prompt, and leave `HCP` out of
    `-Only`.
- **Cloudflare:** the three token ids (`cf user tokens list` shows ids and names, not values).
- **Auth0**, per tenant: the Terraform management app's domain (`<tenant>.<region>.auth0.com`) and client id, and a
  Management API token with `update:client_keys` (Dashboard, Applications, APIs, Auth0 Management API, API Explorer).

## Run

```powershell
./scripts/rotate-hcp-linked-secrets.ps1     # dry run: lists the plan, calls nothing

./scripts/rotate-hcp-linked-secrets.ps1 -Apply -Only HCP        -HcpTeamId team-...
./scripts/rotate-hcp-linked-secrets.ps1 -Apply -Only CLOUDFLARE -CfPlanTokenId ... -CfPreviewTokenId ... -CfApplyTokenId ...
./scripts/rotate-hcp-linked-secrets.ps1 -Apply -Only AUTH0      -Auth0DomainPreview ... -Auth0ClientIdPreview ... `
                                                               -Auth0DomainProduction ... -Auth0ClientIdProduction ...
```

One group at a time, in that order: HCP first, as nothing stops working while you check it. The script checks `gh`, the
secrets it will write and the running workflows, asks you to type `ROTATE`, then asks for the HCP and Auth0 management
tokens without showing them.

## If something fails

The script stops at the first failure and rotates nothing further. Running a group again is safe: it rotates those
secrets once more.

- **GitHub did not take a value:** the new value is on the clipboard (if the script says the clipboard could not be
  used, the value is lost: roll or rotate that one again). Run the `gh secret set` line the script prints,
  paste, then clear the clipboard (`Set-Clipboard -Value $null`; with clipboard history on, also Win+V, Clear all).
- **`cf` did not roll** (for example, your `cf` login may not be allowed to manage API tokens): roll the token in the
  dashboard (My Profile, API Tokens, the three dots, Roll) and set it with
  `gh secret set <name> --repo cultpodcasts/Api [--env <environment>]`, pasting at the prompt.
- **A value is lost:** roll or rotate that one again.

## After rotating

Re-run or start workflows and check each reads its secret. Not every secret can be proven without an apply:

| Proves | Do this |
|---|---|
| HCP token, Cloudflare plan token | Run `Search stack` by hand on `main`. The `production plan + guard` job goes green. **Reject** the approval that follows. |
| HCP token, staging Auth0 secret, preview Cloudflare token | Re-run the latest same-repository PR run of `Auth0 stack` and of `Search stack`. These apply to **staging and preview**; expect no changes. |
| Cloudflare apply token, production Auth0 secret | Only an approved production run does: `Search stack` or `Auth0 stack` by hand on `main`, then approve. It applies (and for search, deploys `main`). `Auth0 stack` has no plan-only run. Do it now if you accept that, or at the next production change. |

Then:

1. Delete the old HCP token (team or user settings).
2. Check in the HCP UI that the two state workspaces of each stack hold no variables you do not expect, and that the
   state history shows no change you did not make.
3. Nothing else should need revoking: rolling and rotating replace the value.

## Not rotated here: client secrets in Terraform state

State holds two more client secrets in each tenant, those of the `search-index-writer` and `mcp-read-tools` apps. The
bulletin reports no evidence that customer data in HCP Terraform was accessed, so this script leaves them. Rotating one
means rotating it in Auth0, updating whatever uses it, and letting Terraform refresh state: a separate change.

## Not verified

Written from the services' documentation and, for `cf`, the installed program's source (1.1.0). Nothing has been run
against the real services. **Unverified:**

- that your `cf` login may list and roll user API tokens;
- what `cf user tokens roll` prints in practice (expected: the new value as a JSON string);
- that your HCP plan allows a second team token (if not, the script stops with nothing changed: use the UI);
- that `cultpodcasts/Api`'s `gh` login may write environment secrets (if not, the value is left on the clipboard).
