# Run locally on the owner's trusted Windows workstation, NOT in chat.
param([string]$Repository='raidsalha-lobnan/lobnanprintlocal',
      [string]$SigningDirectory="$env:USERPROFILE\Documents\LobnanSigning")
$ErrorActionPreference='Stop'
if($Repository -notmatch '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'){ throw 'Invalid repository' }
foreach($exe in @('keytool','gh')){
  if(-not (Get-Command $exe -ErrorAction SilentlyContinue)){
    throw "Missing $exe. Install JDK 17+ and GitHub CLI (gh auth login)."
  }
}
& gh auth status
if($LASTEXITCODE -ne 0){throw 'GitHub CLI is not authenticated'}
New-Item -ItemType Directory -Path $SigningDirectory -Force | Out-Null
$keyPath=Join-Path $SigningDirectory 'lobnan-scanner-release.p12'
$alias='lobnan_scanner'
if(-not (Test-Path -LiteralPath $keyPath)){
  Write-Host 'Create one permanent keystore. Choose a strong password at the prompt.' -ForegroundColor Cyan
  & keytool -genkeypair -v -keystore $keyPath -storetype PKCS12 -alias $alias -keyalg RSA -keysize 3072 -validity 15000 -dname 'CN=Lobnan Print Android, OU=Mobile Apps, O=Lobnan Press'
  if($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $keyPath)){throw 'Key generation failed'}
}else{
  Write-Host 'Reusing existing key; do not regenerate an update signing identity.' -ForegroundColor Yellow
}
& keytool -list -keystore $keyPath -storetype PKCS12 -alias $alias
if($LASTEXITCODE -ne 0){throw 'Keystore verification failed'}
$securePassword=Read-Host 'Enter the same keystore password for uploading private GitHub Secrets' -AsSecureString
$ptr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
try{
  $password=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
  if([string]::IsNullOrEmpty($password)){throw 'Empty password'}
  $base64=[Convert]::ToBase64String([IO.File]::ReadAllBytes($keyPath))
  $secrets=[ordered]@{
    LOBNAN_ANDROID_KEYSTORE_BASE64=$base64
    LOBNAN_ANDROID_STORE_PASSWORD=$password
    LOBNAN_ANDROID_KEY_ALIAS=$alias
    LOBNAN_ANDROID_KEY_PASSWORD=$password
  }
  $ghPath=(Get-Command gh).Source
  foreach($name in @($secrets.Keys)){
    $psi=New-Object Diagnostics.ProcessStartInfo
    $psi.FileName=$ghPath
    $psi.Arguments="secret set $name --repo $Repository"
    $psi.UseShellExecute=$false
    $psi.RedirectStandardInput=$true
    $psi.RedirectStandardError=$true
    $psi.CreateNoWindow=$true
    $proc=[Diagnostics.Process]::Start($psi)
    try{
      $proc.StandardInput.Write([string]$secrets[$name])
      $proc.StandardInput.Close()
      $errorText=$proc.StandardError.ReadToEnd()
      $proc.WaitForExit()
      if($proc.ExitCode -ne 0){throw "Could not set $name : $errorText"}
      Write-Host "Secret configured: $name" -ForegroundColor Green
    }finally{$proc.Dispose()}
  }
}finally{
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
  Remove-Variable password,base64,secrets -ErrorAction SilentlyContinue
}
Write-Host "Keystore: $keyPath" -ForegroundColor Green
Write-Host 'Keep TWO encrypted private backups. Never commit or send the key or password.'
Write-Host 'Then trigger GitHub Actions: Android phone scanner APK > Run workflow (main).'
