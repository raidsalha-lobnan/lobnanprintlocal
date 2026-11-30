# Update server and the report runtime to exactly the same Git revision.
# The Windows installer and Vercel deployment are published separately by CI.
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
Set-Location $root
function Assert-Exit([string]$Message){if($LASTEXITCODE -ne 0){throw $Message}}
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
$env:VITE_PUBLIC_SYNC_API_URL='https://lobnan-api.shares.zrok.io'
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
Invoke-RestMethod 'http://127.0.0.1:4577/api/v1/health' | ConvertTo-Json -Depth 5
Write-Host ('SERVER_AND_TELEGRAM_UPDATED: '+$target) -ForegroundColor Green
