# Start only the per-user loopback PDF helper, never the database or public tunnel.
param([string]$Runtime='D:\LobnanData\pdf-runtime\electron-44.0.0\electron.exe')
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
if(!(Test-Path -LiteralPath $Runtime)){throw 'PDF_CHROMIUM_NOT_READY'}
$listener=Get-NetTCPConnection -State Listen -LocalPort 4578 -ErrorAction SilentlyContinue
if($listener){
 $process=Get-CimInstance Win32_Process -Filter "ProcessId=$($listener[0].OwningProcess)"
 if($listener[0].LocalAddress -ne '127.0.0.1' -or $process.Name -ne 'node.exe' -or $process.CommandLine -notmatch 'start-local-pdf-bridge\.mjs'){throw 'LOCAL_PDF_PORT_OCCUPIED'}
 Write-Output 'LOCAL_PDF_ALREADY_RUNNING'
 exit 0
}
$dir=Join-Path $env:LOCALAPPDATA 'LobnanPDF'
New-Item -ItemType Directory -Path $dir -Force|Out-Null
$env:LOBNAN_PDF_ELECTRON_PATH=$Runtime
$server=Join-Path $root 'local-server\start-local-pdf-bridge.mjs'
try{
 $p=Start-Process -FilePath 'node.exe' -ArgumentList @('"'+$server+'"') -WorkingDirectory $root -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $dir 'pdf.stdout.log') -RedirectStandardError (Join-Path $dir 'pdf.stderr.log')
 Start-Sleep -Milliseconds 1200
 $check=Get-NetTCPConnection -State Listen -LocalPort 4578 -ErrorAction SilentlyContinue | Where-Object {$_.OwningProcess -eq $p.Id -and $_.LocalAddress -eq '127.0.0.1'}
 if(!$check){throw 'LOCAL_PDF_START_FAILED'}
 Write-Output 'LOCAL_PDF_READY'
 Write-Output ('PAIRING_CODE_FILE: '+(Join-Path $dir 'pairing-code.txt'))
}finally{Remove-Item Env:LOBNAN_PDF_ELECTRON_PATH -ErrorAction SilentlyContinue}
