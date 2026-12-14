import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import 'fake-indexeddb/auto';
import {BusinessCommandBus} from '../src/business/businessCommandBus';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {UnifiedRepository} from '../src/sync-next/repository';
import type {SyncCoordinator} from '../src/sync-next/coordinator';

const read=(path:string)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('a business command is durable offline and survives reopening with the SAME outbox ID',async()=>{
  const workspace='bus-'+crypto.randomUUID();
  const namespace='bus-durable-'+crypto.randomUUID();
  const local=new LocalSyncDb(workspace,namespace);
  let syncRequests=0;
  const repo=new UnifiedRepository(local,{
    requestSync:()=>{syncRequests++;}
  } as unknown as SyncCoordinator);
  const bus=new BusinessCommandBus(repo,()=>false);
  let commandId='';
  try{
    const saved=await bus.execute({type:'record.save',entity:'dailyEntrySheets',
      id:'sheet-1',value:{name:'Offline entry',owner:'user-a'}});
    assert.equal(saved.state,'saved-locally');
    assert.ok(saved.localCommandId);
    commandId=saved.localCommandId;
    assert.equal(syncRequests,1,'same coordinator is notified once');
    const pending=await local.pending();
    assert.deepEqual(pending.map(x=>x.id),[commandId]);
    assert.equal(pending[0].changes[0].entity,'dailyEntrySheets');
    assert.equal(pending[0].changes[0].value?.id,'sheet-1');
    assert.equal(pending[0].status,'pending','not a server ACK');
  }finally{
    await local.close();
  }
  const reopened=new LocalSyncDb(workspace,namespace);
  try{
    const recovered=await reopened.pending();
    assert.equal(recovered.length,1);
    assert.equal(recovered[0].id,commandId);
    assert.equal(recovered[0].status,'pending');
  }finally{
    await reopened.close();
  }
});

test('field merge is based on the local pending projection and does not overwrite unrelated fields',async()=>{
  const local=new LocalSyncDb('bus-merge-'+crypto.randomUUID(),'bus-merge');
  const repo=new UnifiedRepository(local,{requestSync:()=>{}} as unknown as SyncCoordinator);
  const bus=new BusinessCommandBus(repo,()=>false);
  try{
    await bus.execute({type:'record.save',entity:'dailyEntrySheets',
      id:'sheet-1',value:{name:'base',notes:'retain',count:1}});
    const saved=await bus.execute({type:'record.save',entity:'dailyEntrySheets',
      id:'sheet-1',value:{count:2},merge:true});
    assert.equal(saved.state,'saved-locally');
    const pending=await local.pending();
    assert.equal(pending.length,2);
    // The second durable operation must include the prior local draft even
    // though the pre-existing IndexedDB listVisible projection currently
    // displays only the first unconfirmed version of the same record.
    assert.deepEqual(pending[1].changes[0].value,{
      id:'sheet-1',name:'base',notes:'retain',count:2
    });
    assert.equal(pending[1].changes[0].expectedVersion,1);
  }finally{
    await local.close();
  }
});

test('central policy rejects unsafe routes and never queues a financial deletion',async()=>{
  const local=new LocalSyncDb('bus-guards-'+crypto.randomUUID(),'bus-guards');
  const repo=new UnifiedRepository(local,{requestSync:()=>{}} as unknown as SyncCoordinator);
  const bus=new BusinessCommandBus(repo,()=>true);
  try{
    await assert.rejects(()=>bus.execute({type:'record.save',entity:'cheques',
      id:'cheque-1',value:{id:'cheque-1'}}),/CHEQUE_SNAPSHOTS_ARE_SERVER_OWNED/);
    await assert.rejects(()=>bus.execute({type:'record.save',entity:'roles',
      id:'role-1',value:{id:'role-1'}}),/USER_AND_ROLE_MANAGEMENT_REQUIRES_SERVER_ADMIN_API/);
    await assert.rejects(()=>bus.execute({type:'record.delete',entity:'invoices',
      id:'invoice-1'}),/Financial records require reversal, not deletion/);
    await assert.rejects(()=>bus.execute({type:'record.save',entity:'inventory',
      id:'bad\\/id',value:{id:'bad/id'}}),/BUSINESS_COMMAND_INVALID_RECORD_ID/);
    assert.equal((await local.pending()).length,0);
  }finally{
    await local.close();
  }
});

test('the command bus is created once in the composition root and used by the legacy writer',()=>{
  const runtime=read('src/data/dataRuntime.ts');
  const boot=read('src/sync-next/boot.ts');
  assert.match(runtime,/const commandBus=new BusinessCommandBus\(repository,secureLoginEnabled\)/);
  assert.match(boot,/createCanonicalDataRuntime\(workspaceId\)/);
  assert.match(boot,/await commandBus\.execute\(/);
  assert.doesNotMatch(boot,/await repository\.put\(entity as EntityName,id/);
  assert.doesNotMatch(boot,/await repository\.tombstone\(entity as EntityName,id/);
  assert.match(boot,/return \{repository,commandBus,operations,coordinator,local,remote,stop/);
  assert.equal((boot.match(/await remote\.fetchAuthoritativeBootstrap\(\)/g)||[]).length,1,
    'existing bootstrap must not download the full database on every startup');
});

test('two concurrent central field merges cannot silently overwrite each other offline',async()=>{
  const local=new LocalSyncDb('bus-cas-'+crypto.randomUUID(),'bus-cas');
  let syncRequests=0;
  const repo=new UnifiedRepository(local,{
    requestSync:()=>{syncRequests++;}
  } as unknown as SyncCoordinator);
  let reads=0;
  let release!:()=>void;
  const bothRead=new Promise<void>(resolve=>{release=resolve;});
  const synchronizedRepo={
    getVisibleByIds:async(keys:Parameters<UnifiedRepository['getVisibleByIds']>[0])=>{
      const result=await repo.getVisibleByIds(keys);
      if(++reads===2)release();
      await bothRead;
      return result;
    },
    put:repo.put.bind(repo),
    tombstone:repo.tombstone.bind(repo)
  };
  const bus=new BusinessCommandBus(synchronizedRepo,()=>false);
  try{
    const outcomes=await Promise.allSettled([
      bus.execute({type:'record.save',entity:'dailyEntrySheets',
        id:'same-sheet',value:{notes:'first'},merge:true}),
      bus.execute({type:'record.save',entity:'dailyEntrySheets',
        id:'same-sheet',value:{notes:'second'},merge:true})
    ]);
    assert.equal(reads,2);
    assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);
    assert.equal(outcomes.filter(x=>x.status==='rejected').length,1);
    const failure=outcomes.find(x=>x.status==='rejected');
    assert.match(String(failure?.status==='rejected'?failure.reason:''),/CONCURRENT_MODIFICATION_REOPEN/);
    const queue=await local.pending();
    assert.equal(queue.length,1,'only one immutable command can enter the outbox');
    assert.equal(queue[0].changes[0].expectedVersion,0);
    assert.equal(syncRequests,1,'no duplicate sync notification or HTTP request');
  }finally{await local.close();}
});
