# Provision the existing, matching Electron release from the local Electron cache.
# No database access or network downloads; run before publishing/restarting.
param([string]$Root='D:\LobnanData\pdf-runtime')
$ErrorActionPreference='Stop'
$version='44.0.0'
$dest=Join-Path $Root ('electron-'+$version)
if(Test-Path (Join-Path $dest 'electron.exe')){
 if((Get-Content (Join-Path $dest 'version') -Raw).Trim() -ne $version){throw 'PDF_RUNTIME_VERSION_MISMATCH'}
 Write-Output 'PDF_CHROMIUM_RUNTIME_READY'
 exit 0
}
$archive=Get-ChildItem "$env:LOCALAPPDATA\electron\Cache" -File -Recurse -Filter "electron-v$version-win32-x64.zip" | Select-Object -First 1
if(!$archive){throw 'MATCHING_ELECTRON_CACHE_NOT_FOUND'}
New-Item -ItemType Directory -Path $Root -Force|Out-Null
$stage=Join-Path $Root ('stage-'+[guid]::NewGuid().ToString('N'))
try{
 Expand-Archive -LiteralPath $archive.FullName -DestinationPath $stage
 if((Get-Content (Join-Path $stage 'version') -Raw).Trim() -ne $version -or !(Test-Path (Join-Path $stage 'electron.exe'))){throw 'PDF_RUNTIME_VERSION_MISMATCH'}
 Move-Item -LiteralPath $stage -Destination $dest
 Write-Output 'PDF_CHROMIUM_RUNTIME_READY'
}finally{if(Test-Path $stage){Remove-Item -LiteralPath $stage -Recurse -Force}}
