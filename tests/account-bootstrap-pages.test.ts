import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {downloadVerifiedAccountSnapshot,bootstrapPages,type BootstrapEvidence,type AccountBootstrapReader} from '../src/sync-next/accountBootstrapPages';
import type {StoredRecord} from '../src/sync-next/types';
const scope='a'.repeat(64),cursor={sequence:51,seconds:0,nanoseconds:0,eventId:'51'};
const row=(id:string,version=1,payload=''):StoredRecord=>({key:'invoices\u001f'+id,entity:'invoices',id,version,value:{id,totalAmount:99,payload}});
const proof=(row:StoredRecord):BootstrapEvidence=>{
 const body=JSON.stringify({key:row.key,entity:row.entity,id:row.id,version:row.version,value:row.value});
 return {entity:row.entity,id:row.id,version:row.version,bytes:Buffer.byteLength(body),digest:createHash('sha256').update(body).digest('hex')};
};
test('database larger than the native 48MiB response limit downloads in bounded pages and is accepted only in full',{timeout:20000},async()=>{
 const payload='x'.repeat(720*1024);
 const rows=Array.from({length:75},(_,i)=>row('big-'+i,1,payload));
 const records=rows.map(proof);
 assert.ok(records.reduce((n,r)=>n+r.bytes,0)>48*1024*1024);
 const byId=new Map(rows.map(r=>[r.id,r]));
 let active=0,maxActive=0,pages=0,last=0;
 const result=await downloadVerifiedAccountSnapshot({
  manifest:async()=>({scope,cursor,records}),
  page:async(s,keys)=>{
   assert.equal(s,scope);assert.ok(keys.length<=128);
   assert.ok(keys.reduce((n,r)=>n+r.bytes+1,0)<=1024*1024);
   active++;maxActive=Math.max(maxActive,active);pages++;
   await new Promise(r=>setTimeout(r,1));active--;
   return {scope,records:keys.map(k=>byId.get(k.id)!)};
  },
  scope:async()=>({scope})
 },p=>{assert.ok(p.received>=last);last=p.received;assert.equal(p.total,rows.length)});
 assert.equal(last,rows.length);assert.ok(pages>1);assert.ok(maxActive<=3);
 assert.deepEqual(result,{records:rows,cursor});
});
test('mid-download edit retries with a new cursor and reuses only unchanged verified evidence',async()=>{
 const rows=Array.from({length:260},(_,i)=>row('r'+i));
 const changed=[...rows];changed[140]=row('r140',2);
 let attempt=0;const counts=new Map<string,number>();
 const result=await downloadVerifiedAccountSnapshot({
  manifest:async()=>{attempt++;return {scope,cursor:{...cursor,sequence:50+attempt},records:(attempt===1?rows:changed).map(proof)};},
  page:async(s,keys)=>{
   for(const k of keys)counts.set(k.id,(counts.get(k.id)||0)+1);
   if(attempt===1&&keys.some(k=>k.id==='r140'))throw Error('ACCOUNT_BOOTSTRAP_SNAPSHOT_CHANGED: 409');
   return {scope:s,records:keys.map(k=>changed.find(r=>r.id===k.id)!)};
  },scope:async()=>({scope})
 });
 assert.equal(attempt,2);assert.equal(result.cursor.sequence,52);
 assert.equal(result.records[140].version,2);assert.equal(counts.get('r0'),1);
 assert.equal(counts.get('r140'),2);
});
test('scope changes, corrupted records and incomplete pages fail closed before a snapshot is returned',async()=>{
 const rows=[row('one'),row('two')];
 const reader:AccountBootstrapReader={manifest:async()=>({scope,cursor,records:rows.map(proof)}),page:async()=>({scope,records:rows}),scope:async()=>({scope})};
 await assert.rejects(downloadVerifiedAccountSnapshot({...reader,scope:async()=>({scope:'b'.repeat(64)})}),/ACCOUNT_BOOTSTRAP_SCOPE_CHANGED/);
 await assert.rejects(downloadVerifiedAccountSnapshot({...reader,page:async()=>({scope,records:[rows[0]]})}),/ACCOUNT_BOOTSTRAP_INVALID_PAGE/);
 await assert.rejects(downloadVerifiedAccountSnapshot({...reader,page:async()=>({scope,records:[rows[0],row('two',1,'different')]})}),/ACCOUNT_BOOTSTRAP_INVALID_PAGE/);
 assert.equal(bootstrapPages(Array.from({length:257},(_,i)=>proof(row('r'+i)))).length,3);
});
test('temporary failed page retries without an additional manifest or discarded verified record',async()=>{
 let manifestCalls=0,pageCalls=0;
 const rows=[row('first')];
 const result=await downloadVerifiedAccountSnapshot({
  manifest:async()=>{manifestCalls++;return {scope,cursor,records:rows.map(proof)}},
  page:async()=>{if(++pageCalls===1)throw Error('LOCAL_SYNC_HTTP_TIMEOUT');return {scope,records:rows}},
  scope:async()=>({scope})
 });
 assert.equal(manifestCalls,1);assert.equal(pageCalls,2);assert.deepEqual(result.records,rows);
});
