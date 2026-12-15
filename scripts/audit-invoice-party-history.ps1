param(
  [Parameter(Mandatory = $true)]
  [ValidatePattern('^INV-[0-9]{4,16}
)
$ErrorActionPreference = 'Stop'
$project = 'C:\Users\RaidSalha\lobnan-production-main-v4'
$server = Join-Path $project 'local-server'
$script = Join-Path $server 'readonly-invoice-party-history.mjs'
$secret = 'D:\LobnanData\private\postgres-password.dpapi'
if (!(Test-Path $script) -or !(Test-Path $secret) -or !(Test-Path (Join-Path $server 'node_modules\pg'))) {
    throw 'Read-only audit script, PostgreSQL dependency or protected credentials not found.'
}
$secure = ConvertTo-SecureString ((Get-Content $secret -Raw).Trim())
$cred = [PSCredential]::new('lobnan_pg_admin', $secure)
try {
    Push-Location $server
    $env:PGPASSWORD = $cred.GetNetworkCredential().Password
    node $script 'lobnan_main' $InvoiceNumber
    if ($LASTEXITCODE -ne 0) {
        throw 'Read-only customer invoice history audit failed.'
    }
} finally {
    Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
    if ((Get-Location).Path -eq $server) {
        Pop-Location
    }
    $cred = $null
    $secure = $null
}
)]
  [string]$InvoiceNumber
)
$ErrorActionPreference = 'Stop'
$project = 'C:\Users\RaidSalha\lobnan-production-main-v4'
$server = Join-Path $project 'local-server'
$script = Join-Path $server 'readonly-invoice-party-history.mjs'
$secret = 'D:\LobnanData\private\postgres-password.dpapi'
if (!(Test-Path $script) -or !(Test-Path $secret) -or !(Test-Path (Join-Path $server 'node_modules\pg'))) {
    throw 'Read-only audit script, PostgreSQL dependency or protected credentials not found.'
}
$secure = ConvertTo-SecureString ((Get-Content $secret -Raw).Trim())
$cred = [PSCredential]::new('lobnan_pg_admin', $secure)
try {
    Push-Location $server
    $env:PGPASSWORD = $cred.GetNetworkCredential().Password
    node $script 'lobnan_main' $InvoiceNumber
    if ($LASTEXITCODE -ne 0) {
        throw 'Read-only customer invoice history audit failed.'
    }
} finally {
    Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
    if ((Get-Location).Path -eq $server) {
        Pop-Location
    }
    $cred = $null
    $secure = $null
}
