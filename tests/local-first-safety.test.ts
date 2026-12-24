import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {SyncCoordinator} from '../src/sync-next/coordinator';
import {LocalHttpSyncTransport} from '../src/sync-next/httpTransport';
import {recordKey,VersionConflict,type SyncCommand} from '../src/sync-next/types';
import {localPosInvoiceForEditor,assertOpenedInvoice} from '../src/services/verifiedPosInvoiceEditBaseline';
import {invoiceEditSignature} from '../src/utils/invoiceEditSignature';
import {checkpointLocalHeld,readLocalHeldCache,confirmLocalHeld,removeLocalHeld,reconcileLocalHeld} from '../src/services/localHeldCache';

const cursor={sequence:1,eventId:'e1',seconds:1,nanoseconds:0};
const sale={entity:'invoices' as const,id:'sale',value:{id:'sale',invoiceNumber:'INV-1',notes:'original'}};
const item=(id:string)=>({entity:'inventory' as const,id,value:{id}});
const dbFor=(t:{after:(fn:()=>Promise<void>)=>void})=>{
 const db=new LocalSyncDb(crypto.randomUUID());
 t.after(()=>db.close());
 return db;
};
test('local revisions require unchanged baseline and a second edit cannot overwrite a pending or conflicting one',async t=>{
 const db=dbFor(t);
 await db.initializeAuthoritativeSnapshot([{...sale,version:1,key:recordKey('invoices','sale')}],cursor);
 const repo={getLocalDb:()=>db};
 const {invoice,version}=await localPosInvoiceForEditor(repo,'sale');
 const signature=invoiceEditSignature(invoice);
 assertOpenedInvoice(invoice,version,signature,version);
 assert.throws(()=>assertOpenedInvoice({...invoice,notes:'other'},version,signature,version),/CONCURRENT/);
 const edit={...sale,value:{...sale.value,notes:'proposal'}};
 await assert.rejects(db.enqueue([edit],'stale-edit',undefined,2),/CONCURRENT/);
 await db.enqueue([edit],'local-edit',undefined,version);
 await assert.rejects(db.enqueue([edit],'other-edit',undefined,version),/PENDING/);
 await assert.rejects(localPosInvoiceForEditor(repo,'sale'),/PENDING/);
 const sync=new SyncCoordinator(db,{watchLatest:()=>()=>{},pull:async()=>[],push:async()=>{
   throw new VersionConflict('invoices','sale',1,2);
 }} as any);
 try{
  await sync.start();await sync.waitUntilIdle();
  assert.equal((await db.pending())[0]?.status,'conflict');
  assert.equal((await db.confirmedInvoice('sale'))?.value?.notes,'original');
  assert.equal(await db.releasePendingRetryDelays(true),0);
 }finally{sync.stop();}
});
test('recovery releases only failed transports and never changes ownership, IDs or payloads',async t=>{
 const db=dbFor(t);
 const errors=['Failed to fetch','SESSION_LOGIN_REQUIRED','LOCAL_SYNC_HTTP_429','NETWORK','TIMEOUT'];
 for(const [i,error] of errors.entries()){
  const id='reconnect-'+i;
  await db.enqueue([item(id)],id);
  await db.markError(id,i===3?'rejected':i===4?'conflict':'pending',error,Date.now()+60000);
 }
 const before=await db.pending();
 assert.equal(await db.releasePendingRetryDelays(true),1);
 assert.deepEqual(await db.pending(),before.map((c,i)=>i===0?{...c,retryAt:0}:c));
});
test('response lost after commit retries the same command once and clears only its own receipt',async t=>{
 const db=dbFor(t);
 const id='stable-id';
 await db.enqueue([item('x')],id);
 await db.enqueue([item('x')],id);
 await assert.rejects(db.enqueue([item('y')],id),/mismatch/);
 assert(await db.hasQueuedCommand(id));
 const applied=new Set<string>(),sent:string[]=[];
 const sync=new SyncCoordinator(db,{watchLatest:()=>()=>{},pull:async()=>[],push:async(c:SyncCommand)=>{
  sent.push(c.id);
  if(!applied.has(c.id)){applied.add(c.id);throw new TypeError('Failed to fetch');}
  return {commandId:c.id,changes:c.changes.map(row=>({...row,version:1}))};
 }} as any);
 try{
  await sync.start();await sync.waitUntilIdle();
  assert(await db.hasQueuedCommand(id));
  await db.releasePendingRetryDelays(true);
  await sync.waitUntilIdle();
  assert.deepEqual(sent,[id,id]);
  assert.equal(applied.size,1);
  assert.equal(await db.hasQueuedCommand(id),false);
 }finally{sync.stop();}
});
test('a foreign receipt cannot acknowledge another queued record',async t=>{
 const db=dbFor(t);
 await db.enqueue([item('x')],'command-x');
 await db.enqueue([item('y')],'command-y');
 const sync=new SyncCoordinator(db,{watchLatest:()=>()=>{},pull:async()=>[],push:async()=>({commandId:'command-z',changes:[]})} as any);
 try{
  await sync.start();await sync.waitUntilIdle();
  assert.deepEqual((await db.pending()).map(c=>c.status),['rejected','rejected']);
 }finally{sync.stop();}
});
test('SQLite writes just the outbox on enqueue and repairs failed writes before success',async t=>{
 const g=globalThis as any,old=g.electronAPI;
 const mirrors:string[][]=[];
 let fail=false;
 g.electronAPI={sqliteLocalStorage:true,readStores:async()=>({}),writeStores:async(_:string,stores:object)=>{
   mirrors.push(Object.keys(stores).sort());return !fail;
 }};
 t.after(()=>{g.electronAPI=old;});
 const db=dbFor(t);
 await db.initializeAuthoritativeSnapshot([],cursor);
 await db.enqueue([item('a')],'command-a');
 assert.deepEqual(mirrors.at(-1),['outbox']);
 fail=true;
 await assert.rejects(db.enqueue([item('b')],'command-b'),/NOT_DURABLE/);
 fail=false;
 await db.enqueue([item('b')],'command-b');
 assert.deepEqual(mirrors.at(-1),['meta','outbox','receipts','records']);
 assert.equal((await db.pending()).length,2);
});
test('late held receipt cannot replace newer draft or resurrect removed hold',async()=>{
 const key='pos_held_private_cache_v1_'+crypto.randomUUID();
 const first={id:'hold',localOnly:true,note:'first'},second={...first,note:'second'};
 await checkpointLocalHeld(key,first);
 await checkpointLocalHeld(key,second);
 await confirmLocalHeld(key,first,{...first,localOnly:false});
 assert.deepEqual(await readLocalHeldCache(key),[second]);
 await removeLocalHeld(key,first.id);
 await confirmLocalHeld(key,second,{...second,localOnly:false});
 assert.deepEqual(await readLocalHeldCache(key),[]);
});
test('unchanged head after gateway outage wakes background sync without OS online event',async t=>{
 const remote=new LocalHttpSyncTransport('https://example.invalid','','test');
 const tasks:Array<()=>void>=[];
 t.mock.method(globalThis,'setTimeout',(f:()=>void)=>{tasks.push(f);return 1;});
 t.mock.method(globalThis,'clearTimeout',()=>{});
 let attempts=0,recoveries=0,changes=0;
 remote.head=async()=>{if(++attempts===2)throw Error('offline');return 7;};
 const stop=remote.watchLatest(()=>changes++,()=>{},()=>recoveries++);
 try{
  await Promise.resolve();
  for(let i=0;i<3;i++){tasks.shift()!();await Promise.resolve();}
  assert.equal(recoveries,1);
  assert.equal(changes,0);
 }finally{stop();}
});

