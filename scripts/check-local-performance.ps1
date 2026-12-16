# Read-only. No invoices, credentials, files, database writes or configuration changes.
param([ValidateRange(3,20)][int]$Samples=7)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$os=Get-CimInstance Win32_OperatingSystem
$cpu=Get-CimInstance Win32_Processor | Measure-Object LoadPercentage -Average
$volumes=Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' |
  Select-Object DeviceID,@{n='freeGiB';e={[math]::Round($_.FreeSpace/1GB,1)}}
$times=@()
$failed=0
for($i=0;$i -lt $Samples;$i++){
  $watch=[Diagnostics.Stopwatch]::StartNew()
  try {
    $r=Invoke-RestMethod -Uri 'http://127.0.0.1:4577/api/v1/health' -TimeoutSec 4 -MaximumRedirection 0
    $watch.Stop()
    if($r.ok -eq $true -and $r.database -eq 'connected' -and $r.workspace -eq 'lobnan_main'){
      $times+=$watch.Elapsed.TotalMilliseconds
    }else{$failed++}
  } catch {$failed++}
  if($i+1 -lt $Samples){Start-Sleep -Milliseconds 400}
}
$times=@($times|Sort-Object)
$median=$null
$peak=$null
if($times.Count -gt 0){
  $low=[int][math]::Floor(($times.Count-1)/2)
  $high=[int][math]::Floor($times.Count/2)
  $median=[math]::Round(($times[$low]+$times[$high])/2,1)
  $peak=[math]::Round($times[-1],1)
}
$rev=git -C $root rev-parse --short HEAD
[pscustomobject]@{
  revision=$rev
  cpuLoadPercent=$cpu.Average
  freeRamMiB=[math]::Round($os.FreePhysicalMemory/1024)
  totalRamMiB=[math]::Round($os.TotalVisibleMemorySize/1024)
  disks=@($volumes)
  apiLoopbackChecks=$Samples
  failedOrWrongWorkspace=$failed
  medianHealthMs=$median
  slowestHealthMs=$peak
  healthMsAscending=@($times|ForEach-Object {[math]::Round($_,1)})
} | ConvertTo-Json -Depth 4
