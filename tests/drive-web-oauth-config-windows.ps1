$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$temp=Join-Path $env:TEMP ('lobnan-test-drive-web-oauth-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $temp -Force | Out-Null
$callback='https://lobnanprintlocal.vercel.app/api/v1/drive/oauth/callback'
$secret='TEST_ONLY_DO_NOT_USE_IN_PRODUCTION_2026'
$web=[ordered]@{
  project_id='unit-test-project'
  client_id='12345-unit-test.apps.googleusercontent.com'
  client_secret=$secret
  redirect_uris=@($callback)
}
$good=Join-Path $temp 'good.json'
$dest=Join-Path $temp 'sealed.json'
$bad=Join-Path $temp 'desktop.json'
$wrong=Join-Path $temp 'wrong-redirect.json'
$reject=Join-Path $temp 'rejected.json'
try{
  @{web=$web}|ConvertTo-Json -Depth 6|Set-Content -LiteralPath $good -Encoding UTF8
  & (Join-Path $root 'scripts\install-google-drive-web-oauth.ps1') -CredentialsFile $good -StoragePath $dest | Out-Null
  if(!(Test-Path -LiteralPath $dest)){throw 'SECURE_STORE_NOT_CREATED'}
  $stored=Get-Content -LiteralPath $dest -Raw
  if($stored.Contains($secret)){throw 'PLAIN_SECRET_LEAKED_TO_DISK'}
  if(!(Get-Acl -LiteralPath $dest).AreAccessRulesProtected){throw 'INHERITED_FILE_ACL'}
  . (Join-Path $root 'scripts\drive-web-oauth-config.ps1')
  $result=Read-LobnanDriveWebOAuth -StoragePath $dest
  if($result.ClientId -cne $web.client_id -or
     $result.ClientSecret -cne $secret -or
     $result.RedirectUri -cne $callback){throw 'WEB_OAUTH_DPAPI_READBACK_MISMATCH'}
  if(Read-LobnanDriveWebOAuth -StoragePath (Join-Path $temp 'missing.json')){
    throw 'MISSING_CONFIGURATION_NOT_NULL'
  }
  @{installed=$web}|ConvertTo-Json -Depth 6|Set-Content -LiteralPath $bad -Encoding UTF8
  $blocked=$false
  try{
    & (Join-Path $root 'scripts\install-google-drive-web-oauth.ps1') -CredentialsFile $bad -StoragePath $reject | Out-Null
  }catch{$blocked=([string]$_ -match 'GOOGLE_WEB_CLIENT_JSON_REQUIRED')}
  if(!$blocked -or (Test-Path -LiteralPath $reject)){throw 'DESKTOP_CREDENTIAL_NOT_REJECTED'}
  $web.redirect_uris=@('https://bad.example.com/oauth/callback')
  @{web=$web}|ConvertTo-Json -Depth 6|Set-Content -LiteralPath $wrong -Encoding UTF8
  $blocked=$false
  try{
    & (Join-Path $root 'scripts\install-google-drive-web-oauth.ps1') -CredentialsFile $wrong -StoragePath $reject | Out-Null
  }catch{$blocked=([string]$_ -match 'REDIRECT_URI_NOT_REGISTERED')}
  if(!$blocked -or (Test-Path -LiteralPath $reject)){throw 'WRONG_REDIRECT_NOT_REJECTED'}
  Write-Output 'PASS: WEB_CLIENT_DPAPI_IMPORT'
  Write-Output 'PASS: PROTECTED_FILE_ACL'
  Write-Output 'PASS: WEB_CLIENT_SECRET_NOT_STORED_IN_PLAINTEXT'
  Write-Output 'PASS: SAME_USER_SECURE_READBACK'
  Write-Output 'PASS: WRONG_CLIENT_TYPE_AND_REDIRECT_FAIL_CLOSED'
}finally{
  $result=$null
  Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue
}
