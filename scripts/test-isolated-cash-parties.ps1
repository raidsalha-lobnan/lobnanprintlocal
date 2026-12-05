# Creates and removes an isolated test PostgreSQL database; never uses lobnan_main.
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$encrypted='D:\LobnanData\private\postgres-password.dpapi'
if(!(Test-Path -LiteralPath $encrypted)){throw 'PRIVATE_DATABASE_CREDENTIAL_MISSING'}
$script=Join-Path $root 'local-server\test-isolated-cash.mjs'
& node.exe --check $script
if($LASTEXITCODE -ne 0){throw 'ISOLATED_TEST_SCRIPT_SYNTAX_FAILED'}
$secure=ConvertTo-SecureString -String ((Get-Content -LiteralPath $encrypted -Raw).Trim())
$credential=New-Object System.Management.Automation.PSCredential('lobnan_pg_admin',$secure)
try{
 $env:TEST_CLUSTER_ADMIN_URL='postgres://lobnan_pg_admin:'+([Uri]::EscapeDataString($credential.GetNetworkCredential().Password))+'@127.0.0.1:5432/postgres'
 Push-Location $root
 try{
  & node.exe $script
  if($LASTEXITCODE -ne 0){throw 'ISOLATED_CASH_PARTY_TEST_FAILED'}
 }finally{Pop-Location}
}finally{
 Remove-Item Env:TEST_CLUSTER_ADMIN_URL -ErrorAction SilentlyContinue
 $credential=$null
 $secure=$null
}
