#Requires -Version 7.2
<#
.SYNOPSIS
  Rotates the CI secrets of cultpodcasts/Api that are linked to HCP Terraform (cultpodcasts/Api#410).
  Read docs/rotate-hcp-linked-secrets.md first. Run by a person, never by an agent or a workflow.

.DESCRIPTION
  Without -Apply it only lists what it would do and calls nothing.
  With -Apply each new value is held in memory and written to `gh secret set` over standard input. It is never
  printed, written to a file, or put on a command line or URL. If GitHub refuses it, it is left on the clipboard.

.EXAMPLE
  ./scripts/rotate-hcp-linked-secrets.ps1
.EXAMPLE
  ./scripts/rotate-hcp-linked-secrets.ps1 -Apply -Only CLOUDFLARE -CfPlanTokenId <id> -CfPreviewTokenId <id> -CfApplyTokenId <id>
#>
[CmdletBinding()]
param(
    [switch] $Apply,
    [ValidateSet('HCP', 'CLOUDFLARE', 'AUTH0')]
    [string[]] $Only = @('HCP', 'CLOUDFLARE', 'AUTH0'),
    [string] $Repo = 'cultpodcasts/Api',
    # Ids, not secrets. `cf user tokens list` or the dashboard URL shows them.
    [string] $CfPlanTokenId,
    [string] $CfPreviewTokenId,
    [string] $CfApplyTokenId,
    # Domain and client id of each tenant's Terraform management app (not secrets).
    [string] $Auth0DomainPreview,
    [string] $Auth0ClientIdPreview,
    [string] $Auth0DomainProduction,
    [string] $Auth0ClientIdProduction,
    # The HCP team (team-...) whose token CI uses. Not for a user token: see the runbook.
    [string] $HcpTeamId
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

# Script preferences: set here, so that neither the caller's session nor a common parameter changes them.
$DebugPreference = 'SilentlyContinue'
$PSDefaultParameterValues = @{}
Set-PSDebug -Off

$GitHubAccount = 'cultpodcasts'

# Runs a program, giving it $InputText on standard input exactly (no newline added). Nothing is echoed.
function Invoke-Tool {
    param([string] $Name, [string[]] $Arguments, [string] $InputText)
    $info = [System.Diagnostics.ProcessStartInfo]::new((Get-Command $Name -CommandType Application | Select-Object -First 1).Source)
    foreach ($argument in $Arguments) { $info.ArgumentList.Add($argument) }
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $info.StandardInputEncoding = [System.Text.UTF8Encoding]::new($false)
    $process = [System.Diagnostics.Process]::Start($info)
    $out = $process.StandardOutput.ReadToEndAsync()
    $err = $process.StandardError.ReadToEndAsync()
    if ($InputText) { $process.StandardInput.Write($InputText) }
    $process.StandardInput.Close()
    $process.WaitForExit()
    [pscustomobject]@{ ExitCode = $process.ExitCode; Out = $out.Result; Err = $err.Result }
}

# The new value from `cf user tokens roll`: cf prints the API's `result`, a string, as JSON. Null if it is not that.
function Get-RolledValue {
    param([string] $Output)
    try { $parsed = $Output.Trim() | ConvertFrom-Json } catch { return $null }
    if ($parsed -isnot [string]) {
        $property = if ($null -ne $parsed) { $parsed.PSObject.Properties['result'] }
        $parsed = if ($property) { $property.Value }
    }
    if ($parsed -is [string] -and $parsed -match '^[A-Za-z0-9_\-]{40,}$') { return $parsed }
    return $null
}

# The HTTP status of a failed call, or "no response". Never the body.
function Get-FailureStatus {
    param($ErrorRecord)
    $response = $ErrorRecord.Exception.PSObject.Properties['Response']
    if ($response -and $response.Value) { "HTTP $([int]$response.Value.StatusCode)" } else { 'no response' }
}

function Save-ToClipboard {
    param([string] $Value)
    try { Set-Clipboard -Value $Value }
    catch { return $false }
    Write-Warning 'The value is on the CLIPBOARD. Use it now, then clear it: Set-Clipboard -Value $null, and Win+V, Clear all if clipboard history is on.'
    return $true
}

function Set-GhSecret {
    param([string] $Name, [string] $Environment, [string] $Value)
    $arguments = @('secret', 'set', $Name, '--repo', $Repo)
    if ($Environment) { $arguments += @('--env', $Environment) }
    $where = if ($Environment) { "environment $Environment" } else { 'repository' }
    try { $result = Invoke-Tool -Name 'gh' -Arguments $arguments -InputText $Value }
    catch { $result = [pscustomobject]@{ ExitCode = -1; Err = 'gh could not be run.' } }
    if ($result.ExitCode -ne 0) {
        $copied = Save-ToClipboard $Value
        Write-Host $result.Err
        if (-not $copied) {
            throw "GitHub did not take $Name ($where), and the clipboard could not be used, so the new value is LOST. Roll or rotate that one again, then: gh $($arguments -join ' ')  (paste at the prompt). Nothing further was rotated."
        }
        throw "GitHub did not take $Name ($where). The OLD value may already be dead. Set it now, by hand: gh $($arguments -join ' ')  (paste at the prompt). Nothing further was rotated."
    }
    Write-Host "  set $Name ($where)"
}

function Read-Secret {
    param([string] $Prompt)
    $value = (Read-Host -Prompt $Prompt -AsSecureString | ConvertFrom-SecureString -AsPlainText).Trim()
    if (-not $value) { throw "Nothing entered for: $Prompt" }
    return $value
}

function Assert-Match {
    param([string] $Name, [string] $Value, [string] $Pattern)
    if ($Value -cnotmatch $Pattern) { throw "-$Name is missing or not in the expected form." }
}

# ---- The plan -----------------------------------------------------------------------------------------------------
$targets = @(
    if ($Only -contains 'HCP') {
        @{ Group = 'HCP'; Secret = 'TF_TOKEN_APP_TERRAFORM_IO'; Environment = ''; How = 'new HCP team token (the old one stays valid until you delete it)' }
    }
    if ($Only -contains 'CLOUDFLARE') {
        @{ Group = 'CLOUDFLARE'; Secret = 'TF_PLAN_CLOUDFLARE_API_TOKEN'; Environment = ''; Id = $CfPlanTokenId; Parameter = 'CfPlanTokenId'; How = 'roll Cloudflare token (old value dies at once)' }
        @{ Group = 'CLOUDFLARE'; Secret = 'TF_PREVIEW_CLOUDFLARE_API_TOKEN'; Environment = 'cloudflare-preview'; Id = $CfPreviewTokenId; Parameter = 'CfPreviewTokenId'; How = 'roll Cloudflare token (old value dies at once)' }
        @{ Group = 'CLOUDFLARE'; Secret = 'TF_APPLY_CLOUDFLARE_API_TOKEN'; Environment = 'cloudflare-production'; Id = $CfApplyTokenId; Parameter = 'CfApplyTokenId'; How = 'roll Cloudflare token (old value dies at once)' }
    }
    if ($Only -contains 'AUTH0') {
        @{ Group = 'AUTH0'; Secret = 'TF_AUTH0_CLIENT_SECRET'; Environment = 'cloudflare-preview'; Domain = $Auth0DomainPreview; ClientId = $Auth0ClientIdPreview; Tenant = 'Preview'; How = 'rotate the staging tenant management app secret (old value dies within seconds)' }
        @{ Group = 'AUTH0'; Secret = 'TF_AUTH0_CLIENT_SECRET'; Environment = 'cloudflare-production'; Domain = $Auth0DomainProduction; ClientId = $Auth0ClientIdProduction; Tenant = 'Production'; How = 'rotate the production tenant management app secret (old value dies within seconds)' }
    }
)

Write-Host "Repository $Repo"
foreach ($target in $targets) {
    $scope = if ($target.Environment) { "environment $($target.Environment)" } else { 'repository' }
    Write-Host ("  {0,-10} {1} ({2}): {3}" -f $target.Group, $target.Secret, $scope, $target.How)
}

if (-not $Apply) {
    Write-Host ''
    Write-Host 'Dry run: nothing was called and nothing changed. See docs/rotate-hcp-linked-secrets.md, then add -Apply.'
    return
}

# ---- Checks: everything is verified before the first rotation --------------------------------------------------
foreach ($target in $targets) {
    switch ($target.Group) {
        'CLOUDFLARE' { Assert-Match $target.Parameter $target.Id '^[0-9a-f]{32}$' }
        'AUTH0' {
            Assert-Match "Auth0Domain$($target.Tenant)" $target.Domain '^[a-z0-9-]+(\.[a-z0-9-]+)?\.auth0\.com$'
            Assert-Match "Auth0ClientId$($target.Tenant)" $target.ClientId '^[A-Za-z0-9]{16,64}$'
        }
        'HCP' { Assert-Match 'HcpTeamId' $HcpTeamId '^team-[A-Za-z0-9]+$' }
    }
}
$ids = @($targets | Where-Object { $_.Group -eq 'CLOUDFLARE' } | ForEach-Object { $_.Id })
if (@($ids | Sort-Object -Unique).Count -ne $ids.Count) { throw 'The three Cloudflare token ids must be different.' }

if ($Only -contains 'CLOUDFLARE') { $null = Get-Command cf -CommandType Application }

$who = Invoke-Tool -Name 'gh' -Arguments @('api', 'user', '--jq', '.login')
if ($who.ExitCode -ne 0 -or $who.Out.Trim() -cne $GitHubAccount) {
    throw "gh must be signed in as $GitHubAccount. This script never switches accounts."
}

foreach ($target in $targets) {
    $arguments = @('secret', 'list', '--repo', $Repo, '--json', 'name', '--jq', '.[].name')
    if ($target.Environment) { $arguments += @('--env', $target.Environment) }
    $list = Invoke-Tool -Name 'gh' -Arguments $arguments
    if ($list.ExitCode -ne 0 -or ($list.Out -split '\r?\n') -cnotcontains $target.Secret) {
        throw "Cannot see secret $($target.Secret) where it is expected. Nothing was rotated."
    }
}

foreach ($workflow in 'search-stack.yml', 'auth0-stack.yml') {
    $runs = Invoke-Tool -Name 'gh' -Arguments @('run', 'list', '--repo', $Repo, '--workflow', $workflow, '--limit', '100', '--json', 'status,databaseId', '--jq', '.[] | select(.status != "completed") | "\(.databaseId) \(.status)"')
    if ($runs.ExitCode -ne 0) { throw "Cannot list the runs of $workflow. Nothing was rotated." }
    # Any run not completed counts, including one waiting for an approval.
    if ($runs.Out.Trim()) {
        throw "Unfinished runs of $workflow (id status): $(($runs.Out.Trim() -split '\r?\n') -join '; '). Let them finish, or cancel or reject them. Nothing was rotated."
    }
}

Write-Host ''
if ((Read-Host 'Rotating stops the old values working. Type ROTATE to go on') -cne 'ROTATE') {
    Write-Host 'Stopped. Nothing was rotated.'
    return
}

# Management credentials are asked for up front, so a missing one stops the run before anything changes.
$hcpToken = $null
$auth0Tokens = @{}
if ($Only -contains 'HCP') { $hcpToken = Read-Secret 'HCP token that may manage the team (not stored)' }
foreach ($target in $targets | Where-Object { $_.Group -eq 'AUTH0' }) {
    $auth0Tokens[$target.Tenant] = Read-Secret "Auth0 Management API token with update:client_keys, $($target.Tenant) tenant (not stored)"
}

# ---- Rotate, one secret at a time ------------------------------------------------------------------------------
foreach ($target in $targets) {
    Write-Host "Rotating $($target.Secret)"
    $value = $null
    switch ($target.Group) {
        'HCP' {
            $body = @{ data = @{ type = 'authentication-tokens'; attributes = @{ description = "github-actions $Repo $([DateTime]::UtcNow.ToString('yyyy-MM-ddTHH.mm.ssZ'))" } } } | ConvertTo-Json -Depth 5
            try {
                $response = Invoke-RestMethod -Method Post -Uri "https://app.terraform.io/api/v2/teams/$HcpTeamId/authentication-tokens" `
                    -Headers @{ Authorization = "Bearer $hcpToken" } -ContentType 'application/vnd.api+json' -Body $body
            }
            catch {
                throw "HCP did not create a token ($(Get-FailureStatus $_)). Nothing changed for this secret; use the UI path in the runbook."
            }
            $value = $response.data.attributes.token
        }
        'CLOUDFLARE' {
            $result = Invoke-Tool -Name 'cf' -Arguments @('user', 'tokens', 'roll', $target.Id, '--force')
            if ($result.ExitCode -ne 0) {
                Write-Host $result.Err
                throw "cf did not roll the token for $($target.Secret). Check its 'last used / modified' in the dashboard before trying again; see the runbook's manual path."
            }
            $value = Get-RolledValue $result.Out
            if (-not $value) {
                if (-not (Save-ToClipboard $result.Out)) {
                    throw "The token for $($target.Secret) was rolled, but cf's output was not understood and the clipboard could not be used, so the new value is LOST. Roll it again in the dashboard and run gh secret set for $($target.Secret) by hand."
                }
                throw "The token for $($target.Secret) was rolled, but cf's output was not understood. It is on the clipboard: take the value out of it and run gh secret set by hand."
            }
        }
        'AUTH0' {
            try {
                $response = Invoke-RestMethod -Method Post -Uri "https://$($target.Domain)/api/v2/clients/$($target.ClientId)/rotate-secret" `
                    -Headers @{ Authorization = "Bearer $($auth0Tokens[$target.Tenant])" }
            }
            catch {
                throw "Auth0 did not rotate the $($target.Tenant) secret ($(Get-FailureStatus $_)). Check the app in the dashboard before trying again."
            }
            $value = $response.client_secret
        }
    }
    if (-not $value) {
        throw "No new value came back for $($target.Secret), though the call succeeded. Read or rotate it in that service's dashboard and set the secret by hand."
    }
    Set-GhSecret -Name $target.Secret -Environment $target.Environment -Value $value
    $value = $null
}

Write-Host ''
Write-Host 'Done. Now prove the new values and remove the old ones: docs/rotate-hcp-linked-secrets.md, "After rotating".'
