# Entra tokens for the Azure Functions' writer routes

[cultpodcasts/RedditPodcastPoster#1918](https://github.com/cultpodcasts/RedditPodcastPoster/issues/1918). The Azure Functions
can call the api Worker with a Microsoft Entra ID token from their user-assigned managed identity instead of an Auth0
machine-to-machine token. No secret is created anywhere. Auth0 tokens keep working on every route.

## What the Worker accepts

| Route | Entra app role |
|-------|----------------|
| `POST /search/admin/docs`, `GET /search/admin/docs/inventory`, `GET /search/admin/rebuild`, `POST /search/admin/rebuild/{action}` | `SearchIndex.Write` |
| `GET /hero-curation/episodes`, `POST /hero-curation/episodes` | `HeroCuration.Write` |
| `GET /private/redirects`, `PUT /private/redirects` | `Redirects.ReadWrite` (no other credential) |
| `GET /private/proposals/{id}` | `Proposals.Read` (no other credential) |

The token must be signed by the tenant and have `iss` = `https://login.microsoftonline.com/{tenantId}/v2.0`,
`aud` = the app registration's client id, `tid` = the tenant id, `azp` = the managed identity's client id, and the
route's role in `roles`. A token that fails a check is 401; a valid token without the role is 403. On every other
route an Entra token is refused like any token Auth0 did not issue. A developer's own token is accepted on one route:
see [Console sign-in](#console-sign-in-index-submiturl).

Entra acceptance is **off** unless all three Worker secrets (`entraTenantId`, `entraAudience`, `entraWriterClientId`)
are set; without them the Worker deploys and runs as before. Code: `src/entraToken.ts`, `src/entraWriterAuth.ts`.
Signing keys are cached for 24 hours and refetched on an unknown `kid` at most every 5 minutes. A read times out after
5 seconds, and requests that need keys at the same time share it.

## One-time setup

PowerShell 7 (`pwsh`) and the Azure CLI. You need to be able to register applications and grant app roles
(for example Cloud Application Administrator) and to read the `AutomatedInfra` resource group.

Paste each block whole, in order. A block is a single `. { ... }` statement, so the first failed check stops all of it
(pasted line by line, PowerShell would carry on past an error). Blocks 1 and 2 stand on their own: each can be run in
a new window, and run again.

### Sign in

```powershell
az login
```

### Block 1: create or complete the registration

It shows the tenant and subscription and asks you to type `yes` before changing anything. Then it makes sure of: a
single-tenant app registration `cultpodcasts-api-worker` with v2 access tokens and two application roles; its service
principal, which only assigned callers can get a token for; and both roles on the Functions' identity. Whatever
already exists is kept, so after a failure, wait a minute (a new object can take that long to be found) and paste it
again.

`user-assigned-identity-data-owner` is attached to all three Function apps (`api`, `discover` and `indexer`), so code in
any of them can get a token with both roles. Only `api` and `indexer` are given `entra__Scope`.

```powershell
. {
    function Assert-Az([string]$Step, $Value = 'no output expected') {
        if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace("$Value")) { throw "Stopped: $Step failed. Nothing after it ran." }
    }
    # No parentheses in any az argument: az is a batch file, and an unquoted ")" breaks it.

    $account = az account show -o json | ConvertFrom-Json
    Assert-Az 'az account show' $account.tenantId
    "tenant       = $($account.tenantId) - $($account.tenantDefaultDomain)"
    "subscription = $($account.id) - $($account.name)"

    $identity = az identity show -g AutomatedInfra -n user-assigned-identity-data-owner -o json | ConvertFrom-Json
    Assert-Az 'az identity show (wrong subscription? az account set --subscription <id>)' $identity.principalId
    if ($identity.tenantId -ne $account.tenantId) { throw 'Stopped: the identity is in another tenant than the sign-in.' }

    if ((Read-Host 'Is this the Cult Podcasts tenant and subscription? (yes/no)') -ne 'yes') { throw 'Stopped by you.' }

    $work = New-Item -ItemType Directory -Force (Join-Path ([IO.Path]::GetTempPath()) 'cultpodcasts-entra')

    # App registration.
    $json = az ad app list --filter "displayName eq 'cultpodcasts-api-worker'" -o json
    Assert-Az 'az ad app list' $json
    $apps = @($json | ConvertFrom-Json)
    if ($apps.Count -gt 1) { throw 'Stopped: more than one app registration is named cultpodcasts-api-worker.' }
    if ($apps.Count -eq 0) {
        $rolesFile = Join-Path $work 'app-roles.json'
        ConvertTo-Json -Depth 4 -InputObject @(
            @{ id = [guid]::NewGuid().ToString(); value = 'SearchIndex.Write'; displayName = 'SearchIndex.Write'
               description = 'Write the search index through the api Worker'; allowedMemberTypes = @('Application'); isEnabled = $true },
            @{ id = [guid]::NewGuid().ToString(); value = 'HeroCuration.Write'; displayName = 'HeroCuration.Write'
               description = 'Read and append hero episodes through the api Worker'; allowedMemberTypes = @('Application'); isEnabled = $true }
        ) | Set-Content -Path $rolesFile -Encoding utf8NoBOM -ErrorAction Stop
        $json = az ad app create --display-name 'cultpodcasts-api-worker' --sign-in-audience AzureADMyOrg `
            --requested-access-token-version 2 --app-roles "@$rolesFile" -o json
        Assert-Az 'az ad app create' $json
        $app = $json | ConvertFrom-Json
    }
    else { $app = $apps[0] }
    $appId = $app.appId
    $roleIds = foreach ($name in 'SearchIndex.Write', 'HeroCuration.Write') {
        $role = @($app.appRoles | Where-Object { $_.value -eq $name })
        if ($role.Count -ne 1) { throw "Stopped: the existing registration $appId has no $name role. It is not the one this block makes." }
        $role[0].id
    }

    az ad app update --id $appId --identifier-uris "api://$appId" --requested-access-token-version 2
    Assert-Az 'az ad app update'

    # Service principal, assigned callers only.
    $resourceSpId = az ad sp list --filter "appId eq '$appId'" --query '[].id' -o tsv
    Assert-Az 'az ad sp list'
    if (-not $resourceSpId) {
        $resourceSpId = az ad sp create --id $appId --query id -o tsv
        Assert-Az 'az ad sp create' $resourceSpId
    }
    az ad sp update --id $resourceSpId --set appRoleAssignmentRequired=true
    Assert-Az 'az ad sp update'
    $required = az ad sp show --id $resourceSpId --query appRoleAssignmentRequired -o tsv
    Assert-Az 'az ad sp show' $required
    if ($required -ne 'true') { throw 'Stopped: appRoleAssignmentRequired is not true, so no role was assigned.' }

    # Both roles for the Functions' identity.
    $assignedUrl = "https://graph.microsoft.com/v1.0/servicePrincipals/$resourceSpId/appRoleAssignedTo"
    $bodyFile = Join-Path $work 'assignment.json'
    $json = az rest --method GET --url $assignedUrl -o json
    Assert-Az 'reading role assignments' $json
    $assigned = @(($json | ConvertFrom-Json).value | Where-Object { $_.principalId -eq $identity.principalId })
    foreach ($roleId in $roleIds) {
        if ($assigned.appRoleId -contains $roleId) { continue }
        @{ principalId = $identity.principalId; resourceId = $resourceSpId; appRoleId = $roleId } |
            ConvertTo-Json | Set-Content -Path $bodyFile -Encoding utf8NoBOM -ErrorAction Stop
        $assignment = az rest --method POST --url $assignedUrl --headers 'Content-Type=application/json' `
            --body "@$bodyFile" --query id -o tsv
        Assert-Az 'assigning a role' $assignment
    }

    'Block 1 finished. Now run block 2.'
}
```

### The redirects role (RPP #2193)

`/private/redirects` reads and writes the website's redirects. It takes only an Entra token with
`Redirects.ReadWrite`: no Auth0 token works, and a call carrying `Origin` is refused. `GET` returns
`{"redirects":[{"key","value"}]}`, all of them or an error. `PUT` takes the same shape, up to 500, and answers 202.
The binding is on production `api` only.

Run this once, after block 1 has been run at some time before. It adds the role, keeping the two already there, and
gives it to the Functions' identity.

**Assign the role at least a day before switching Azure over.** A managed identity token can stay cached for up to
24 hours, even across a restart of the Function apps, so until then calls may still carry a token without the role.

```powershell
. {
    function Assert-Az([string]$Step, $Value = 'no output expected') {
        if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace("$Value")) { throw "Stopped: $Step failed. Nothing after it ran." }
    }
    $account = az account show -o json | ConvertFrom-Json
    Assert-Az 'az account show' $account.tenantId
    "tenant = $($account.tenantId) - $($account.tenantDefaultDomain)"
    $identity = az identity show -g AutomatedInfra -n user-assigned-identity-data-owner -o json | ConvertFrom-Json
    Assert-Az 'az identity show' $identity.principalId
    if ((Read-Host 'Add Redirects.ReadWrite here? (yes/no)') -ne 'yes') { throw 'Stopped by you.' }
    $work = New-Item -ItemType Directory -Force (Join-Path ([IO.Path]::GetTempPath()) 'cultpodcasts-entra')

    $json = az ad app list --filter "displayName eq 'cultpodcasts-api-worker'" -o json
    Assert-Az 'az ad app list' $json
    $apps = @($json | ConvertFrom-Json)
    if ($apps.Count -ne 1) { throw 'Stopped: there is not exactly one cultpodcasts-api-worker registration.' }
    $app = $apps[0]

    $role = @($app.appRoles | Where-Object { $_.value -eq 'Redirects.ReadWrite' })
    if ($role.Count -eq 0) {
        $roles = @($app.appRoles | Select-Object id, value, displayName, description, allowedMemberTypes, isEnabled)
        $role = @([pscustomobject]@{ id = [guid]::NewGuid().ToString(); value = 'Redirects.ReadWrite'
            displayName = 'Redirects.ReadWrite'; description = 'Read and write website redirects through the api Worker'
            allowedMemberTypes = @('Application'); isEnabled = $true })
        $rolesFile = Join-Path $work 'app-roles.json'
        ConvertTo-Json -Depth 4 -InputObject @($roles + $role) | Set-Content -Path $rolesFile -Encoding utf8NoBOM -ErrorAction Stop
        az ad app update --id $app.appId --app-roles "@$rolesFile"
        Assert-Az 'az ad app update'
    }
    $roleId = $role[0].id

    $resourceSpId = az ad sp list --filter "appId eq '$($app.appId)'" --query '[].id' -o tsv
    Assert-Az 'az ad sp list' $resourceSpId
    $assignedUrl = "https://graph.microsoft.com/v1.0/servicePrincipals/$resourceSpId/appRoleAssignedTo"
    $json = az rest --method GET --url $assignedUrl -o json
    Assert-Az 'reading role assignments' $json
    $assigned = @(($json | ConvertFrom-Json).value | Where-Object { $_.principalId -eq $identity.principalId })
    if ($assigned.appRoleId -notcontains $roleId) {
        $bodyFile = Join-Path $work 'assignment.json'
        @{ principalId = $identity.principalId; resourceId = $resourceSpId; appRoleId = $roleId } |
            ConvertTo-Json | Set-Content -Path $bodyFile -Encoding utf8NoBOM -ErrorAction Stop
        $assignment = az rest --method POST --url $assignedUrl --headers 'Content-Type=application/json' `
            --body "@$bodyFile" --query id -o tsv
        Assert-Az 'assigning the role (a new role can take a minute to be found: paste again)' $assignment
    }
    'Redirects.ReadWrite is assigned.'
}
```

### The proposals role (Api#603)

`GET /private/proposals/{id}` gives the backend a proposal that an approver without `curate` has just approved, so it
can apply it. It takes only an Entra token with `Proposals.Read`: no Auth0 or console token works, and a call carrying
`Origin` is refused. It answers only while that approval is in progress (two minutes at most), 404 otherwise:
`{"id","type","podcastId","episodeId","changes":[{"field","before","after"}],"submitter","supervisors","claimedBy","claimedAt"}`.

Run this once, after block 1 has been run at some time before. It adds the role, keeping those already there, and gives
it to the Functions' identity. Do it at least a day before the backend's apply route is deployed (cached tokens, as
above). Until both are done, such an approval is not applied and the proposal stays waiting.

```powershell
. {
    function Assert-Az([string]$Step, $Value = 'no output expected') {
        if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace("$Value")) { throw "Stopped: $Step failed. Nothing after it ran." }
    }
    $account = az account show -o json | ConvertFrom-Json
    Assert-Az 'az account show' $account.tenantId
    "tenant = $($account.tenantId) - $($account.tenantDefaultDomain)"
    $identity = az identity show -g AutomatedInfra -n user-assigned-identity-data-owner -o json | ConvertFrom-Json
    Assert-Az 'az identity show' $identity.principalId
    if ((Read-Host 'Add Proposals.Read here? (yes/no)') -ne 'yes') { throw 'Stopped by you.' }
    $work = New-Item -ItemType Directory -Force (Join-Path ([IO.Path]::GetTempPath()) 'cultpodcasts-entra')

    $json = az ad app list --filter "displayName eq 'cultpodcasts-api-worker'" -o json
    Assert-Az 'az ad app list' $json
    $apps = @($json | ConvertFrom-Json)
    if ($apps.Count -ne 1) { throw 'Stopped: there is not exactly one cultpodcasts-api-worker registration.' }
    $app = $apps[0]

    $role = @($app.appRoles | Where-Object { $_.value -eq 'Proposals.Read' })
    if ($role.Count -eq 0) {
        $roles = @($app.appRoles | Select-Object id, value, displayName, description, allowedMemberTypes, isEnabled)
        $role = @([pscustomobject]@{ id = [guid]::NewGuid().ToString(); value = 'Proposals.Read'
            displayName = 'Proposals.Read'; description = 'Read a claimed proposal through the api Worker'
            allowedMemberTypes = @('Application'); isEnabled = $true })
        $rolesFile = Join-Path $work 'app-roles.json'
        ConvertTo-Json -Depth 4 -InputObject @($roles + $role) | Set-Content -Path $rolesFile -Encoding utf8NoBOM -ErrorAction Stop
        az ad app update --id $app.appId --app-roles "@$rolesFile"
        Assert-Az 'az ad app update'
    }
    $roleId = $role[0].id

    $resourceSpId = az ad sp list --filter "appId eq '$($app.appId)'" --query '[].id' -o tsv
    Assert-Az 'az ad sp list' $resourceSpId
    $assignedUrl = "https://graph.microsoft.com/v1.0/servicePrincipals/$resourceSpId/appRoleAssignedTo"
    $json = az rest --method GET --url $assignedUrl -o json
    Assert-Az 'reading role assignments' $json
    $assigned = @(($json | ConvertFrom-Json).value | Where-Object { $_.principalId -eq $identity.principalId })
    if ($assigned.appRoleId -notcontains $roleId) {
        $bodyFile = Join-Path $work 'assignment.json'
        @{ principalId = $identity.principalId; resourceId = $resourceSpId; appRoleId = $roleId } |
            ConvertTo-Json | Set-Content -Path $bodyFile -Encoding utf8NoBOM -ErrorAction Stop
        $assignment = az rest --method POST --url $assignedUrl --headers 'Content-Type=application/json' `
            --body "@$bodyFile" --query id -o tsv
        Assert-Az 'assigning the role (a new role can take a minute to be found: paste again)' $assignment
    }
    'Proposals.Read is assigned.'
}
```

### Block 2: print the four values

Reads only. It checks that block 1 finished, then prints exactly four lines and keeps them in `$entraValues` for this
window for blocks 3 and 4. None of them is a password or key, and none is committed to a repository.

```powershell
. {
    function Assert-Az([string]$Step, $Value) {
        if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace("$Value")) { throw "Stopped: $Step failed. Run block 1, then this block again." }
    }
    $entraValues = $null

    $account = az account show -o json | ConvertFrom-Json
    Assert-Az 'az account show' $account.tenantId
    $identity = az identity show -g AutomatedInfra -n user-assigned-identity-data-owner -o json | ConvertFrom-Json
    Assert-Az 'az identity show' $identity.clientId

    $json = az ad app list --filter "displayName eq 'cultpodcasts-api-worker'" -o json
    Assert-Az 'az ad app list' $json
    $apps = @($json | ConvertFrom-Json)
    if ($apps.Count -ne 1) { throw 'Stopped: there is not exactly one cultpodcasts-api-worker registration. Run block 1 first.' }
    $appId = $apps[0].appId
    if ($apps[0].identifierUris -notcontains "api://$appId") { throw 'Stopped: block 1 has not finished - identifier URI.' }

    $sp = az ad sp list --filter "appId eq '$appId'" -o json | ConvertFrom-Json
    Assert-Az 'az ad sp list' $sp.id
    if (-not $sp.appRoleAssignmentRequired) { throw 'Stopped: block 1 has not finished - appRoleAssignmentRequired.' }
    $json = az rest --method GET --url "https://graph.microsoft.com/v1.0/servicePrincipals/$($sp.id)/appRoleAssignedTo" -o json
    Assert-Az 'reading role assignments' $json
    $assigned = @(($json | ConvertFrom-Json).value | Where-Object { $_.principalId -eq $identity.principalId })
    if ($assigned.Count -lt 2) { throw 'Stopped: block 1 has not finished - both roles are not assigned.' }

    $entraValues = [ordered]@{
        entraTenantId       = $account.tenantId
        entraAudience       = $appId
        entraWriterClientId = $identity.clientId
        entraApiScope       = "api://$appId/.default"
    }
    foreach ($name in $entraValues.Keys) { "{0,-19} = {1}" -f $name, $entraValues[$name] }
}
```

### Block 3: set the three secrets on the production `api` Worker

Run it in the window where block 2 printed the values, after `Set-Location` to your clone of cultpodcasts/Api
(`npm ci` done, and `npx wrangler login` if wrangler is not signed in). The target is the top-level Worker `api`
(`--env=`), **not** `--env production`. Each value is piped to `wrangler secret put`, which trims the trailing
newline PowerShell adds; PowerShell 7 adds no BOM.

```powershell
. {
    if (-not $entraValues) { throw 'Stopped: run block 2 in this window first.' }
    if (-not (Test-Path wrangler.jsonc) -or -not (Test-Path node_modules)) { throw 'Stopped: Set-Location to your clone of cultpodcasts/Api, after npm ci, and paste this block again.' }
    foreach ($name in 'entraTenantId', 'entraAudience', 'entraWriterClientId') {
        if ([string]::IsNullOrWhiteSpace($entraValues[$name])) { throw "Stopped: $name is empty." }
        $entraValues[$name] | npx wrangler secret put $name --env=
        if ($LASTEXITCODE -ne 0) { throw "Stopped: setting $name failed." }
    }
    npx wrangler secret list --env=
    if ($LASTEXITCODE -ne 0) { throw 'Stopped: listing the secrets failed.' }
}
```

The list shows names, not values: expect all three.

### Block 4: the scope, for the Functions

The scope is the Key Vault secret `Entra-ApiScope` in `cultpodcasts-deployment`. It **must exist before
RedditPodcastPoster#2016 merges**, because provision reads it and fails without it.

```powershell
. {
    if (-not $entraValues) { throw 'Stopped: run block 2 in this window first.' }
    az keyvault secret set --vault-name cultpodcasts-deployment --name Entra-ApiScope --value $entraValues.entraApiScope -o none
    if ($LASTEXITCODE -ne 0) { throw 'Stopped: setting Entra-ApiScope failed.' }
    "Entra-ApiScope set to $($entraValues.entraApiScope)"
}
```

## Where each value goes

| Line printed by block 2 | What it is | Set as |
|-------------------------|------------|--------|
| `entraTenantId` | tenant id | Worker `api` secret `entraTenantId` (block 3) |
| `entraAudience` | app id | Worker `api` secret `entraAudience` (block 3) |
| `entraWriterClientId` | identity client id | Worker `api` secret `entraWriterClientId` (block 3) |
| `entraApiScope` | `api://<appId>/.default` | Key Vault `cultpodcasts-deployment` secret `Entra-ApiScope` (block 4); provision writes it to `entra__Scope` on the api and indexer apps |

Nothing is committed. `api-preview` gets no Entra secrets (there are no preview Functions). The identity's client id
app setting (`entra__ManagedIdentityClientId`) comes from the bicep, not from you.
`scripts/set-secrets-production.ps1` also uploads the three names if they are filled in
`local-secrets.production.env`, and leaves them alone if empty.

## Rollout order

1. **Setup:** sign in, block 1, block 2. The roles are assigned here, before the Functions ever ask for a token: a
   managed identity token is cached for up to 24 hours and keeps the roles it was issued with.
2. **Worker secrets:** block 3. The code already deployed ignores them.
3. **Merge [cultpodcasts/Api#441](https://github.com/cultpodcasts/Api/pull/441).** The production `api` Worker deploys
   from `main` and accepts Entra tokens from then on. The Functions are still on Auth0, so nothing they do changes.
4. **Verify the Worker:** `npx wrangler secret list --env=` shows the three names,
   `POST https://api.cultpodcasts.com/search/admin/docs` with no token is 401, and the next search push still logs
   `search_admin.ok`.
5. **Scope:** block 4.
6. **Merge [cultpodcasts/RedditPodcastPoster#2016](https://github.com/cultpodcasts/RedditPodcastPoster/pull/2016).**
   It changes `Infrastructure/**`, so the deploy on `main` provisions and sets `entra__Scope`: this is the switch to
   Entra. Then check [Verification](#verification).

## Console sign-in (Index, SubmitUrl)

[cultpodcasts/RedditPodcastPoster#2023](https://github.com/cultpodcasts/RedditPodcastPoster/issues/2023). The `Index` and
`SubmitUrl` consoles promote hero episodes with the developer's own Azure CLI token
([RedditPodcastPoster#2025](https://github.com/cultpodcasts/RedditPodcastPoster/pull/2025)). No secret is stored.

The Worker accepts that token on **`POST /hero-curation/episodes` only**, and only when all of these hold: the three
secrets above are set, the Worker secret `entraConsoleClientId` is set, `azp` equals it, `scp` contains
`access_as_user`, `roles` contains `HeroCuration.Write`, and `iss` / `aud` / `tid` pass as above. The log line
`entra.accepted` then ends `caller=console`. The managed identity is unaffected.

The registration from [block 1](#block-1-create-or-complete-the-registration) must exist. Then, once:

### 1. Entra admin centre (https://entra.microsoft.com)

1. **App registrations** > **All applications** > `cultpodcasts-api-worker` > **Expose an API** > **Add a scope**.
   Scope name `access_as_user`; who can consent **Admins only**; admin consent display name
   `Promote hero episodes from a console`; the same as description; state **Enabled** > **Add scope**.
2. Same page, **Add a client application**. Client ID `04b07795-8ddb-461a-bbee-02f9e1bf7b46` (the Microsoft Azure CLI),
   tick the `.../access_as_user` scope > **Add application**.
3. Same registration > **App roles** > `HeroCuration.Write` > **Allowed member types** = **Both (Users/Groups +
   Applications)** > **Apply**. Leave `SearchIndex.Write` as it is.
4. **Enterprise applications** > `cultpodcasts-api-worker` > **Users and groups** > **Add user/group** > pick your own
   account > role `HeroCuration.Write` > **Assign**.

### 2. Cloudflare: the Worker secret

After this change is merged and the `api` Worker has deployed, in your clone of cultpodcasts/Api:

```powershell
. {
    if (-not (Test-Path wrangler.jsonc) -or -not (Test-Path node_modules)) { throw 'Stopped: Set-Location to your clone of cultpodcasts/Api, after npm ci.' }
    '04b07795-8ddb-461a-bbee-02f9e1bf7b46' | npx wrangler secret put entraConsoleClientId --env=
    if ($LASTEXITCODE -ne 0) { throw 'Stopped: setting entraConsoleClientId failed.' }
    npx wrangler secret list --env=
}
```

The list must show `entraTenantId`, `entraAudience`, `entraWriterClientId` and `entraConsoleClientId`. If the first
three are missing, run blocks 2 and 3.

### 3. Your machine: sign in and configure the consoles

In your clone of cultpodcasts/RedditPodcastPoster, on a build that contains #2025. `Index` and `SubmitUrl` share one
user-secrets store, so this is done once.

```powershell
. {
    if (-not (Test-Path Console-Apps/Index/Index.csproj)) { throw 'Stopped: Set-Location to your clone of cultpodcasts/RedditPodcastPoster.' }
    az login
    if ($LASTEXITCODE -ne 0) { throw 'Stopped: az login failed.' }
    $tenantId = az account show --query tenantId -o tsv
    if ($LASTEXITCODE -ne 0 -or -not $tenantId) { throw 'Stopped: az account show failed.' }
    $json = az ad app list --filter "displayName eq 'cultpodcasts-api-worker'" -o json
    if ($LASTEXITCODE -ne 0 -or -not $json) { throw 'Stopped: az ad app list failed.' }
    $apps = @($json | ConvertFrom-Json)
    if ($apps.Count -ne 1) { throw 'Stopped: there is not exactly one cultpodcasts-api-worker registration. Is this the Cult Podcasts tenant?' }
    $appId = $apps[0].appId
    dotnet user-secrets set 'entra:Scope' "api://$appId/.default" --project Console-Apps/Index
    if ($LASTEXITCODE -ne 0) { throw 'Stopped: setting entra:Scope failed. Nothing was removed.' }
    dotnet user-secrets set 'entra:TenantId' $tenantId --project Console-Apps/Index
    if ($LASTEXITCODE -ne 0) { throw 'Stopped: setting entra:TenantId failed. Nothing was removed.' }
    dotnet user-secrets remove 'auth0client:ClientId' --project Console-Apps/Index
    dotnet user-secrets remove 'auth0client:ClientSecret' --project Console-Apps/Index
}
```

Keep `auth0client:Domain` and `auth0client:Audience`: the consoles' search writes still use them. If you run the
published executables, republish them (`publish-console-apps.ps1`).

### 4. Check

Run `Index` or `SubmitUrl` on something that promotes a hero episode. The api Worker's logs show `entra.accepted` with
`role=HeroCuration.Write POST /hero-curation/episodes caller=console`, then `hero_curation.append_ok`. A 401 with
`reason=azp` means `entraConsoleClientId` is unset or wrong; `reason=scp` the scope is missing; `entra.forbidden` the
role is not assigned to you (sign in again after assigning it).

To switch the console path off: `npx wrangler secret delete entraConsoleClientId --env=`.

## Rollback

Set `Entra-ApiScope` to `off` and run **Provision and Deploy** with `run_provision`: the Functions use Auth0 again.

```powershell
az keyvault secret set --vault-name cultpodcasts-deployment --name Entra-ApiScope --value off -o none
```

Only then, if wanted, remove the Worker secrets (`npx wrangler secret delete <name> --env=`). Removing them first makes
the Functions' Entra calls 401.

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
