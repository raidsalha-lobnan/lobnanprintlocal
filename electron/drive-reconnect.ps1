# Server-only Google Drive consent. No OAuth credentials bundled in this script.
param([Parameter(Mandatory=$true)][string]$ExpectedEmail)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false)
$OutputEncoding=[Console]::OutputEncoding
$ExpectedEmail=$ExpectedEmail.Trim().ToLowerInvariant()
if($ExpectedEmail.Length -gt 254 -or $ExpectedEmail -notmatch '^[^\s@]+@[^\s@]+\.[^\s@]+$'){
 throw 'INVALID_GOOGLE_OWNER_EMAIL'
}
$rclone='D:\LobnanData\tools\rclone\rclone.exe'
$statusFile='D:\LobnanData\logs\lobnan-drive-owner-status.txt'
$localProbe=$null
$remoteProbe=$null
$candidate=$null
function Status([string]$s){
 try{Set-Content -LiteralPath $statusFile -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss')+' | '+$s) -Encoding ASCII}catch{}
}
try{
 if($env:COMPUTERNAME -ne 'DESKTOP-DFLR51F'){throw 'SERVER_REQUIRED'}
 if(!(Test-Path -LiteralPath $rclone)){throw 'RCLONE_MISSING'}
 $cfg=Join-Path $env:APPDATA 'rclone\rclone.conf'
 if(!(Test-Path -LiteralPath $cfg)){throw 'RCLONE_CONFIG_MISSING'}
 $remotes=@(& $rclone listremotes --config $cfg)
 if($LASTEXITCODE -ne 0 -or $remotes -notcontains 'lobnan-gdrive:' -or
    $remotes -notcontains 'lobnan-encrypted:'){throw 'RCLONE_REMOTE_MISSING'}
 # Use an ISOLATED copy until identity, historical backups and original
 # attachment bytes are all verified. The live rclone config is unchanged
 # throughout the Google sign-in flow.
 $oldHash=(Get-FileHash -LiteralPath $cfg -Algorithm SHA256).Hash
 $candidate=$cfg+'.owner-pending-'+[guid]::NewGuid().ToString('N')
 Copy-Item -LiteralPath $cfg -Destination $candidate -ErrorAction Stop
 Set-Acl -LiteralPath $candidate -AclObject (Get-Acl -LiteralPath $cfg)
 Status 'AWAITING_GOOGLE_CONSENT'
 Write-Host ('LOBNAN Google Drive. Approve ONLY this Google Account: '+$ExpectedEmail) -ForegroundColor Yellow
 Write-Host 'Approve permissions in the official Google browser window. Do not disclose passwords or authorization codes.'
 # rclone asks whether to launch the browser. Answer only its local setup
 # prompts automatically; the user must still grant Google OAuth explicitly.
 ('y','y') | & $rclone config reconnect 'lobnan-gdrive:' --config $candidate
 if($LASTEXITCODE -ne 0){throw 'CONSENT_FAILED'}
 # The Google login_hint is not an authorization proof. Verify Google itself
 # reports the expected email from the newly authorized token.
 $raw=Get-Content -LiteralPath $candidate -Raw -Encoding UTF8
 $section=([regex]::Match($raw,'(?ms)^\[lobnan-gdrive\](.*?)(?=\r?\n\[|\z)')).Groups[1].Value
 $tokenRow=([regex]::Match($section,'(?m)^token\s*=\s*(\{.*\})\s*$')).Groups[1].Value
 if(!$tokenRow){throw 'GOOGLE_OAUTH_ACCESS_TOKEN_MISSING'}
 $tokenInfo=$tokenRow|ConvertFrom-Json
 if(!$tokenInfo.access_token){throw 'GOOGLE_OAUTH_ACCESS_TOKEN_MISSING'}
 $headers=@{Authorization='Bearer '+[string]$tokenInfo.access_token}
 # Drive about returns the verified account email under the existing rclone
 # Drive scope; the old Desktop consent may not include userinfo.email.
 $identity=Invoke-RestMethod -Uri 'https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)' -Headers $headers -TimeoutSec 15
 if([string]$identity.user.emailAddress -ine $ExpectedEmail){throw 'GOOGLE_OWNER_EMAIL_MISMATCH'}
 Status 'CHECKING_HISTORICAL_BACKUPS'
 $history=@(& $rclone lsf 'lobnan-encrypted:' --files-only --max-depth 1 --config $candidate --log-level ERROR)
 $listed=$LASTEXITCODE
 $oldBackups=@($history|Where-Object{$_ -match '\.dump$'})
 if($listed -ne 0 -or $oldBackups.Count -lt 1){throw 'HISTORICAL_BACKUPS_NOT_FOUND'}
 Status 'VERIFYING_ORIGINAL_ATTACHMENT_STORAGE'
 $localProbe=Join-Path $env:TEMP ('lobnan-probe-'+[Guid]::NewGuid().ToString('N')+'.txt')
 $remoteProbe='lobnan-encrypted:attachments/att_'+[Guid]::NewGuid().ToString()
 $expected='LOBNAN_ORIGINAL_'+[Guid]::NewGuid().ToString('N')
 [IO.File]::WriteAllText($localProbe,$expected,[Text.UTF8Encoding]::new($false))
 & $rclone copyto $localProbe $remoteProbe --config $candidate --retries 2 --log-level ERROR
 if($LASTEXITCODE -ne 0){throw 'ATTACHMENT_UPLOAD_FAILED'}
 $value=(& $rclone cat $remoteProbe --config $candidate --log-level ERROR | Out-String).Trim()
 if($LASTEXITCODE -ne 0 -or $value -cne $expected){throw 'ATTACHMENT_ORIGINAL_READBACK_FAILED'}
 # Remove only the synthetic probe while the candidate credential still exists.
 & $rclone deletefile $remoteProbe --config $candidate --log-level ERROR 2>$null|Out-Null
 $remoteProbe=$null
 # Another service can rotate the existing rclone token during consent.
 # Never overwrite its changes. Re-run consent instead.
 if((Get-FileHash -LiteralPath $cfg -Algorithm SHA256).Hash -cne $oldHash){
   throw 'RCLONE_CONFIG_CHANGED_RETRY'
 }
 $backup=$cfg+'.before-consent-'+(Get-Date -Format 'yyyyMMdd-HHmmss')+'.bak'
 [IO.File]::Replace($candidate,$cfg,$backup)
 $candidate=$null
 Status 'CONNECTED_AND_ORIGINAL_ATTACHMENT_BYTES_VERIFIED_BACKUP_PENDING'
 Write-Host 'Google Account identity, encrypted historical backups and original attachment bytes verified.' -ForegroundColor Green
 Write-Host 'Hourly PostgreSQL backup uploads still require separate verification.'
}catch{
 $err=[string]$_.Exception.Message
 if($err -notmatch '^[A-Z0-9_]{5,90}$'){$err='GOOGLE_DRIVE_CHECK_FAILED'}
 Status ('ERROR_'+$err)
 Write-Host ('The existing Google Drive config was preserved. Connection error: '+$err) -ForegroundColor Red
}finally{
 if($localProbe -and (Test-Path -LiteralPath $localProbe)){
   Remove-Item -LiteralPath $localProbe -Force -ErrorAction SilentlyContinue
 }
 if($remoteProbe -and $candidate -and (Test-Path -LiteralPath $candidate)){
   & $rclone deletefile $remoteProbe --config $candidate --log-level ERROR 2>$null | Out-Null
 }
 if($candidate -and (Test-Path -LiteralPath $candidate)){
   Remove-Item -LiteralPath $candidate -Force -ErrorAction SilentlyContinue
 }
}
Write-Host 'Press Enter to close this window.'
[void][Console]::ReadLine()
