/**
 * Explicit opt-in, per-tab meter for the EXISTING LocalHttpSyncTransport.
 * It never sends requests, stores payloads, writes local storage, logs names,
 * records URLs, modifies the sync queue or touches PostgreSQL. All counters
 * live in memory and reset when the tab is closed or another sample starts.
 *
 * UTF-8 bytes count the original JSON request and decoded JSON response;
 * actual carrier usage may differ due to compression, TLS and HTTP headers.
 */
export type SyncTrafficKind='head'|'pull'|'push'|'bootstrap'|
  'targetedRead'|'receiptCheck'|'other';
export interface SyncTrafficCount {
 requests:number;
 /** Existing HTTP transport requests by endpoint intent, not SQL query counts. */
 readOnlyRequests:number;
 writeIntentRequests:number;
 unclassifiedRequests:number;
 successes:number;
 errors:number;
 uploadedJsonBytes:number;
 downloadedJsonBytes:number;
 /** Only bytes explicitly reported by response Content-Length, not TLS or network overhead. */
 reportedHttpBodyBytes:number;
 responsesWithHttpBodyLength:number;
 gzipResponses:number;
}
export interface SyncTrafficSnapshot {
 active:boolean;
 startedAt:number|null;
 stoppedAt:number|null;
 elapsedMs:number;
 totals:SyncTrafficCount;
 breakdown:Record<SyncTrafficKind,SyncTrafficCount>;
}
const kinds:SyncTrafficKind[]=[
 'head','pull','push','bootstrap','targetedRead','receiptCheck','other'
];
const empty=():SyncTrafficCount=>({
 requests:0,readOnlyRequests:0,writeIntentRequests:0,unclassifiedRequests:0,
 successes:0,errors:0,uploadedJsonBytes:0,downloadedJsonBytes:0,
 reportedHttpBodyBytes:0,responsesWithHttpBodyLength:0,gzipResponses:0
});
const emptyBreakdown=():Record<SyncTrafficKind,SyncTrafficCount>=>
 Object.fromEntries(kinds.map(k=>[k,empty()])) as Record<SyncTrafficKind,SyncTrafficCount>;
let startedAt:number|null=null;
let stoppedAt:number|null=null;
let active=false;
let totals=empty();
let breakdown=emptyBreakdown();

export function beginSyncTrafficMeasurement(now=Date.now()):void{
 if(!Number.isFinite(now))throw Error('SYNC_TRAFFIC_INVALID_TIME');
 startedAt=now;stoppedAt=null;active=true;
 totals=empty();breakdown=emptyBreakdown();
}
export function stopSyncTrafficMeasurement(now=Date.now()):void{
 if(!active)return;
 if(!Number.isFinite(now))throw Error('SYNC_TRAFFIC_INVALID_TIME');
 active=false;stoppedAt=Math.max(startedAt??now,now);
}
export function isSyncTrafficMeasurementActive():boolean{return active;}
export function syncTrafficKind(path:string):SyncTrafficKind{
 // Never retain the path/query: only an allowlisted coarse route category.
 const endpoint=String(path||'').split('?')[0];
 if(endpoint==='head')return 'head';
 if(endpoint==='pull')return 'pull';
 if(endpoint==='push/chunks/v2/status')return 'targetedRead';
 if(endpoint==='push'||endpoint.startsWith('push/'))return 'push';
 if(endpoint==='bootstrap')return 'bootstrap';
 if(endpoint==='records/resolve'||endpoint==='invoices/record'||
    endpoint==='receipts/amendment-context')return 'targetedRead';
 if(endpoint==='receipts/check'||endpoint==='pos/receipts/check')
   return 'receiptCheck';
 return 'other';
}
export function recordSyncTraffic(input:{
 path:string;status:number;uploadedJsonBytes:number;downloadedJsonBytes:number;
 reportedHttpBodyBytes?:number;gzipEncoded?:boolean;
}):void{
 if(!active)return;
 const uploaded=input.uploadedJsonBytes,downloaded=input.downloadedJsonBytes;
 if(!Number.isSafeInteger(uploaded)||uploaded<0||
    !Number.isSafeInteger(downloaded)||downloaded<0)return;
 const kind=syncTrafficKind(input.path),item=breakdown[kind];
 for(const count of [totals,item]){
  count.requests++;
  if(kind==='push')count.writeIntentRequests++;
  else if(kind==='other')count.unclassifiedRequests++;
  else count.readOnlyRequests++;
  if(input.status>=200&&input.status<300)count.successes++;
  else count.errors++;
  count.uploadedJsonBytes+=uploaded;
  count.downloadedJsonBytes+=downloaded;
  const reported=input.reportedHttpBodyBytes;
  if(typeof reported==='number'&&Number.isSafeInteger(reported)&&reported>=0){
    count.reportedHttpBodyBytes+=reported;
    count.responsesWithHttpBodyLength++;
    if(input.gzipEncoded===true)count.gzipResponses++;
  }
 }
}
export function readSyncTrafficMeasurement(now=Date.now()):SyncTrafficSnapshot{
 const end=active?now:(stoppedAt??now);
 return {
  active,startedAt,stoppedAt,
  elapsedMs:startedAt===null?0:Math.max(0,end-startedAt),
  totals:{...totals},
  breakdown:Object.fromEntries(kinds.map(k=>[k,{...breakdown[k]}])) as
    Record<SyncTrafficKind,SyncTrafficCount>
 };
}
