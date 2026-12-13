import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
 beginSyncTrafficMeasurement,stopSyncTrafficMeasurement,
 readSyncTrafficMeasurement,recordSyncTraffic,syncTrafficKind,
 isSyncTrafficMeasurementActive
} from '../src/sync-next/syncTrafficMeter';

test('inactive meter has zero overhead records and no persistence',()=>{
 stopSyncTrafficMeasurement();
 const before=readSyncTrafficMeasurement();
 recordSyncTraffic({path:'push?workspace=secret',status:200,
  uploadedJsonBytes:100,downloadedJsonBytes:200});
 assert.equal(readSyncTrafficMeasurement().totals.requests,before.totals.requests);
 assert.equal(isSyncTrafficMeasurementActive(),false);
});

test('explicit one-tab measurement counts reads, writes, failures and decoded JSON bytes only',()=>{
 beginSyncTrafficMeasurement(1_000);
 recordSyncTraffic({path:'head?workspace=private-workspace',status:200,
  uploadedJsonBytes:0,downloadedJsonBytes:80});
 recordSyncTraffic({path:'pull?workspace=private-workspace&after=1',status:200,
  uploadedJsonBytes:0,downloadedJsonBytes:240});
 recordSyncTraffic({path:'push?workspace=private-workspace',status:200,
  uploadedJsonBytes:150,downloadedJsonBytes:350});
 recordSyncTraffic({path:'push/chunks?workspace=private-workspace',
  status:413,uploadedJsonBytes:300,downloadedJsonBytes:0});
 recordSyncTraffic({path:'receipts/check?workspace=private-workspace',
  status:0,uploadedJsonBytes:42,downloadedJsonBytes:0});
 const result=readSyncTrafficMeasurement(31_000);
 assert.equal(result.active,true);
 assert.equal(result.elapsedMs,30_000);
 assert.deepEqual(result.totals,{
  requests:5,successes:3,errors:2,
  uploadedJsonBytes:492,downloadedJsonBytes:670
 });
 assert.equal(result.breakdown.head.requests,1);
 assert.equal(result.breakdown.pull.downloadedJsonBytes,240);
 assert.equal(result.breakdown.push.requests,2);
 assert.equal(result.breakdown.push.errors,1);
 assert.equal(result.breakdown.receiptCheck.errors,1);
 assert.equal(result.breakdown.bootstrap.requests,0);
 assert.doesNotMatch(JSON.stringify(result),/private-workspace/,
  'no workspace IDs, URLs, tokens, invoice content or customer data are kept');
 stopSyncTrafficMeasurement(32_000);
 assert.equal(readSyncTrafficMeasurement(120_000).elapsedMs,31_000);
 recordSyncTraffic({path:'push',status:200,uploadedJsonBytes:55,
  downloadedJsonBytes:55});
 assert.equal(readSyncTrafficMeasurement().totals.requests,5);
 beginSyncTrafficMeasurement(40_000);
 assert.equal(readSyncTrafficMeasurement(41_000).totals.requests,0,
  'restarting a measure never writes anything to an old sample');
 stopSyncTrafficMeasurement(41_000);
});

test('all sync routes group without storing URLs and invalid bytes are ignored',()=>{
 assert.equal(syncTrafficKind('bootstrap?workspace=secret'),'bootstrap');
 assert.equal(syncTrafficKind('records/resolve?workspace=secret'),'targetedRead');
 assert.equal(syncTrafficKind('invoices/record?workspace=secret'),'targetedRead');
 assert.equal(syncTrafficKind('receipts/amendment-context?workspace=secret'),'targetedRead');
 assert.equal(syncTrafficKind('pos/receipts/check?workspace=secret'),'receiptCheck');
 assert.equal(syncTrafficKind('auth/directory?workspace=secret'),'other');
 beginSyncTrafficMeasurement(1);
 recordSyncTraffic({path:'push',status:200,
  uploadedJsonBytes:-1,downloadedJsonBytes:20});
 recordSyncTraffic({path:'pull',status:200,
  uploadedJsonBytes:Infinity,downloadedJsonBytes:20});
 assert.equal(readSyncTrafficMeasurement().totals.requests,0);
 stopSyncTrafficMeasurement(2);
});

test('the meter only observes EXISTING HTTP traffic, never issues its own fetch or stores user data',()=>{
 const meter=readFileSync(new URL('../src/sync-next/syncTrafficMeter.ts',import.meta.url),'utf8');
 const transport=readFileSync(new URL('../src/sync-next/httpTransport.ts',import.meta.url),'utf8');
 assert.doesNotMatch(meter,/(?:\bfetch\s*\(|\blocalStorage\b|indexedDB|XMLHttpRequest|JSON\.stringify\(.*(?:voucher|invoice|customer))/);
 assert.match(transport,/isSyncTrafficMeasurementActive\(\)/);
 assert.match(transport,/recordSyncTraffic\(/);
 assert.match(transport,/await fetchWithSyncDeadline/);
 assert.match(transport,/await response\.json\(\)/);
});
