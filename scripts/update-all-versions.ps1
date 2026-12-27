# Update server and the report runtime to exactly the same Git revision.
# The Windows installer and Vercel deployment are published separately by CI.
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
Set-Location $root
function Assert-Exit([string]$Message){if($LASTEXITCODE -ne 0){throw $Message}}
# Remember whether cloud Telegram is expected before the restart. Never read
# or print the encrypted secret; its presence is sufficient.
$expectWebhook=Test-Path -LiteralPath 'D:\LobnanData\private\telegram-webhook-secret.dpapi' -PathType Leaf
if($env:TELEGRAM_WEBHOOK_SECRET){$expectWebhook=$true}
try {
 $before=Invoke-RestMethod 'http://127.0.0.1:4577/api/v1/health' -TimeoutSec 5
 if($before.telegramTransport -eq 'cloud-webhook-configured'){$expectWebhook=$true}
} catch {
 # The old API may already be offline. Keep the configuration-based decision.
}
git fetch origin main
Assert-Exit 'FETCH_FAILED'
if(git status --porcelain --untracked-files=no){throw 'LOCAL_CHANGES_FOUND'}
$previous=(git rev-parse HEAD).Trim()
Assert-Exit 'PREVIOUS_REVISION_UNKNOWN'
$target=(git rev-parse origin/main).Trim()
Assert-Exit 'TARGET_REVISION_UNKNOWN'
if($previous -ne $target){
 git branch ("backup-before-update-"+(Get-Date -Format 'yyyyMMdd-HHmmss')) $previous
 Assert-Exit 'CODE_BACKUP_FAILED'
 git switch --detach $target
 Assert-Exit 'UPDATE_FAILED'
}
# Build with current lockfile; do not reinstall or erase the PostgreSQL directory,
# local-server/node_modules, sync storage, or user documents.
npm.cmd ci --ignore-scripts --no-audit --no-fund
Assert-Exit 'APPLICATION_DEPENDENCIES_FAILED'
npm.cmd run lint
Assert-Exit 'TYPESCRIPT_CHECK_FAILED'
npm.cmd run prepare:tax-font
Assert-Exit 'FONT_PREPARATION_FAILED'
$env:VITE_SYNC_LOGIN_MODE='users'
$env:VITE_SYNC_BACKEND='local-postgres'
& node.exe '.\node_modules\vite\bin\vite.js' build
Assert-Exit 'FRONTEND_BUILD_FAILED'
& node.exe '.\local-server\build-report-runtime.mjs'
Assert-Exit 'REPORT_RUNTIME_BUILD_FAILED'
foreach($file in @('server.mjs','telegram-report-worker.mjs','official-report-renderer.mjs','print-surface-pdf.mjs','sync-service.mjs')){
 & node.exe --check (Join-Path 'local-server' $file)
 Assert-Exit 'SERVER_SYNTAX_CHECK_FAILED'
}
powershell.exe -NoProfile -ExecutionPolicy Bypass -File '.\scripts\restart-secure-sync-windows.ps1'
Assert-Exit 'RESTART_FAILED'
# A healthy private API may start before Telegram's cloud handshake completes.
$readinessScript=Join-Path $root 'scripts\wait-for-update-readiness.mjs'
if($expectWebhook){
 & node.exe $readinessScript --expect-webhook
}else{
 & node.exe $readinessScript
}
Assert-Exit 'SERVER_READINESS_FAILED'
Write-Host ('SERVER_UPDATE_COMPLETED: '+$target) -ForegroundColor Green
