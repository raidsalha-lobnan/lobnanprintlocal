# Packaged owner-only Google Drive reauthorization. NO credentials inside.
$ErrorActionPreference='Stop'
# Preserve Arabic filenames as UTF-8, matching the production hourly backup script.
[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false)
$OutputEncoding=[Console]::OutputEncoding
$rclone='D:\LobnanData\tools\rclone\rclone.exe'
$statusFile='D:\LobnanData\logs\lobnan-drive-owner-status.txt'
$localProbe=$null
$remoteProbe=$null
function Status([string]$s){
 try{Set-Content -LiteralPath $statusFile -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss')+' | '+$s) -Encoding ASCII}catch{}
}
try{
 if($env:COMPUTERNAME -ne 'DESKTOP-DFLR51F'){throw 'SERVER_REQUIRED'}
 if(!(Test-Path -LiteralPath $rclone)){throw 'RCLONE_MISSING'}
 $remotes=@(& $rclone listremotes)
 if($LASTEXITCODE -ne 0 -or $remotes -notcontains 'lobnan-gdrive:' -or $remotes -notcontains 'lobnan-encrypted:'){throw 'RCLONE_REMOTE_MISSING'}
 $cfg=Join-Path $env:APPDATA 'rclone\rclone.conf'
 if(!(Test-Path -LiteralPath $cfg)){throw 'RCLONE_CONFIG_MISSING'}
 $copy=$cfg+'.before-consent-'+(Get-Date -Format 'yyyyMMdd-HHmmss')+'.bak'
 Copy-Item -LiteralPath $cfg -Destination $copy -ErrorAction Stop
 Set-Acl -LiteralPath $copy -AclObject (Get-Acl -LiteralPath $cfg)
 Status 'AWAITING_GOOGLE_CONSENT'
 Write-Host 'LOBNAN Google Drive. Choose the SAME Google account used for earlier encrypted backups.' -ForegroundColor Yellow
 Write-Host 'Approve Google permissions in the browser. If asked to use your browser, type Y.'
 Write-Host 'Do not disclose authorization URLs, passwords or tokens.'
 & $rclone config reconnect 'lobnan-gdrive:'
 if($LASTEXITCODE -ne 0){throw 'CONSENT_FAILED'}
 Status 'CHECKING_HISTORICAL_BACKUPS'
 $history=@(& $rclone lsf 'lobnan-encrypted:' --files-only --max-depth 1 --log-level ERROR)
 # Hourly PostgreSQL .dump files are stored at the crypt REMOTE ROOT, not /backups.
 $oldBackups=@($history|Where-Object{$_ -match '\.dump$'})
 if($LASTEXITCODE -ne 0 -or $oldBackups.Count -lt 1){throw 'HISTORICAL_BACKUPS_NOT_FOUND'}
 Status 'VERIFYING_ORIGINAL_ATTACHMENT_STORAGE'
 $localProbe=Join-Path $env:TEMP ('lobnan-probe-'+[Guid]::NewGuid().ToString('N')+'.txt')
 $remoteProbe='lobnan-encrypted:attachments/att_'+[Guid]::NewGuid().ToString()
 $expected='LOBNAN_ORIGINAL_'+[Guid]::NewGuid().ToString('N')
 [IO.File]::WriteAllText($localProbe,$expected,(New-Object System.Text.UTF8Encoding($false)))
 & $rclone copyto $localProbe $remoteProbe --retries 2 --log-level ERROR
 if($LASTEXITCODE -ne 0){throw 'ATTACHMENT_UPLOAD_FAILED'}
 $value=(& $rclone cat $remoteProbe --log-level ERROR | Out-String).Trim()
 if($LASTEXITCODE -ne 0 -or $value -cne $expected){throw 'ATTACHMENT_ORIGINAL_READBACK_FAILED'}
 Status 'CONNECTED_AND_ORIGINAL_ATTACHMENT_BYTES_VERIFIED_BACKUP_PENDING'
 Write-Host 'Google Drive, historical backups, and original attachment round-trip verified.' -ForegroundColor Green
 Write-Host 'Scheduled PostgreSQL backup upload still requires separate verification.'
}catch{
 $err=[string]$_.Exception.Message
 if($err -notmatch '^[A-Z0-9_]{5,90}$'){$err='GOOGLE_DRIVE_CHECK_FAILED'}
 Status ('ERROR_'+$err)
 Write-Host ('Google Drive check failed: '+$err) -ForegroundColor Red
}finally{
 if($localProbe -and (Test-Path -LiteralPath $localProbe)){Remove-Item -LiteralPath $localProbe -Force -ErrorAction SilentlyContinue}
 if($remoteProbe){& $rclone deletefile $remoteProbe --log-level ERROR 2>$null|Out-Null}
}
Write-Host 'Press Enter to close this window.'
[void][Console]::ReadLine()
