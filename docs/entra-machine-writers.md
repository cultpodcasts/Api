# Entra tokens for the Azure Functions' writer routes

[cultpodcasts/RedditPodcastPoster#1918](https://github.com/cultpodcasts/RedditPodcastPoster/issues/1918). The Azure Functions
can call the api Worker with a Microsoft Entra ID token from their user-assigned managed identity instead of an Auth0
machine-to-machine token. No secret is created anywhere. Auth0 tokens keep working on every route.

## What the Worker accepts

| Route | Entra app role |
|-------|----------------|
| `POST /search/admin/docs`, `GET /search/admin/docs/inventory`, `GET /search/admin/rebuild`, `POST /search/admin/rebuild/{action}` | `SearchIndex.Write` |
| `GET /hero-curation/episodes`, `POST /hero-curation/episodes` | `HeroCuration.Write` |

The token must be signed by the tenant and have `iss` = `https://login.microsoftonline.com/{tenantId}/v2.0`,
`aud` = the app registration's client id, `tid` = the tenant id, `azp` = the managed identity's client id, and the
route's role in `roles`. A token that fails a check is 401; a valid token without the role is 403. On every other
route an Entra token is refused like any token Auth0 did not issue.

Entra acceptance is **off** unless all three Worker vars are set. Code: `src/entraToken.ts`, `src/entraWriterAuth.ts`.
Signing keys are cached for 24 hours and refetched on an unknown `kid` at most every 5 minutes.

## One-time setup

PowerShell 7 (`pwsh`) and the Azure CLI. You need to be able to register applications and grant app roles
(for example Cloud Application Administrator) and to read the `AutomatedInfra` resource group. Run the blocks once,
in one PowerShell session. Do not re-run the create commands after a partial failure; continue from the failed line.

```powershell
az login
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true

$work = New-Item -ItemType Directory -Force (Join-Path $env:TEMP 'cultpodcasts-entra')

# 1. App registration: single tenant, v2 access tokens, two application roles.
$searchRoleId = [guid]::NewGuid().ToString()
$heroRoleId = [guid]::NewGuid().ToString()
$rolesFile = Join-Path $work 'app-roles.json'
ConvertTo-Json -Depth 4 -InputObject @(
    @{ id = $searchRoleId; value = 'SearchIndex.Write'; displayName = 'SearchIndex.Write'
       description = 'Write the search index through the api Worker'; allowedMemberTypes = @('Application'); isEnabled = $true },
    @{ id = $heroRoleId; value = 'HeroCuration.Write'; displayName = 'HeroCuration.Write'
       description = 'Read and append hero episodes through the api Worker'; allowedMemberTypes = @('Application'); isEnabled = $true }
) | Set-Content -Path $rolesFile -Encoding utf8NoBOM

$appId = az ad app create --display-name 'cultpodcasts-api-worker' --sign-in-audience AzureADMyOrg `
    --requested-access-token-version 2 --app-roles "@$rolesFile" --query appId -o tsv
az ad app update --id $appId --identifier-uris "api://$appId"

# 2. Service principal that only assigned callers can get a token for.
$resourceSpId = az ad sp create --id $appId --query id -o tsv
az ad sp update --id $resourceSpId --set appRoleAssignmentRequired=true

# 3. The Functions' user-assigned identity, and both roles for it.
$identity = az identity show -g AutomatedInfra -n user-assigned-identity-data-owner `
    --query '{clientId:clientId, principalId:principalId}' -o json | ConvertFrom-Json

foreach ($roleId in @($searchRoleId, $heroRoleId)) {
    $bodyFile = Join-Path $work 'assignment.json'
    @{ principalId = $identity.principalId; resourceId = $resourceSpId; appRoleId = $roleId } |
        ConvertTo-Json | Set-Content -Path $bodyFile -Encoding utf8NoBOM
    az rest --method POST `
        --url "https://graph.microsoft.com/v1.0/servicePrincipals/$resourceSpId/appRoleAssignedTo" `
        --headers 'Content-Type=application/json' --body "@$bodyFile"
}

# 4. The three values (none is a secret).
"entraTenantId       = $(az account show --query tenantId -o tsv)"
"entraAudience       = $appId"
"entraWriterClientId = $($identity.clientId)"
"RPP scope           = api://$appId/.default"
```

If `az ad sp create` or the role assignment fails because the new object is not found yet, wait a minute and re-run
that line.

Check the registration and both assignments:

```powershell
az ad app show --id $appId --query '{uris:identifierUris, version:api.requestedAccessTokenVersion, roles:appRoles[].value}'
az rest --method GET --url "https://graph.microsoft.com/v1.0/servicePrincipals/$resourceSpId/appRoleAssignedTo"
```

Expect `version` 2, both roles, and two assignments for `user-assigned-identity-data-owner`.

## Where each value goes

| Value | Where |
|-------|-------|
| `entraTenantId` | `wrangler.jsonc` top-level `vars.entraTenantId` (Worker `api`) |
| `entraAudience` | `wrangler.jsonc` top-level `vars.entraAudience` |
| `entraWriterClientId` | `wrangler.jsonc` top-level `vars.entraWriterClientId` |
| `api://<appId>/.default` | RedditPodcastPoster `Infrastructure/functions.bicepparam` `entraApiScope` (app setting `entra__Scope` on the api and indexer apps) |

Change the Worker vars in `wrangler.jsonc` and ship them as a normal PR: a value typed into the Cloudflare dashboard
is overwritten by the next deploy. `env.preview.vars` stays empty (there are no preview Functions). The identity's
client id app setting (`entra__ManagedIdentityClientId`) comes from the bicep, not from you.

## Rollout order

1. Run the setup above. Assign the roles **before** the Functions ask for a token: a managed identity token is cached
   for up to 24 hours and keeps the roles it was issued with.
2. Deploy the api Worker with this code and empty vars. Nothing changes.
3. Fill the three Worker vars and deploy the api Worker. Auth0 still works; the Functions are still on Auth0.
4. In RedditPodcastPoster, set `entraApiScope` and run **Provision and Deploy** with `run_provision`.

## Rollback

Set `entraApiScope` back to empty and provision: the Functions use Auth0 again. Only then, if wanted, empty the three
Worker vars and deploy. Emptying the Worker vars first makes the Functions' Entra calls 401.

To withdraw access in Entra, delete the role assignment. Tokens already issued stay valid until they expire.

## Verification

After step 4, in the api Worker's logs (Workers Logs):

- after the next search push: `search_admin.ok` for `searchAdminDocs`;
- after the next hero promotion: `hero_curation.append_ok`;
- no `entra.*` events. `entra.jwt_invalid` carries `reason` (`azp`, `tid`, or `invalid_token` for audience, issuer,
  signature or expiry); `entra.forbidden` means the role is not in the token; `entra.keys_unavailable` means the
  Worker could not read Entra's signing keys.

In the Functions' logs, `Api Worker token source ...` says which source is in use. A request to
`POST https://api.cultpodcasts.com/search/admin/docs` with no token is still 401.
