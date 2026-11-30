# Run under the Windows account which owns the DPAPI PostgreSQL credential.
# Default is read-only. -Apply creates and verifies a private database backup first.
param([switch]$Apply)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$encrypted='D:\LobnanData\private\postgres-password.dpapi'
if(!(Test-Path $encrypted)){throw 'PRIVATE_CREDENTIAL_MISSING'}
$script=Join-Path $root 'local-server\reclaim-quotation-sales-tail.mjs'
& node.exe --check $script
if($LASTEXITCODE -ne 0){throw 'QUOTATION_MIGRATION_SYNTAX_CHECK_FAILED'}
$secure=ConvertTo-SecureString -String ((Get-Content -LiteralPath $encrypted -Raw).Trim())
$credential=New-Object System.Management.Automation.PSCredential('lobnan_pg_admin',$secure)
try{
 if($Apply){
  $backupDir=Join-Path 'D:\LobnanData\backups' ('before-sales-tail-release-'+[Guid]::NewGuid().ToString('N'))
  & (Join-Path $PSScriptRoot 'backup-local-db.ps1') -BackupDirectory $backupDir
  $backup=@(Get-ChildItem -LiteralPath $backupDir -Filter '*.dump' -File)
  if($backup.Count -ne 1){throw 'VERIFIED_BACKUP_NOT_FOUND'}
  $env:QUOTATION_BACKUP_FILE=$backup[0].FullName
 }
 $env:DATABASE_URL='postgres://lobnan_pg_admin:'+([Uri]::EscapeDataString($credential.GetNetworkCredential().Password))+'@127.0.0.1:5432/lobnan_main'
 if($Apply){& node.exe $script --apply}else{& node.exe $script}
 if($LASTEXITCODE -ne 0){throw 'QUOTATION_RENUMBER_FAILED'}
}finally{
 Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
 Remove-Item Env:QUOTATION_BACKUP_FILE -ErrorAction SilentlyContinue
 $credential=$null
 $secure=$null
}
