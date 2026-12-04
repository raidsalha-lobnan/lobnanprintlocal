# One-time publisher-only import from the WEB client JSON downloaded directly
# from Google Cloud. Neither the secret nor the source JSON enters Git, logs,
# ChatGPT or the web application.
param(
  [Parameter(Mandatory=$true)][string]$CredentialsFile,
  [string]$StoragePath='D:\LobnanData\private\google-drive-web-oauth.dpapi.json'
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$expectedRedirect='https://lobnanprintlocal.vercel.app/api/v1/drive/oauth/callback'
$source=(Resolve-Path -LiteralPath $CredentialsFile -ErrorAction Stop).Path
if((Get-Item -LiteralPath $source -ErrorAction Stop).Length -gt 65536){
  throw 'GOOGLE_WEB_CREDENTIAL_FILE_TOO_LARGE'
}
$json=Get-Content -LiteralPath $source -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
if(!$json.PSObject.Properties['web'] -or !$json.web){
  throw 'GOOGLE_WEB_CLIENT_JSON_REQUIRED_NOT_DESKTOP'
}
$web=$json.web
if([string]$web.client_id -notmatch '^[A-Za-z0-9_-]+[.]apps[.]googleusercontent[.]com$' -or
   [string]$web.project_id -notmatch '^[a-z][a-z0-9-]{4,60}$' -or
   ([string]$web.client_secret).Length -lt 10){
  throw 'GOOGLE_WEB_CLIENT_DETAILS_INVALID'
}
if(@($web.redirect_uris) -cnotcontains $expectedRedirect){
  throw 'GOOGLE_WEB_OAUTH_REDIRECT_URI_NOT_REGISTERED'
}
$secure=ConvertTo-SecureString -String ([string]$web.client_secret) -AsPlainText -Force
$protected=ConvertFrom-SecureString -SecureString $secure
$payload=[ordered]@{
  schema='lobnan-google-drive-web-oauth-v1'
  projectId=[string]$web.project_id
  clientId=[string]$web.client_id
  clientSecretDpapi=$protected
  redirectUri=$expectedRedirect
  installedAt=(Get-Date).ToString('o')
}
$folder=Split-Path -Parent $StoragePath
if(!(Test-Path -LiteralPath $folder -PathType Container)){
  New-Item -ItemType Directory -Path $folder -Force -ErrorAction Stop | Out-Null
}
$target=Join-Path $folder (Split-Path -Leaf $StoragePath)
$temp=$target+'.pending-'+[guid]::NewGuid().ToString('N')
$acl=New-Object System.Security.AccessControl.FileSecurity
$acl.SetAccessRuleProtection($true,$false)
$ids=@(
  [System.Security.Principal.WindowsIdentity]::GetCurrent().User,
  ([System.Security.Principal.SecurityIdentifier]::new('S-1-5-18')),
  ([System.Security.Principal.SecurityIdentifier]::new('S-1-5-32-544'))
)
foreach($id in $ids){
  $rule=[System.Security.AccessControl.FileSystemAccessRule]::new(
    $id,[System.Security.AccessControl.FileSystemRights]::FullControl,
    [System.Security.AccessControl.AccessControlType]::Allow)
  $acl.AddAccessRule($rule)
}
try{
  [System.IO.File]::WriteAllText($temp,($payload|ConvertTo-Json -Depth 4),
    (New-Object System.Text.UTF8Encoding($false)))
  Set-Acl -LiteralPath $temp -AclObject $acl -ErrorAction Stop
  if(Test-Path -LiteralPath $target -PathType Leaf){
    $backup=$target+'.previous-'+(Get-Date -Format 'yyyyMMdd-HHmmss')+'.bak'
    Copy-Item -LiteralPath $target -Destination $backup -ErrorAction Stop
    Set-Acl -LiteralPath $backup -AclObject $acl -ErrorAction Stop
  }
  Move-Item -LiteralPath $temp -Destination $target -Force -ErrorAction Stop
  . (Join-Path $PSScriptRoot 'drive-web-oauth-config.ps1')
  $verified=Read-LobnanDriveWebOAuth -StoragePath $target
  if(!$verified -or $verified.ClientId -cne [string]$web.client_id -or
     $verified.ClientSecret -cne [string]$web.client_secret){
    throw 'GOOGLE_WEB_OAUTH_SECURE_READBACK_FAILED'
  }
  Write-Output 'GOOGLE_WEB_OAUTH_DPAPI_IMPORT_VERIFIED=true'
  Write-Output ('GOOGLE_WEB_OAUTH_PROJECT='+[string]$web.project_id)
  Write-Output 'GOOGLE_WEB_OAUTH_REDIRECT_REGISTERED=true'
  Write-Output 'GOOGLE_WEB_OAUTH_GOOGLE_CONSENT_STILL_REQUIRED=true'
}finally{
  if(Test-Path -LiteralPath $temp){Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue}
  $secure=$null
  $protected=$null
  $json=$null
  $web=$null
  $verified=$null
}
