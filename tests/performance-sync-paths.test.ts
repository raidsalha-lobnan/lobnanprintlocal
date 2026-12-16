import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {SyncCoordinator,type SyncTransport} from '../src/sync-next/coordinator';

test('idle sync uses one pull; a durable batch still pulls before and after one push',async()=>{
 const workspace='idle-check-'+crypto.randomUUID();
 const db=new LocalSyncDb(workspace);
 const calls:string[]=[];
 const remote:SyncTransport={
   watchLatest(){return ()=>{};},
   async fetchAuthoritativeBootstrap(){throw Error('unexpected full download');},
   async pull(){calls.push('pull');return [];},
   async push(cmd){
     calls.push('push');
     return {commandId:cmd.id,changes:cmd.changes.map(c=>({...c,version:c.expectedVersion+1}))};
   }
 };
 const coordinator=new SyncCoordinator(db,remote,workspace);
 try{
   await coordinator.start();
   await coordinator.waitUntilIdle();
   calls.length=0;
   await coordinator.syncNow();
   assert.deepEqual(calls,['pull']);
   const changes=Array.from({length:32},(_,i)=>({entity:'parties' as const,id:'customer-'+i,value:{id:'customer-'+i,name:'name '+i}}));
   calls.length=0;
   const original=await db.enqueue(changes,'command-batch-01');
   const duplicate=await db.enqueue(changes,'command-batch-01');
   assert.equal(duplicate.id,original.id);
   assert.equal(await db.hasQueuedCommands(),true);
   await coordinator.syncNow();
   assert.deepEqual(calls,['pull','push','pull']);
   assert.equal(await db.hasQueuedCommands(),false);
   assert.equal((await db.listVisible('parties')).length,32);
   const next=await db.enqueue(changes.map(c=>({...c,value:{...c.value,name:'next'}})),'command-batch-02');
   assert.ok(next.changes.every(c=>c.expectedVersion===1));
   assert.equal(next.baseRecords?.[31]?.value?.name,'name 31');
 }finally{coordinator.stop();await db.close();}
});
