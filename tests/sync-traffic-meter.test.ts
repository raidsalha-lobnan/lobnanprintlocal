import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {LocalHttpSyncTransport} from '../src/sync-next/httpTransport';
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
  requests:5,readOnlyRequests:3,writeIntentRequests:2,unclassifiedRequests:0,
  successes:3,errors:2,
  uploadedJsonBytes:492,downloadedJsonBytes:670,
  reportedHttpBodyBytes:0,responsesWithHttpBodyLength:0,gzipResponses:0
 });
 assert.equal(result.breakdown.head.requests,1);
 assert.equal(result.breakdown.pull.downloadedJsonBytes,240);
 assert.equal(result.breakdown.push.requests,2);
 assert.equal(result.breakdown.push.writeIntentRequests,2);
 assert.equal(result.breakdown.pull.readOnlyRequests,1);
 assert.equal(result.totals.readOnlyRequests+result.totals.writeIntentRequests+
   result.totals.unclassifiedRequests,result.totals.requests);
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

test('real LocalHttpSyncTransport observes its EXISTING HEAD and PUSH requests only',async()=>{
 const prior=globalThis.fetch,paths:string[]=[];
 const headReply={sequence:7};
 const pushReply={commandId:'cmd-test',changes:[]};
 globalThis.fetch=(async(input,init)=>{
  const endpoint=new URL(String(input)).pathname;
  paths.push(endpoint);
  if(endpoint==='/api/v1/head')
   return new Response(JSON.stringify(headReply),{status:200,
    // Synthetic fetch response has already been decoded by the browser.
    headers:{'Content-Type':'application/json',
      'Content-Encoding':'gzip','Content-Length':'7'}});
  if(endpoint==='/api/v1/push'){
   assert.equal(init?.method,'POST');
   assert.equal(JSON.parse(String(init?.body)).id,'cmd-test');
   return new Response(JSON.stringify(pushReply),{status:200,
    headers:{'Content-Type':'application/json'}});
  }
  throw Error('unexpected extra network request: '+endpoint);
 }) as typeof fetch;
 try{
  beginSyncTrafficMeasurement(10_000);
  const remote=new LocalHttpSyncTransport('https://example.invalid',
   'test-token','lobnan_main');
  assert.equal(await remote.head(),7);
  const command={
   id:'cmd-test',workspaceId:'lobnan_main',createdAt:1,attempts:0,
   retryAt:0,status:'pending' as const,
   changes:[{entity:'settings' as const,id:'sample',expectedVersion:0,
     value:{id:'sample',measurement:'no personal data'}}]
  };
  assert.equal((await remote.push(command)).commandId,'cmd-test');
  const sample=readSyncTrafficMeasurement(11_000);
  assert.deepEqual(paths,['/api/v1/head','/api/v1/push']);
  assert.equal(sample.totals.requests,2);
  assert.equal(sample.totals.readOnlyRequests,1);
  assert.equal(sample.totals.writeIntentRequests,1);
  assert.equal(sample.totals.unclassifiedRequests,0);
  assert.equal(sample.breakdown.head.requests,1);
  assert.equal(sample.breakdown.push.requests,1);
  assert.equal(sample.totals.errors,0);
  assert.equal(sample.totals.uploadedJsonBytes,
   new TextEncoder().encode(JSON.stringify({id:command.id,workspaceId:command.workspaceId,changes:command.changes})).byteLength);
  assert.equal(sample.totals.downloadedJsonBytes,
   new TextEncoder().encode(JSON.stringify(headReply)).byteLength+
   new TextEncoder().encode(JSON.stringify(pushReply)).byteLength);
  assert.equal(sample.totals.responsesWithHttpBodyLength,1,
   'a missing Content-Length must remain unknown rather than invented');
  assert.equal(sample.totals.reportedHttpBodyBytes,7);
  assert.equal(sample.totals.gzipResponses,1);
  assert.equal(sample.breakdown.head.gzipResponses,1);
  assert.equal(sample.breakdown.push.reportedHttpBodyBytes,0);
 }finally{stopSyncTrafficMeasurement();globalThis.fetch=prior;}
});

test('meter never invents compressed HTTP body size when header is absent or invalid',()=>{
 beginSyncTrafficMeasurement(100);
 for(const report of [{reportedHttpBodyBytes:-1,gzipEncoded:true},
                      {reportedHttpBodyBytes:NaN,gzipEncoded:true},
                      {reportedHttpBodyBytes:Infinity,gzipEncoded:true},
                      {}]){
  recordSyncTraffic({path:'pull',status:200,uploadedJsonBytes:0,
    downloadedJsonBytes:200,...report});
 }
 const counts=readSyncTrafficMeasurement(200).totals;
 assert.equal(counts.requests,4);
 assert.equal(counts.downloadedJsonBytes,800);
 assert.equal(counts.reportedHttpBodyBytes,0);
 assert.equal(counts.responsesWithHttpBodyLength,0);
 assert.equal(counts.gzipResponses,0);
 stopSyncTrafficMeasurement(201);
});

test('meter never confuses unknown transport endpoints with confirmed PostgreSQL writes',()=>{
 beginSyncTrafficMeasurement(10);
 recordSyncTraffic({path:'auth/directory',status:200,
  uploadedJsonBytes:0,downloadedJsonBytes:12});
 recordSyncTraffic({path:'receipts/check',status:200,
  uploadedJsonBytes:20,downloadedJsonBytes:25});
 recordSyncTraffic({path:'push',status:409,
  uploadedJsonBytes:90,downloadedJsonBytes:30});
 const {totals}=readSyncTrafficMeasurement(100);
 assert.equal(totals.requests,3);
 assert.equal(totals.unclassifiedRequests,1);
 assert.equal(totals.readOnlyRequests,1);
 assert.equal(totals.writeIntentRequests,1);
 assert.equal(totals.errors,1);
 // An HTTP write attempt is not evidence of a successful SQL transaction.
 stopSyncTrafficMeasurement();
});
