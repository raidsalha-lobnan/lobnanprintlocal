# Synthetic PostgreSQL regression test. NEVER connect to the production cluster.
# Starts a separate temporary PostgreSQL instance on a random loopback port.
# Usage: powershell.exe -NoProfile -File scripts/test-accounting-audits-isolated.ps1
param([string]$PgBin = 'D:\LobnanData\pgsql-17\pgsql\bin')
$ErrorActionPreference='Stop'
$repo=Split-Path -Parent $PSScriptRoot
$psql=Join-Path $PgBin 'psql.exe'
$initdb=Join-Path $PgBin 'initdb.exe'
$pgctl=Join-Path $PgBin 'pg_ctl.exe'
foreach($x in @($psql,$initdb,$pgctl)){if(!(Test-Path -LiteralPath $x)){throw 'Missing PostgreSQL test binary'}}
$dir=Join-Path ([IO.Path]::GetTempPath()) ('lobnan-audit-FIXTURE-ONLY-'+[guid]::NewGuid().ToString('N'))
if($dir -match '(?i)LobnanData|production-main|\\private\\'){throw 'UNSAFE_FIXTURE_DIRECTORY'}
$socket=[Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
$socket.Start()
$port=($socket.LocalEndpoint).Port
$socket.Stop()
$started=$false
function Invoke-Sql([string]$sql) {
 $mutation=Join-Path $dir 'fixture-mutation.sql'
 [IO.File]::WriteAllText($mutation,$sql,[Text.UTF8Encoding]::new($false))
 $result=@(& $psql -X -w -q -A -t -F '|' -v ON_ERROR_STOP=1 -h '127.0.0.1' -p $port -U 'fixture_auditor' -d postgres -f $mutation 2>&1)
 if($LASTEXITCODE -ne 0){throw ('FIXTURE_SQL_FAILED: '+($result -join ' '))}
}
function Run-Audit([string]$file) {
 $env:PGOPTIONS='-c default_transaction_read_only=on -c statement_timeout=60000'
 try {
  $result=@(& $psql -X -w -q -A -t -F '|' -v ON_ERROR_STOP=1 -h '127.0.0.1' -p $port -U 'fixture_auditor' -d postgres -f $file 2>&1)
  if($LASTEXITCODE -ne 0){throw ('AUDIT_EXECUTION_FAILED '+[IO.Path]::GetFileName($file)+': '+($result -join ' '))}
  return @($result|ForEach-Object{[string]$_})
 }finally {Remove-Item Env:PGOPTIONS -ErrorAction SilentlyContinue}
}
function Assert-Count([object[]]$rows,[string]$label,[string]$expected) {
 $match=@($rows|Where-Object{$_ -like ($label+'|*')})
 if($match.Count -ne 1){throw ('AUDIT_LABEL_MISSING_OR_DUPLICATE '+$label+' '+$match.Count)}
 $value=($match[0] -split '\|')[1]
 if($value -ne $expected){throw ('AUDIT_ASSERT '+$label+' expected='+$expected+' actual='+$value)}
 Write-Output ('PASS '+$label+'='+$expected)
}
function Assert-Absence([object[]]$rows,[string]$label) {
 $actual=@($rows|Where-Object{$_ -like ($label+'|*')})
 if($actual.Count -ne 0){throw ('AUDIT_UNEXPECTED_FINDING '+$label)}
 Write-Output ('PASS '+$label+' absent')
}
try {
 New-Item -ItemType Directory -Path $dir -Force|Out-Null
 & $initdb -D $dir -A trust -U fixture_auditor -E UTF8 --no-instructions *> $null
 if($LASTEXITCODE -ne 0){throw 'ISOLATED_INITDB_FAILED'}
 $log=Join-Path $dir 'postgres-fixture.log'
 $startArgs=('-D "{0}" -o "-h 127.0.0.1 -p {1}" -l "{2}" -w start' -f $dir,$port,$log)
 $sp=Start-Process -FilePath $pgctl -ArgumentList $startArgs -NoNewWindow -PassThru -RedirectStandardOutput (Join-Path $dir 'pg-start.out') -RedirectStandardError (Join-Path $dir 'pg-start.err')
 if(-not $sp.WaitForExit(20000)){throw 'ISOLATED_PG_START_TIMEOUT'}
 & (Join-Path $PgBin 'pg_isready.exe') -q -h '127.0.0.1' -p $port
 if($LASTEXITCODE -ne 0){$detail=@(Get-Content (Join-Path $dir 'pg-start.err') -Tail 8;Get-Content (Join-Path $dir 'pg-start.out') -Tail 8;Get-Content $log -Tail 8 -ErrorAction SilentlyContinue) -join ' ';throw ('ISOLATED_PG_NOT_READY: '+$detail)}
 $started=$true
 Write-Output ('ISOLATED_POSTGRES_STARTED port='+$port+' temp_directory_only=true')
 $fixture=Join-Path $repo 'tests\fixtures\accounting-audit-valid.sql'
 $seed=@(& $psql -X -w -q -v ON_ERROR_STOP=1 -h '127.0.0.1' -p $port -U 'fixture_auditor' -d postgres -f $fixture 2>&1)
 if($LASTEXITCODE -ne 0){throw ('FIXTURE_SEED_FAILED: '+($seed -join ' '))}
 $int=Join-Path $repo 'scripts\accounting-integrity-audit.sql'
 $doc=Join-Path $repo 'scripts\accounting-document-chain-audit.sql'
 $a=Run-Audit $int
 $b=Run-Audit $doc
 Assert-Count $a 'INVOICES_VS_REVENUE' '0'
 Assert-Count $a 'UNPOSTED_NON_QUOTATION_INVOICES' '0'
 Assert-Count $a 'QUOTATION_UNEXPECTED_LEDGER' '0'
 Assert-Count $a 'VOUCHER_POSTING_MISMATCH' '0'
 Assert-Count $a 'COUNT_VERIFIED_EMBEDDED_PURCHASE' '1'
 Assert-Absence $b 'MOVEMENT_MISSING_ITEM'
 Assert-Absence $b 'SALE_MOVEMENT_MISSING_INVOICE'
 Write-Output 'PASS synthetic quotation, purchase evidence, null stock tombstone'
 # New broken live stock link must still be an anomaly.
 Invoke-Sql @'
INSERT INTO sync_records VALUES ('lobnan_main','stockMovements','broken-live',
 '{"itemId":"missing-item","quantity":1,"type":"out_sale"}'::jsonb)
'@
 $b=Run-Audit $doc
 $found=@($b|Where-Object{$_ -like 'MOVEMENT_MISSING_ITEM|broken-live|*'})
 if($found.Count -ne 1){throw 'LIVE_MISSING_ITEM_WAS_HIDDEN'}
 Write-Output 'PASS live missing stock item is reported'
 # Missing source-bank withdrawal is not covered by the purchase exemption.
 Invoke-Sql @'
UPDATE sync_records SET value=jsonb_set(value,'{transactions}','[]'::jsonb)
WHERE entity='treasuries' AND record_id='bank1'
'@
 $a=Run-Audit $int
 Assert-Count $a 'VOUCHER_POSTING_MISMATCH' '1'
 Assert-Count $a 'COUNT_VERIFIED_EMBEDDED_PURCHASE' '0'
 Write-Output 'PASS missing treasury leg remains high-priority anomaly'
 # A real unposted sale is a review item (unlike QUO drafts).
 Invoke-Sql @'
INSERT INTO sync_records VALUES ('lobnan_main','invoices','unposted-sale',
 '{"invoiceNumber":"INV-UNPOSTED","isAccountingPosted":false,"totalAmount":100,"customerId":"cust1"}'::jsonb)
'@
 $a=Run-Audit $int
 Assert-Count $a 'UNPOSTED_NON_QUOTATION_INVOICES' '1'
 Write-Output 'PASS non-quotation missing posting stays visible'
 $env:TEST_DATABASE_URL=('postgres://fixture_auditor@127.0.0.1:'+ $port +'/postgres')
 try{
  & node --test (Join-Path $repo 'local-server\tests\accounting-audit-sql-fixtures.integration.test.mjs')
  if($LASTEXITCODE -ne 0){throw 'NODE_POSTGRES_SQL_AUDIT_TEST_FAILED'}
 }finally{Remove-Item Env:TEST_DATABASE_URL -ErrorAction SilentlyContinue}
 Write-Output 'ALL_ISOLATED_POSTGRES_AUDIT_REGRESSIONS_PASSED'
} finally {
 if($started -and (Test-Path -LiteralPath (Join-Path $dir 'postmaster.pid'))){
  & $pgctl -D $dir -m immediate -w stop > (Join-Path $dir 'pg-stop.log') 2>&1
  if($LASTEXITCODE -ne 0){Write-Output 'WARNING_ISOLATED_PG_STOP_UNVERIFIED'}
 }
 if((Test-Path -LiteralPath $dir) -and ($dir -like '*lobnan-audit-FIXTURE-ONLY-*')){
  Remove-Item -LiteralPath $dir -Recurse -Force -ErrorAction SilentlyContinue
 }
}
