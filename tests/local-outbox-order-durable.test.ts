import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {UnifiedRepository} from '../src/sync-next/repository';
import {BusinessCommandBus} from '../src/business/businessCommandBus';
import type {SyncCoordinator} from '../src/sync-next/coordinator';

test('two locally durable writes in the SAME millisecond retain exact acceptance order',async()=>{
 const savedNow=Date.now;
 const fixed=savedNow();
 Date.now=()=>fixed;
 const workspace='outbox-order-'+crypto.randomUUID();
 const namespace='outbox-order-'+crypto.randomUUID();
 const db=new LocalSyncDb(workspace,namespace);
 const repository=new UnifiedRepository(db,{requestSync:()=>{}} as unknown as SyncCoordinator);
 const bus=new BusinessCommandBus(repository,()=>false);
 try{
   const first=await bus.execute({type:'record.save',entity:'dailyEntrySheets',
     id:'same-sheet',value:{name:'first',notes:'must survive',count:1}});
   const second=await bus.execute({type:'record.save',entity:'dailyEntrySheets',
     id:'same-sheet',value:{count:2},merge:true});
   assert.notEqual(first.localCommandId,second.localCommandId);
   const pending=await db.pending();
   assert.equal(pending.length,2);
   assert.ok(pending[1].createdAt>pending[0].createdAt,
     'timestamp tie could reverse acknowledged operation order by random IDs');
   assert.equal(pending[0].changes[0].value?.count,1);
   assert.deepEqual(pending[1].changes[0].value,{
     id:'same-sheet',name:'first',notes:'must survive',count:2
   });
   const key=await repository.getVisibleByIds([{entity:'dailyEntrySheets',id:'same-sheet'}]);
   assert.equal(key['dailyEntrySheets\u001fsame-sheet']?.value?.count,2);
   await db.close();
   const reopened=new LocalSyncDb(workspace,namespace);
   try{
     const after=await reopened.pending();
     assert.equal(after.length,2);
     assert.deepEqual(after.map(x=>x.id),[first.localCommandId,second.localCommandId]);
   }finally{await reopened.close();}
 }finally{
   Date.now=savedNow;
   await db.close().catch(()=>{});
 }
});

test('manual outbox chronology does not modify the real wall clock or existing stored command payload',async()=>{
 const db=new LocalSyncDb('outbox-chronology-'+crypto.randomUUID(),'chronology-'+crypto.randomUUID());
 try{
   const one=await db.enqueue([{entity:'dailyEntrySheets',id:'one',value:{id:'one',x:1}}]);
   const two=await db.enqueue([{entity:'dailyEntrySheets',id:'two',value:{id:'two',x:2}}]);
   const queued=await db.pending();
   assert.deepEqual(queued.map(x=>x.id),[one.id,two.id]);
   assert.ok(queued[1].createdAt>queued[0].createdAt);
   assert.equal(queued[0].changes[0].value?.x,1);
   assert.equal(queued[1].changes[0].value?.x,2);
 }finally{await db.close();}
});
