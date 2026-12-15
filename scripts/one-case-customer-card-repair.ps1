param(
  [switch] $Apply
)
$ErrorActionPreference='Stop'
$project='C:\Users\RaidSalha\lobnan-production-main-v4'
$server=Join-Path $project 'local-server'
$cli=Join-Path $server 'one-case-customer-card-repair-cli.mjs'
$secret='D:\LobnanData\private\postgres-password.dpapi'
if (!(Test-Path $cli) -or !(Test-Path $secret) -or
    !(Test-Path (Join-Path $server 'node_modules\pg'))) {
  throw 'Protected one-case audit files or PostgreSQL dependency missing.'
}
$secure=ConvertTo-SecureString ((Get-Content $secret -Raw).Trim())
$cred=[PSCredential]::new('lobnan_pg_admin',$secure)
$didPush=$false
try {
  Push-Location $server
  $didPush=$true
  $env:PGPASSWORD=$cred.GetNetworkCredential().Password
  if ($Apply) {
    Write-Host 'AUTHORIZED ONE-CASE CUSTOMER CARD CACHE CORRECTION' -ForegroundColor Yellow
    Write-Host 'INVOICE INV-00001178, 4718 -> 5258 ILS, +540 card only.'
    Write-Host 'Requires all devices and cashiers to have synced all pending operations.'
    $sync=Read-Host 'Type ALL-DEVICES-SYNCED if there are no pending device uploads'
    if ($sync -cne 'ALL-DEVICES-SYNCED') { throw 'Not all devices confirmed synced.' }
    $confirm=Read-Host 'Type APPROVE-INV-00001178-540 to approve this single operation'
    if ($confirm -cne 'APPROVE-INV-00001178-540') { throw 'One-case approval not provided.' }
    $env:CARD_CORRECTION_APPROVAL=$confirm
    $env:CARD_CORRECTION_ALL_DEVICES_SYNCED='YES'
    & node $cli 'lobnan_main' 'INV-00001178' '--apply'
  }
  else {
    & node $cli 'lobnan_main' 'INV-00001178'
  }
  if ($LASTEXITCODE -ne 0) { throw 'One-case operation failed. No partial financial writes permitted.' }
}
finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
  Remove-Item Env:CARD_CORRECTION_APPROVAL -ErrorAction SilentlyContinue
  Remove-Item Env:CARD_CORRECTION_ALL_DEVICES_SYNCED -ErrorAction SilentlyContinue
  if ($didPush) { Pop-Location }
  $cred=$null
  $secure=$null
}
