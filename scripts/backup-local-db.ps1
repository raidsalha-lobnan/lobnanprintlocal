# Native Windows PostgreSQL 17 backup, not Docker.
# Creates a custom-format backup from D:\LobnanData\pgdata to a PRIVATE local directory.
# The file contains sensitive financial data. Copy to an encrypted off-site backup.
param([string]$BackupDirectory='D:\LobnanData\backups')
$ErrorActionPreference='Stop'
$bin='D:\LobnanData\pgsql-17\pgsql\bin'
$encrypted='D:\LobnanData\private\postgres-password.dpapi'
$cluster='D:\LobnanData\pgdata\PG_VERSION'
if(!(Test-Path $cluster)){throw 'POSTGRES_CLUSTER_MISSING'}
if(!(Test-Path $encrypted)){throw 'PRIVATE_CREDENTIAL_MISSING'}
$pgdump=Join-Path $bin 'pg_dump.exe'
$restore=Join-Path $bin 'pg_restore.exe'
if(!(Test-Path $pgdump) -or !(Test-Path $restore)){throw 'POSTGRES_BINARY_MISSING'}
New-Item -ItemType Directory -Force -Path $BackupDirectory | Out-Null
$stamp=Get-Date -Format 'yyyyMMdd-HHmmss'
# A timestamp alone is not unique if two approved backups begin in one second.
# Each invocation owns a fresh, private .partial archive; NEVER overwrite or
# delete an earlier completed backup when a concurrent dump fails.
$nonce=[guid]::NewGuid().ToString('N')
$backup=Join-Path $BackupDirectory ('lobnan-main-'+$stamp+'-'+$nonce+'.dump')
$partial=$backup+'.partial'
if((Test-Path -LiteralPath $backup) -or (Test-Path -LiteralPath $partial)){
  throw 'BACKUP_OUTPUT_COLLISION'
}
$secure=ConvertTo-SecureString -String ((Get-Content $encrypted -Raw).Trim())
$credential=New-Object System.Management.Automation.PSCredential('lobnan_pg_admin',$secure)
try{
  $env:PGPASSWORD=$credential.GetNetworkCredential().Password
  & $pgdump -w -h 127.0.0.1 -p 5432 -U lobnan_pg_admin -d lobnan_main -Fc --no-owner --no-acl -f $partial
  if($LASTEXITCODE -ne 0){throw 'PG_DUMP_FAILED'}
  if(!(Test-Path -LiteralPath $partial) -or (Get-Item -LiteralPath $partial).Length -lt 100){
    throw 'BACKUP_MISSING_OR_TOO_SMALL'
  }
  & $restore -l $partial | Out-Null
  if($LASTEXITCODE -ne 0){throw 'BACKUP_FORMAT_VALIDATION_FAILED'}
  if(Test-Path -LiteralPath $backup){throw 'BACKUP_OUTPUT_COLLISION'}
  Move-Item -LiteralPath $partial -Destination $backup -ErrorAction Stop
  Write-Host ('BACKUP_VERIFIED: '+$backup)
  Write-Host ('BACKUP_BYTES: '+(Get-Item -LiteralPath $backup).Length)
  Write-Host 'BACKUP_FORMAT_ONLY: Complete isolated restore test separately before approving deployment.'
  Write-Host 'IMPORTANT: This local backup is not encrypted. Keep it restricted and copy an encrypted copy off-device.'
}catch{
  # A failure must clean ONLY the incomplete archive from this invocation.
  # Never remove any completed .dump, including an old same-second backup.
  if(Test-Path -LiteralPath $partial){
    Remove-Item -LiteralPath $partial -Force -ErrorAction SilentlyContinue
  }
  throw
}finally{
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
  $credential=$null
  $secure=$null
}
