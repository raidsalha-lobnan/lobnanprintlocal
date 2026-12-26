import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {createDeferredCompatibilityMirror} from '../src/utils/deferredCompatibilityMirror';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {recordKey,type ServerEvent} from '../src/sync-next/types';
test('optional legacy mirror coalesces latest versions and yields between each slice',()=>{
 const callbacks=new Set<()=>void>(),results:string[]=[];
 const mirror=createDeferredCompatibilityMirror(run=>{callbacks.add(run);return()=>{callbacks.delete(run);}});
 const one=()=>{const fn=callbacks.values().next().value!;callbacks.delete(fn);fn();};
 mirror.set('invoice',()=>results.push('old'));
 mirror.set('journal',()=>results.push('journal'));
 mirror.set('invoice',()=>results.push('new'));
 assert.equal(results.length,0);
 assert.equal(callbacks.size,1);
 one();assert.deepEqual(results,['new']);
 assert.equal(callbacks.size,1);
 one();assert.deepEqual(results,['new','journal']);
 mirror.set('old-user',()=>results.push('must-not-run'));
 mirror.cancel();assert.equal(callbacks.size,0);
 mirror.set('return-to-committed',()=>results.push('stale'));
 mirror.delete('return-to-committed');assert.equal(callbacks.size,0);
});
test('eight ordered server events use one SQLite mirror, preserve pending command and ignore replayed version',async()=>{
 const g=globalThis as any,original=g.electronAPI,mirrors:string[][]=[];
 g.electronAPI={sqliteLocalStorage:true,readStores:async()=>({}),writeStores:async(_:string,stores:object)=>{mirrors.push(Object.keys(stores));return true;}};
 const db=new LocalSyncDb('batch-perf-'+crypto.randomUUID());
 const cursor=(sequence:number)=>({sequence,eventId:'event-'+sequence,seconds:sequence,nanoseconds:0});
 const event=(sequence:number,version:number):ServerEvent=>({commandId:'other-'+sequence,cursor:cursor(sequence),changes:[
  {entity:'invoices',id:'inv-remote',version,value:{id:'inv-remote',totalAmount:version}}
 ]});
 try{
  await db.initializeAuthoritativeSnapshot([],cursor(1));
  await db.enqueue([{entity:'inventory',id:'local-item',value:{id:'local-item',name:'pending'}}],'pending-local');
  mirrors.length=0;
  await db.applyEvents(Array.from({length:8},(_,i)=>event(i+2,i+2)));
  assert.equal(mirrors.length,1);
  assert.equal((await db.cursor())?.sequence,9);
  assert.equal((await db.pending())[0].id,'pending-local');
  assert.equal((await db.listVisibleByKeys([{entity:'invoices',id:'inv-remote'}]))[recordKey('invoices','inv-remote')]?.value?.totalAmount,9);
  await db.applyEvents([event(2,2),event(10,10)]);
  assert.equal((await db.cursor())?.sequence,10);
  assert.equal((await db.listVisible('invoices'))[0].value?.totalAmount,10);
  await assert.rejects(db.applyEvents(Array.from({length:9},(_,i)=>event(i+11,i+11))),/BATCH_TOO_LARGE/);
  assert.equal((await db.cursor())?.sequence,10);
 }finally{await db.close();g.electronAPI=original;}
});
