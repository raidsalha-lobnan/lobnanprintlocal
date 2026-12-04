# Read only a publisher-installed WEB OAuth credential. The Google client
# secret is DPAPI protected for the same Windows user that runs the API.
# Never echo the secret, token, or encrypted payload.
function Read-LobnanDriveWebOAuth {
  param([string]$StoragePath='D:\LobnanData\private\google-drive-web-oauth.dpapi.json')
  if(!(Test-Path -LiteralPath $StoragePath -PathType Leaf)){return $null}
  $record=Get-Content -LiteralPath $StoragePath -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
  $redirect='https://lobnanprintlocal.vercel.app/api/v1/drive/oauth/callback'
  if($record.schema -ne 'lobnan-google-drive-web-oauth-v1' -or
     [string]$record.redirectUri -cne $redirect -or
     [string]$record.clientId -notmatch '^[A-Za-z0-9_-]+[.]apps[.]googleusercontent[.]com$' -or
     [string]::IsNullOrWhiteSpace([string]$record.clientSecretDpapi)){
    throw 'GOOGLE_DRIVE_WEB_OAUTH_SECURE_CONFIG_INVALID'
  }
  try {
    $secure=ConvertTo-SecureString -String ([string]$record.clientSecretDpapi) -ErrorAction Stop
    $credential=New-Object System.Management.Automation.PSCredential('google-web-oauth',$secure)
    $secret=$credential.GetNetworkCredential().Password
    if([string]::IsNullOrWhiteSpace($secret)){
      throw 'GOOGLE_DRIVE_WEB_OAUTH_SECRET_EMPTY'
    }
    return @{
      ClientId=[string]$record.clientId
      ClientSecret=$secret
      RedirectUri=$redirect
      ProjectId=[string]$record.projectId
    }
  } catch {
    throw 'GOOGLE_DRIVE_WEB_OAUTH_DECRYPTION_FAILED_SAME_WINDOWS_ACCOUNT_REQUIRED'
  }
}