for(const type of ['receipt','payment']){
 test(type+' stays unposted until a complete server response and rejects a concurrent duplicate',async t=>{
  const db=dbFor(t);
  const id='vch-test',commandId='receipt-post-test';
  const value={id,partyId:'customer',type,amount:10,date:'2026-12-24',treasuryAccountCode:'cash',
    voucherNumber:type==='receipt'?'AUTO-RECEIPT':'AUTO-PAYMENT'};
  const change={entity:'vouchers' as const,id,value};
  await db.enqueue([change],commandId,undefined,undefined,new Map([[recordKey('vouchers',id),null]]));
  await assert.rejects(db.enqueue([{...change,id:'second',value:{...value,id:'second'}}],'receipt-post-second'),/مطابق/);
  assert.deepEqual((await db.listVisibleGrouped(['vouchers'])).vouchers,[]);
  const receipt={commandId,changes:[
    {...change,version:1,value:{...value,voucherNumber:'official-1'}},
    {entity:'journalEntries',id:'je',version:1,value:{referenceId:id}},
    {entity:'treasuries',id:'t1',version:1,value:{accountCode:'cash'}},
    {entity:'parties',id:'customer',version:1,value:{id:'customer'}},
    ...['a1','a2'].map(id=>({entity:'accounts',id,version:1,value:{id}}))
  ]};
  const sync=new SyncCoordinator(db,{watchLatest:()=>()=>{},pull:async()=>[],push:async()=>receipt} as any);
  try{
   await sync.start();await sync.waitUntilIdle();
   assert.equal((await db.pending()).length,0);
   const grouped=await db.listVisibleGrouped(['vouchers','journalEntries','accounts']);
   assert.equal(grouped.vouchers[0].value?.voucherNumber,'official-1');
   assert.equal(grouped.journalEntries.length,1);
   assert.equal(grouped.accounts.length,2);
  }finally{sync.stop();}
 });
}
test('an incomplete settlement response is held for review rather than acknowledged',async t=>{
 const db=dbFor(t);
 const id='vch-incomplete',commandId='receipt-post-incomplete';
 const change={entity:'vouchers' as const,id,value:{id,type:'receipt',amount:5,date:'2026-12-24',voucherNumber:'AUTO-RECEIPT'}};
 await db.enqueue([change],commandId);
 const sync=new SyncCoordinator(db,{watchLatest:()=>()=>{},pull:async()=>[],push:async()=>({
  commandId,changes:[{...change,version:1,value:{...change.value,voucherNumber:'receipt-2'}}]
 })} as any);
 try{
  await sync.start();await sync.waitUntilIdle();
  assert.equal((await db.pending())[0].status,'rejected');
  assert.deepEqual((await db.listVisibleGrouped(['vouchers'])).vouchers,[]);
 }finally{sync.stop();}
});

