$ErrorActionPreference='Stop'
$root='C:\Users\RaidSalha\lobnan-production-main-v4'
$server=Join-Path $root 'local-server'
$script=Join-Path $server 'central-accounting-final-audit-cli.mjs'
$secret='D:\LobnanData\private\postgres-password.dpapi'
if(!(Test-Path $script)-or !(Test-Path $secret)-or
   !(Test-Path (Join-Path $server 'node_modules\pg'))){
 throw 'Read-only audit, PostgreSQL dependency or protected credentials not found.'
}
$secure=ConvertTo-SecureString ((Get-Content $secret -Raw).Trim())
$cred=[PSCredential]::new('lobnan_pg_admin',$secure)
$pushed=$false
try{
 Push-Location $server
 $pushed=$true
 $env:PGPASSWORD=$cred.GetNetworkCredential().Password
 & node $script 'lobnan_main'
 if($LASTEXITCODE -ne 0){throw 'Unified accounting readiness audit failed.'}
}finally{
 Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
 if($pushed){Pop-Location}
 $secure=$null
 $cred=$null
}
