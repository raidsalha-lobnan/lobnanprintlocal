# Starts only the PRIVATE Node API. Never exposes PostgreSQL to the network.
# Usage: powershell -ExecutionPolicy Bypass -File .\scripts\start-secure-sync.ps1 -FrontendOrigin "https://YOUR-APP.vercel.app"
param([Parameter(Mandatory=$true)][string]$FrontendOrigin,[ValidateSet('none','audit','apply')][string]$ClearingNumberReconcile='none',[ValidateSet('none','audit','apply','verify')][string]$ClearingNumberFormat='none')
$ErrorActionPreference='Stop'
$allowedOrigins=@($FrontendOrigin -split ',' | ForEach-Object {$_.Trim()})
if(!$allowedOrigins.Count -or @($allowedOrigins | Where-Object {$_ -notmatch '^https://[a-zA-Z0-9.-]+$'}).Count) {
  throw 'Only exact HTTPS origins separated by commas are allowed.'
}
$root=Split-Path $PSScriptRoot -Parent
$pgRoot='D:\LobnanData'
$passwordFile=Join-Path $pgRoot 'private\postgres-password.dpapi'
$pgctl=Join-Path $pgRoot 'pgsql-17\pgsql\bin\pg_ctl.exe'
$cluster=Join-Path $pgRoot 'pgdata'
$server=Join-Path $root 'local-server\server.mjs'
$logdir=Join-Path $pgRoot 'logs'
if(!(Test-Path $passwordFile) -or !(Test-Path $pgctl) -or !(Test-Path $cluster)){
  throw 'PostgreSQL must be prepared on D: first, using scripts/prepare-postgres-windows.ps1'
}
if(!(Test-Path $server)){throw 'Local API source file missing.'}
if(!(Test-Path (Join-Path $root 'local-server\node_modules\pg'))){
  throw 'Install local-server dependencies first with npm.cmd install --prefix <project>\local-server'
}
New-Item -ItemType Directory -Path $logdir -Force|Out-Null
& $pgctl -D $cluster status | Out-Null
if($LASTEXITCODE -ne 0){
  & $pgctl -D $cluster -l (Join-Path $pgRoot 'postgres.log') -o '-h 127.0.0.1 -p 5432' -w start
  if($LASTEXITCODE -ne 0){throw 'Cannot start local PostgreSQL.'}
}
$encryptedText=(Get-Content -LiteralPath $passwordFile -Raw).Trim()
$secure=ConvertTo-SecureString -String $encryptedText
$credential=New-Object System.Management.Automation.PSCredential('lobnan_pg_admin',$secure)
$pwd=$credential.GetNetworkCredential().Password
$driveWebCredentialsLoaded=$false
$telegramCloudSecretLoaded=$false
try{
  $env:DATABASE_URL='postgres://lobnan_pg_admin:'+([Uri]::EscapeDataString($pwd))+'@127.0.0.1:5432/lobnan_main'
  $env:SYNC_WORKSPACE='lobnan_main'
  # PDF uses the same pinned Electron Chromium release as the desktop installer.
  # A missing runtime fails PDF explicitly rather than reverting to another browser.
  $pdfRuntime=Join-Path $pgRoot 'pdf-runtime\electron-44.0.0\electron.exe'
  $env:LOBNAN_PDF_ELECTRON_PATH=$pdfRuntime
  if(!(Test-Path -LiteralPath $pdfRuntime)){Write-Warning 'PDF Chromium runtime missing; run prepare-pdf-chromium-windows.ps1 before deployment.'}

  # Do not silently render reports using templates from a different revision.
  $revision=(& git.exe -C $root rev-parse HEAD 2>$null)
  if($LASTEXITCODE -eq 0 -and $revision){$env:LOBNAN_REPORT_RUNTIME_REVISION=$revision.Trim()}
  $env:SYNC_AUTH_MODE='users'
  # Enable the authenticated, server-validated invoice revision transaction.
  # Unsupported payment/tax/legacy ledger states still fail closed.
  $env:SYNC_ENABLE_INVOICE_REVISIONS='1'
  $env:SYNC_BIND_HOST='127.0.0.1'
  $env:SYNC_PORT='4577'
  $env:SYNC_ALLOWED_ORIGINS=($allowedOrigins -join ',')
  $env:CF_ACCESS_REQUIRED='0'
  # Explicit maintenance only. Never triggered by a normal startup or health query.
  if($ClearingNumberReconcile -ne 'none' -or $ClearingNumberFormat -ne 'none'){
    if($ClearingNumberReconcile -ne 'none' -and $ClearingNumberFormat -ne 'none'){throw 'SELECT_ONE_CLEARING_MIGRATION'}
    $isFormat=$ClearingNumberFormat -ne 'none'
    $mode=if($isFormat){$ClearingNumberFormat}else{$ClearingNumberReconcile}
    $cliName=if($isFormat){'clearing-eight-digit-cli.mjs'}else{'clearing-number-reconcile-cli.mjs'}
    $cli=Join-Path $root ('local-server\'+$cliName)
    if(!(Test-Path -LiteralPath $cli)){throw 'CLEARING_RECONCILE_CLI_NOT_FOUND'}
    if($mode -eq 'apply'){
      $dir=Join-Path $pgRoot 'backups\clearing-number-reconcile'
      New-Item -ItemType Directory -Path $dir -Force | Out-Null
      $backupPrefix=if($isFormat){'before-clearing-eight-digit-'}else{'before-clearing-renumber-'}
      $backup=Join-Path $dir ($backupPrefix+(Get-Date -Format 'yyyyMMdd-HHmmss')+'.dump')
      $dump=Join-Path $pgRoot 'pgsql-17\pgsql\bin\pg_dump.exe'
      $restore=Join-Path $pgRoot 'pgsql-17\pgsql\bin\pg_restore.exe'
      if(!(Test-Path $dump) -or !(Test-Path $restore)){throw 'POSTGRES_BACKUP_BINARIES_MISSING'}
      # Use the already-unlocked in-process credential for this single backup.
      # Never print or persist it; do not pass it to the Node runtime.
      $dumpExit=-1
      try {
        $env:PGPASSWORD=$pwd
        & $dump -w -Fc -h 127.0.0.1 -U lobnan_pg_admin -d lobnan_main -f $backup
        $dumpExit=$LASTEXITCODE
      } finally {
        Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
      }
      if($dumpExit -ne 0 -or !(Test-Path $backup) -or (Get-Item $backup).Length -lt 1024){
        throw 'CLEARING_RECONCILE_BACKUP_FAILED'
      }
      & $restore -l $backup | Out-Null
      if($LASTEXITCODE -ne 0){throw 'CLEARING_RECONCILE_BACKUP_NOT_READABLE'}
      Write-Host 'CLEARING_RECONCILE_BACKUP_VERIFIED'
    }
    & node.exe $cli ('--'+$mode)
    if($LASTEXITCODE -ne 0){throw 'CLEARING_RECONCILE_ABORTED_NO_PARTIAL_COMMIT'}
    $label=if($isFormat){'CLEARING_EIGHT_DIGIT_'}else{'CLEARING_RECONCILE_'}
    Write-Host ($label+$mode.ToUpperInvariant()+'_DONE')
    return
  }
  if(Get-NetTCPConnection -State Listen -LocalPort 4577 -ErrorAction SilentlyContinue){
    # Safe for Windows Startup: do not replace an existing listener, and only
    # succeed when the local service identifies itself as the user-auth API.
    try {
      $existing=Invoke-RestMethod -Uri 'http://127.0.0.1:4577/api/v1/health' -TimeoutSec 5
      if($existing.authMode -ne 'users' -or $existing.workspace -ne 'lobnan_main'){
        throw 'Unexpected local listener'
      }
      Write-Host 'SECURE_API_ALREADY_RUNNING: 127.0.0.1:4577' -ForegroundColor Green
      exit 0
    }catch{throw 'Port 4577 is occupied by an unknown or unhealthy service; refusing to replace it.'}
  }
  # Publisher OAuth credentials are encrypted at rest for this Windows user.
  # The program never asks staff or clients to configure Google Cloud.
  $webOAuthPath=Join-Path $pgRoot 'private\google-drive-web-oauth.dpapi.json'
  if(Test-Path -LiteralPath $webOAuthPath -PathType Leaf){
    . (Join-Path $PSScriptRoot 'drive-web-oauth-config.ps1')
    $webOAuth=Read-LobnanDriveWebOAuth -StoragePath $webOAuthPath
    $env:GOOGLE_OAUTH_CLIENT_ID=$webOAuth.ClientId
    $env:GOOGLE_OAUTH_CLIENT_SECRET=$webOAuth.ClientSecret
    $env:GOOGLE_OAUTH_REDIRECT_URI=$webOAuth.RedirectUri
    $env:LOBNAN_RCLONE_WEB_OAUTH_ENABLED='1'
    $driveWebCredentialsLoaded=$true
    $webOAuth=$null
  }
  # Optional cloud command webhook: DPAPI file is readable only by this
  # Windows user on this machine. Do not print it or pass it on the CLI.
  $telegramSecretPath=Join-Path $pgRoot 'private\telegram-webhook-secret.dpapi'
  if(Test-Path -LiteralPath $telegramSecretPath -PathType Leaf){
    $encrypted=(Get-Content -LiteralPath $telegramSecretPath -Raw).Trim()
    $credential=New-Object System.Management.Automation.PSCredential('telegram-webhook',(ConvertTo-SecureString -String $encrypted))
    $secret=$credential.GetNetworkCredential().Password
    if($secret -notmatch '^[A-Za-z0-9_-]{32,256}$'){throw 'Invalid Telegram webhook secret configuration'}
    $env:TELEGRAM_WEBHOOK_SECRET=$secret
    $telegramCloudSecretLoaded=$true
    $secret=$null
    $credential=$null
  }
  $stdout=Join-Path $logdir 'sync-api.stdout.log'
  $stderr=Join-Path $logdir 'sync-api.stderr.log'
  $process=Start-Process -FilePath 'node.exe' -ArgumentList @('"' + $server + '"') -PassThru -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr
  if(!$process){throw 'Unable to start Node server'}
  Start-Sleep -Seconds 3
  try{
    $response=Invoke-RestMethod -Uri 'http://127.0.0.1:4577/api/v1/health' -TimeoutSec 5
    if($response.authMode -ne 'users'){throw 'Refusing legacy shared-device token mode.'}
    Write-Host 'SECURE_API_LOCAL_ONLY_READY: 127.0.0.1:4577' -ForegroundColor Green
  }catch{
    throw 'API health check failed. Inspect D:\LobnanData\logs\sync-api.stderr.log'
  }
}finally{
  $pwd=$null
  if($telegramCloudSecretLoaded){Remove-Item Env:TELEGRAM_WEBHOOK_SECRET -ErrorAction SilentlyContinue}
  if($driveWebCredentialsLoaded){
    foreach($key in @('GOOGLE_OAUTH_CLIENT_ID','GOOGLE_OAUTH_CLIENT_SECRET',
        'GOOGLE_OAUTH_REDIRECT_URI','LOBNAN_RCLONE_WEB_OAUTH_ENABLED')){
      Remove-Item -Path ('Env:'+$key) -ErrorAction SilentlyContinue
    }
  }
  $env:DATABASE_URL=$null
  Remove-Item Env:LOBNAN_REPORT_RUNTIME_REVISION -ErrorAction SilentlyContinue
  Remove-Item Env:LOBNAN_PDF_ELECTRON_PATH -ErrorAction SilentlyContinue
}
Write-Host 'API is private and has not yet been published through zrok.'
Write-Host 'Do not point the public tunnel at API until role tests, snapshot import and browser CORS tests are complete.'
