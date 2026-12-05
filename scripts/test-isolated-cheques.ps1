# Disposable PostgreSQL database only; never tests against lobnan_main.
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$secret=ConvertTo-SecureString -String ((Get-Content -LiteralPath 'D:\LobnanData\private\postgres-password.dpapi' -Raw).Trim())
$cred=New-Object System.Management.Automation.PSCredential('lobnan_pg_admin',$secret)
try{
 $env:TEST_CLUSTER_ADMIN_URL='postgres://lobnan_pg_admin:'+([Uri]::EscapeDataString($cred.GetNetworkCredential().Password))+'@127.0.0.1:5432/postgres'
 Push-Location $root
 try{
  & node.exe 'local-server\test-isolated-cheques.mjs'
  if($LASTEXITCODE -ne 0){throw 'ISOLATED_CHEQUE_LEDGER_FAILED'}
 }finally{Pop-Location}
}finally{
 Remove-Item Env:TEST_CLUSTER_ADMIN_URL -ErrorAction SilentlyContinue
 $cred=$null
 $secret=$null
}
