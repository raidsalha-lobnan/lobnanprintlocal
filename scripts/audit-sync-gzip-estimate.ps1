# Optional READ-ONLY capacity estimate of the last 200 PostgreSQL sync events.
# This DOES NOT alter PostgreSQL, invoices, images, queues or the installed app.
# No customer or invoice contents are printed, persisted or uploaded.
# Output is a gzip estimate for event JSON, NOT measured internet usage.
param([int]$Limit=200)
$ErrorActionPreference='Stop'
if($Limit -lt 1 -or $Limit -gt 200){throw 'SYNC_AUDIT_LIMIT_OUT_OF_RANGE'}
$bin='D:\LobnanData\pgsql-17\pgsql\bin'
$secret='D:\LobnanData\private\postgres-password.dpapi'
$psql=Join-Path $bin 'psql.exe'
if(!(Test-Path $psql)){throw 'PSQL_NOT_FOUND'}
if(!(Test-Path $secret)){throw 'PRIVATE_CREDENTIAL_MISSING'}
$credential=$null
try{
  $secure=ConvertTo-SecureString -String ((Get-Content -LiteralPath $secret -Raw).Trim())
  $credential=New-Object System.Management.Automation.PSCredential('lobnan_pg_admin',$secure)
  $env:PGPASSWORD=$credential.GetNetworkCredential().Password
  $sql="SELECT changes::text FROM (SELECT changes FROM sync_events WHERE workspace='lobnan_main' ORDER BY sequence DESC LIMIT $Limit) AS recent"
  $lines=@(& $psql -X -w -h 127.0.0.1 -p 5432 -U lobnan_pg_admin -d lobnan_main -v ON_ERROR_STOP=1 -A -t -P pager=off -c $sql)
  if($LASTEXITCODE -ne 0){throw 'SYNC_GZIP_READ_ONLY_QUERY_FAILED'}
  $encoder=[System.Text.Encoding]::UTF8
  [long]$totalRaw=0
  [long]$totalEstimated=0
  [long]$compressedEvents=0
  foreach($line in $lines){
    if([string]::IsNullOrEmpty($line)){continue}
    $bytes=$encoder.GetBytes([string]$line)
    $raw=[long]$bytes.Length
    $totalRaw+=$raw
    if($raw -lt 16384 -or $raw -gt 24*1024*1024){
      $totalEstimated+=$raw
      continue
    }
    $memory=New-Object System.IO.MemoryStream
    try{
      $zip=New-Object System.IO.Compression.GZipStream(
        $memory,[System.IO.Compression.CompressionLevel]::Fastest,$true)
      try{$zip.Write($bytes,0,$bytes.Length)}
      finally{$zip.Dispose()}
      $zipSize=[long]$memory.Length
      if($zipSize -lt 0.92*$raw){
        $totalEstimated+=$zipSize
        $compressedEvents++
      }else{$totalEstimated+=$raw}
    }finally{$memory.Dispose()}
  }
  $saved=$totalRaw-$totalEstimated
  $pct=if($totalRaw -gt 0){[math]::Round(100*$saved/$totalRaw,1)}else{0}
  Write-Host ('EVENTS_SAMPLED: '+$lines.Count)
  Write-Host ('RAW_JSON_MB: '+[math]::Round($totalRaw/1MB,2))
  Write-Host ('ESTIMATED_GZIP_MB: '+[math]::Round($totalEstimated/1MB,2))
  Write-Host ('ESTIMATED_JSON_SAVING_PERCENT: '+$pct)
  Write-Host ('EVENTS_BENEFITING_FROM_GZIP: '+$compressedEvents)
  Write-Host 'IMPORTANT: Estimation only. The real HTTP response groups several events and may already be compressed by a proxy.'
  Write-Host 'SYNC_GZIP_READ_ONLY_AUDIT_COMPLETE'
}finally{
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
  $lines=$null
  $credential=$null
  $secure=$null
}
