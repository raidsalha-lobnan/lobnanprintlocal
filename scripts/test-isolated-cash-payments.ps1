# Tests use a fresh disposable PostgreSQL database, never lobnan_main.
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$encrypted='D:\LobnanData\private\postgres-password.dpapi'
if(!(Test-Path -LiteralPath $encrypted)){throw 'PRIVATE_DATABASE_CREDENTIAL_MISSING'}
$secret=ConvertTo-SecureString -String ((Get-Content -LiteralPath $encrypted -Raw).Trim())
$cred=New-Object System.Management.Automation.PSCredential('lobnan_pg_admin',$secret)
try{
 $env:TEST_CLUSTER_ADMIN_URL='postgres://lobnan_pg_admin:'+([Uri]::EscapeDataString($cred.GetNetworkCredential().Password))+'@127.0.0.1:5432/postgres'
 Push-Location $root
 try{
  & node.exe 'local-server\test-isolated-cash-payments.mjs'
  if($LASTEXITCODE -ne 0){throw 'ISOLATED_CASH_PAYMENT_VERIFICATION_FAILED'}
 }finally{Pop-Location}
}finally{
 Remove-Item Env:TEST_CLUSTER_ADMIN_URL -ErrorAction SilentlyContinue
 $cred=$null
 $secret=$null
}