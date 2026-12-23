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
Signing keys are cached for 24 hours and refetched on an unknown `kid` at most every 5 minutes. A read times out after
5 seconds, and requests that need keys at the same time share it.

## One-time setup

PowerShell 7 (`pwsh`) and the Azure CLI. You need to be able to register applications and grant app roles
(for example Cloud Application Administrator) and to read the `AutomatedInfra` resource group.

Paste each block whole, in one PowerShell session. A block is a single `. { ... }` statement, so the first failed
check stops all of it (pasted line by line, PowerShell would carry on past an error) and its variables stay in the
session for the next block.

### 0. Sign in and check the tenant and subscription

Creates nothing. It shows where you are signed in, stops unless the Functions' identity is there and no
registration with this name exists, and asks you to confirm.

```powershell
az login
```

```powershell
. {
    function Assert-Az([string]$Step, $Value = 'no output expected') {
        if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace("$Value")) { throw "Stopped: $Step failed. Nothing after it ran." }
    }
    $ready = $false

    $account = az account show -o json | ConvertFrom-Json
    Assert-Az 'az account show' $account.tenantId
    "tenant       = $($account.tenantId) ($($account.tenantDefaultDomain))"
    "subscription = $($account.id) ($($account.name))"

    $identity = az identity show -g AutomatedInfra -n user-assigned-identity-data-owner -o json | ConvertFrom-Json
    Assert-Az 'az identity show (wrong subscription? az account set --subscription <id>)' $identity.principalId
    if ($identity.tenantId -ne $account.tenantId) { throw 'Stopped: the identity is in another tenant than the sign-in.' }

    # No parentheses in any --query: az is a batch file, and an unquoted ")" breaks it.
    $existing = az ad app list --display-name 'cultpodcasts-api-worker' --query '[].appId' -o tsv
    Assert-Az 'az ad app list'
    if ($existing) { throw 'Stopped: an app registration named cultpodcasts-api-worker already exists.' }

    if ((Read-Host 'Is this the Cult Podcasts tenant and subscription? (yes/no)') -ne 'yes') { throw 'Stopped by you.' }
    $ready = $true
}
```

### 1 and 2. Register the app and its service principal

Single tenant, v2 access tokens, two application roles, and only assigned callers can get a token.

```powershell
. {
    $appReady = $false
    if (-not $ready) { throw 'Stopped: block 0 did not finish.' }
    $ready = $false
    $work = New-Item -ItemType Directory -Force (Join-Path $env:TEMP 'cultpodcasts-entra')
    $searchRoleId = [guid]::NewGuid().ToString()
    $heroRoleId = [guid]::NewGuid().ToString()
    $rolesFile = Join-Path $work 'app-roles.json'
    ConvertTo-Json -Depth 4 -InputObject @(
        @{ id = $searchRoleId; value = 'SearchIndex.Write'; displayName = 'SearchIndex.Write'
           description = 'Write the search index through the api Worker'; allowedMemberTypes = @('Application'); isEnabled = $true },
        @{ id = $heroRoleId; value = 'HeroCuration.Write'; displayName = 'HeroCuration.Write'
           description = 'Read and append hero episodes through the api Worker'; allowedMemberTypes = @('Application'); isEnabled = $true }
    ) | Set-Content -Path $rolesFile -Encoding utf8NoBOM -ErrorAction Stop

    $appId = az ad app create --display-name 'cultpodcasts-api-worker' --sign-in-audience AzureADMyOrg `
        --requested-access-token-version 2 --app-roles "@$rolesFile" --query appId -o tsv
    Assert-Az 'az ad app create' $appId

    az ad app update --id $appId --identifier-uris "api://$appId"
    Assert-Az 'az ad app update'

    $resourceSpId = az ad sp create --id $appId --query id -o tsv
    Assert-Az 'az ad sp create' $resourceSpId

    az ad sp update --id $resourceSpId --set appRoleAssignmentRequired=true
    Assert-Az 'az ad sp update'
    "appId = $appId"
    $appReady = $true
}
```

If this stops after `az ad app create` succeeded (a new object can take a minute to be found), remove the half-made
registration with `az ad app delete --id $appId`, then run blocks 0 to 2 again.

### 3 and 4. Assign both roles to the Functions' identity and print the values

`user-assigned-identity-data-owner` is attached to all three Function apps (`api`, `discover` and `indexer`), so code in
any of them can get a token with both roles. Only `api` and `indexer` are given `entra__Scope`.

Safe to run again: an assignment that exists is skipped.

```powershell
. {
    if (-not $appReady) { throw 'Stopped: blocks 1 and 2 did not finish.' }
    $assignedUrl = "https://graph.microsoft.com/v1.0/servicePrincipals/$resourceSpId/appRoleAssignedTo"
    $bodyFile = Join-Path $work 'assignment.json'

    foreach ($roleId in @($searchRoleId, $heroRoleId)) {
        $current = az rest --method GET --url $assignedUrl -o json | ConvertFrom-Json
        Assert-Az 'reading role assignments' $current
        if ($current.value | Where-Object { $_.principalId -eq $identity.principalId -and $_.appRoleId -eq $roleId }) { continue }

        @{ principalId = $identity.principalId; resourceId = $resourceSpId; appRoleId = $roleId } |
            ConvertTo-Json | Set-Content -Path $bodyFile -Encoding utf8NoBOM -ErrorAction Stop
        $assignment = az rest --method POST --url $assignedUrl --headers 'Content-Type=application/json' `
            --body "@$bodyFile" --query id -o tsv
        Assert-Az 'assigning a role' $assignment
    }

    # None of these is a secret.
    "entraTenantId       = $($account.tenantId)"
    "entraAudience       = $appId"
    "entraWriterClientId = $($identity.clientId)"
    "RPP scope           = api://$appId/.default"
}
```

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

A successful write proves nothing by itself: `search_admin.ok` and `hero_curation.append_ok` are logged for Auth0
callers too.

**Entra is working** when the api Worker's logs (Workers Logs) show `entra.accepted` from `entraWriterAuth`, with the
role and route, after the next search push (`role=SearchIndex.Write POST /search/admin/docs`) and the next hero
promotion (`role=HeroCuration.Write POST /hero-curation/episodes`), each followed by the route's own success event.
In the Functions' logs, `Api Worker token source ...` should name the managed identity.

**It is not working** if, on these routes, you see any of:

| Event (api Worker) | Meaning |
|--------------------|---------|
| `auth0.jwt_invalid` (then `search_admin.unauthorised` or `hero_curation.unauthorised`) | The Worker did not treat the token as Entra, so **no `entra.*` event appears**. Its issuer is not the configured tenant's v2.0 issuer: a wrong or unset `entraTenantId` (or either other var unset), or a v1.0 token because `requestedAccessTokenVersion` is not 2. |
| `entra.jwt_invalid` | Right issuer, refused: `reason=azp` (`entraWriterClientId`), `reason=tid`, or `reason=invalid_token` (`entraAudience`, signature or expiry). |
| `entra.forbidden` | Valid token without the role: check the assignments; a token issued before them is cached for up to 24 hours. |
| `entra.keys_unavailable` | The Worker could not read Entra's signing keys within 5 seconds, or at all. |
| `auth0.no_bearer` | The caller sent no token. |

The Functions' warning `Api Worker token: the managed identity could not get an Entra token` means nothing was sent.
If there is no `entra.accepted` and no failure event either, check `Api Worker token source ...`: the Functions may
still be on Auth0.
