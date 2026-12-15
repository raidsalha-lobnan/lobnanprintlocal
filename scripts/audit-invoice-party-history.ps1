param(
  [Parameter(Mandatory = $true)]
  [ValidatePattern('^INV-[0-9]+$')]
  [string] $InvoiceNumber
)
$ErrorActionPreference = 'Stop'
$project = 'C:\Users\RaidSalha\lobnan-production-main-v4'
$server = Join-Path $project 'local-server'
$auditScript = Join-Path $server 'readonly-invoice-party-history.mjs'
$secret = 'D:\LobnanData\private\postgres-password.dpapi'
if (!(Test-Path $auditScript) -or !(Test-Path $secret) -or
    !(Test-Path (Join-Path $server 'node_modules\pg'))) {
    throw 'Read-only audit script, PostgreSQL dependency or protected credentials not found.'
}
$secure = ConvertTo-SecureString ((Get-Content $secret -Raw).Trim())
$cred = [PSCredential]::new('lobnan_pg_admin', $secure)
$locationChanged = $false
try {
    Push-Location $server
    $locationChanged = $true
    $env:PGPASSWORD = $cred.GetNetworkCredential().Password
    & node $auditScript 'lobnan_main' $InvoiceNumber
    if ($LASTEXITCODE -ne 0) {
        throw 'Read-only customer invoice history audit failed.'
    }
}
finally {
    Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
    if ($locationChanged) { Pop-Location }
    $cred = $null
    $secure = $null
}
