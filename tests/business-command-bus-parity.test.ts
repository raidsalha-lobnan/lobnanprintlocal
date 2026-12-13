import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {UnifiedRepository} from '../src/sync-next/repository';
import {SyncCoordinator} from '../src/sync-next/coordinator';
import {BusinessCommandBus} from '../src/business/businessCommandBus';
import type {SyncCommand,CommitReceipt} from '../src/sync-next/types';

type TransportCounts={
  pushes:number; pulls:number; uploadBytes:number; payload:unknown[];
};

async function runScenario(path:'legacy'|'central'){
  const workspace='safe-parity-'+crypto.randomUUID();
  const local=new LocalSyncDb(workspace,'safe-parity-test');
  const counts:TransportCounts={pushes:0,pulls:0,uploadBytes:0,payload:[]};
  const transport={
    push:async(cmd:SyncCommand):Promise<CommitReceipt>=>{
      counts.pushes++;
      counts.uploadBytes+=new TextEncoder().encode(JSON.stringify(cmd)).byteLength;
      counts.payload.push(cmd.changes.map(({entity,id,value,expectedVersion})=>
        ({entity,id,value,expectedVersion})));
      return {commandId:cmd.id,changes:cmd.changes.map(c=>({
        entity:c.entity,id:c.id,value:c.value,version:1
      }))};
    },
    pull:async()=>{counts.pulls++;return [];},
    watchLatest:()=>()=>{}
  };
  const coordinator=new SyncCoordinator(local,transport as any,workspace);
  const repository=new UnifiedRepository(local,coordinator);
  try{
    const value={id:'sheet-123',name:'Draft A',notes:'saved offline'};
    let localCommandId='';
    if(path==='legacy'){
      localCommandId=await repository.put('dailyEntrySheets','sheet-123',value);
    }else{
      const bus=new BusinessCommandBus(repository,()=>false);
      const receipt=await bus.execute({
        type:'record.save',entity:'dailyEntrySheets',id:'sheet-123',value
      });
      assert.equal(receipt.state,'saved-locally');
      localCommandId=receipt.localCommandId;
    }
    // Both paths only write IndexedDB before the coordinator starts.
    assert.equal(counts.pushes,0);
    assert.equal(counts.pulls,0);
    assert.deepEqual((await local.pending()).map(c=>c.id),[localCommandId]);
    await coordinator.start();
    await coordinator.waitUntilIdle();
    assert.deepEqual(await local.pending(),[],
      'server-approved command should leave outbox only after matching ACK');
    const visible=await local.listVisible('dailyEntrySheets');
    assert.deepEqual(visible.map(v=>v.value),[value]);
    return counts;
  }finally{
    coordinator.stop();
    await local.close();
  }
}

test('central command bus and legacy repository route have identical server push/pull counts and wire-size',async()=>{
  // Same number of record changes, same workspace ID length, same UUID length.
  // No double write, no new transport, no additional bootstrap.
  const baseline=await runScenario('legacy');
  const central=await runScenario('central');
  assert.equal(baseline.pushes,1);
  assert.equal(central.pushes,baseline.pushes);
  assert.equal(central.pulls,baseline.pulls);
  assert.equal(central.uploadBytes,baseline.uploadBytes);
  assert.deepEqual(central.payload,baseline.payload);
});

test('field patch uses a single keyed local read, never a whole entity scan',async()=>{
  const calls:string[]=[];
  const fakeRepository={
    getVisibleByIds:async(keys:{entity:string;id:string}[])=>{
      calls.push('read-key:'+keys.length);
      return {'dailyEntrySheets\u001fsheet-1':{
        id:'sheet-1',version:1,pending:true,
        value:{id:'sheet-1',name:'retained',notes:'original'}
      }};
    },
    put:async(_entity:string,_id:string,value:unknown)=>{
      calls.push('write:'+JSON.stringify(value));
      return 'local-command-123';
    },
    tombstone:async()=>{throw Error('NOT_CALLED')}
  };
  const bus=new BusinessCommandBus(fakeRepository as any,()=>false);
  const saved=await bus.execute({
    type:'record.save',entity:'dailyEntrySheets',id:'sheet-1',
    value:{notes:'updated'},merge:true
  });
  assert.equal(saved.localCommandId,'local-command-123');
  assert.deepEqual(calls,[
    'read-key:1',
    'write:'+JSON.stringify({id:'sheet-1',name:'retained',notes:'updated'})
  ]);
});
