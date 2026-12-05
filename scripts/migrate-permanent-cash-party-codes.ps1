# A private DPAPI credential is read only in the Windows session that owns it.
# Dry run by default. -Apply backs up the existing PostgreSQL database.
param([switch]$Apply)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$encrypted='D:\LobnanData\private\postgres-password.dpapi'
if(!(Test-Path -LiteralPath $encrypted)){throw 'PRIVATE_DATABASE_CREDENTIAL_MISSING'}
$script=Join-Path $root 'local-server\migrate-permanent-cash-party-codes.mjs'
& node.exe --check $script
if($LASTEXITCODE -ne 0){throw 'CASH_PARTY_MIGRATION_SYNTAX_FAILURE'}
$secure=ConvertTo-SecureString -String ((Get-Content -LiteralPath $encrypted -Raw).Trim())
$credential=New-Object System.Management.Automation.PSCredential('lobnan_pg_admin',$secure)
try{
 if($Apply){
  $backupDir=Join-Path 'D:\LobnanData\backups' ('before-cash-party-serial-migration-'+[Guid]::NewGuid().ToString('N'))
  & (Join-Path $PSScriptRoot 'backup-local-db.ps1') -BackupDirectory $backupDir
  if($LASTEXITCODE -ne 0){throw 'CASH_PARTY_BACKUP_FAILED'}
  $files=@(Get-ChildItem -LiteralPath $backupDir -Filter '*.dump' -File)
  if($files.Count -ne 1 -or $files[0].Length -lt 1024){throw 'VERIFIED_CASH_PARTY_BACKUP_MISSING'}
  $env:PERMANENT_CASH_PARTY_BACKUP_FILE=$files[0].FullName
 }
 $env:DATABASE_URL='postgres://lobnan_pg_admin:'+([Uri]::EscapeDataString($credential.GetNetworkCredential().Password))+'@127.0.0.1:5432/lobnan_main'
 $env:SYNC_WORKSPACE='lobnan_main'
 if($Apply){ & node.exe $script --apply }else{ & node.exe $script }
 if($LASTEXITCODE -ne 0){throw 'CASH_PARTY_MIGRATION_ABORTED'}
}finally{
 Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
 Remove-Item Env:SYNC_WORKSPACE -ErrorAction SilentlyContinue
 Remove-Item Env:PERMANENT_CASH_PARTY_BACKUP_FILE -ErrorAction SilentlyContinue
 $credential=$null
 $secure=$null
}