import {patchVisibleRows} from '../src/sync-next/patchVisibleRows';
test('only changed rows are replaced and a repeated notification keeps the same list',()=>{
 const prev=[{id:'one',name:'أ'},{id:'two',name:'ب'},{id:'three',name:'ج'}];
 const patch=new Map<string,typeof prev[number]|null>([
  ['two',{id:'two',name:'تعديل'}],['three',null],['four',{id:'four',name:'إضافة'}]
 ]);
 const next=patchVisibleRows(prev,patch);
 assert.equal(prev[1].name,'ب');
 assert.deepEqual(next.map(r=>r.name),['أ','تعديل','إضافة']);
 assert.equal(next[0],prev[0]);
 assert.equal(patchVisibleRows(next,patch),next);
 assert.deepEqual(patchVisibleRows(prev,patch),next);
});
test('stale held list cannot revive a row removed in another tab',async()=>{
 const key='pos_mobile_held_private_cache_v1_'+crypto.randomUUID();
 const pending={id:'hold-2',localOnly:true};
 const snapshot=await checkpointLocalHeld(key,pending);
 await removeLocalHeld(key,pending.id);
 assert.deepEqual(await reconcileLocalHeld(key,[{...pending,localOnly:false}],snapshot),[]);
});
test('repeating a rejected command does not turn it into local success',async t=>{
 const db=dbFor(t);
 await db.enqueue([item('same')],'duplicate-1');
 await db.markError('duplicate-1','rejected','permission denied');
 await assert.rejects(db.enqueue([item('same')],'duplicate-1'),/REQUIRES_REVIEW/);
 assert.equal((await db.pending())[0]?.status,'rejected');
});
