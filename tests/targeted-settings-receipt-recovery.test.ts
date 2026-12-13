import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {SyncCoordinator} from '../src/sync-next/coordinator';
import {fingerprintSyncCommand} from '../src/sync-next/settingsPatch';
import {recordKey,type SyncCommand,type StoredRecord,type CommitReceipt} from '../src/sync-next/types';

const initial={id:'global',companyName:'Before',baseCurrencyCode:'ILS'};
const current={...initial,companyName:'After'};
const cursor={seconds:0,nanoseconds:0,eventId:'settings-start',sequence:1};

async function seed(){
  const local=new LocalSyncDb('scoped-settings-'+crypto.randomUUID(),'scoped-settings');
  await local.initializeAuthoritativeSnapshot([{
    key:recordKey('settings','global'),entity:'settings',id:'global',
    version:1,value:initial
  }],cursor);
  const command=await local.enqueue([{
    entity:'settings',id:'global',
    value:{id:'global',_settingsPatchV1:true,
      changes:{companyName:'After'},before:{companyName:'known-test-hash'}}
  }],'scoped-settings-'+crypto.randomUUID());
  return {local,command};
}

function verified(command:SyncCommand){
  return [{id:command.id,changes:[{entity:'settings' as const,id:'global',version:2}]}];
}
const settingsRow:StoredRecord={
  key:recordKey('settings','global'),entity:'settings',id:'global',
  version:2,value:current
};

test('verified settings receipt fetches only the versioned settings ID, not all invoices',async()=>{
  const {local,command}=await seed();
  const calls:{resolve:number;bootstrap:number;proof:number;keys:unknown[]}={
    resolve:0,bootstrap:0,proof:0,keys:[]
  };
  const transport={
    checkSettingsReceipts:async(proofs:Array<{id:string;fingerprint:string}>)=>{
      calls.proof++;
      assert.deepEqual(proofs,[{id:command.id,
        fingerprint:await fingerprintSyncCommand(command)}]);
      return verified(command);
    },
    fetchRecordsById:async(keys:unknown[])=>{
      calls.resolve++; calls.keys=keys;
      return [settingsRow];
    },
    fetchAuthoritativeBootstrap:async()=>{
      calls.bootstrap++;
      throw Error('UNEXPECTED_FULL_WORKSPACE_DOWNLOAD');
    },
    push:async():Promise<CommitReceipt>=>{throw Error('UNEXPECTED_FINANCIAL_PUSH')},
    pull:async()=>[],watchLatest:()=>()=>{}
  };
  const coordinator=new SyncCoordinator(local,transport as any,'workspace');
  try{
    await (coordinator as any).confirmCommittedSettingsReceipts();
    assert.equal(calls.proof,1);
    assert.equal(calls.resolve,1);
    assert.equal(calls.bootstrap,0);
    assert.deepEqual(calls.keys,[{entity:'settings',id:'global',version:2}]);
    assert.equal((await local.pending()).length,0,'matching receipt+server row clears the local command');
    const visible=await local.listVisibleByKeys([{entity:'settings',id:'global'}]);
    assert.equal(visible[recordKey('settings','global')]?.value?.companyName,'After');
    assert.equal(visible[recordKey('settings','global')]?.version,2);
  }finally{coordinator.stop();await local.close();}
});

test('stale, missing or unauthorized scoped settings record leaves immutable outbox intact',async()=>{
  for(const mode of ['missing','older','transport-error'] as const){
    const {local,command}=await seed();
    const transport={
      checkSettingsReceipts:async()=>verified(command),
      fetchRecordsById:async()=>{
        if(mode==='transport-error')throw Error('NETWORK_TIMEOUT');
        return mode==='missing'?[]:[{...settingsRow,version:1,value:initial}];
      },
      fetchAuthoritativeBootstrap:async()=>{throw Error('FULL_BOOTSTRAP_UNEXPECTED')},
      push:async()=>{throw Error('PUSH_UNEXPECTED')},
      pull:async()=>[],watchLatest:()=>()=>{}
    };
    const coordinator=new SyncCoordinator(local,transport as any,'workspace');
    try{
      await (coordinator as any).confirmCommittedSettingsReceipts();
      const queue=await local.pending();
      assert.deepEqual(queue.map(c=>c.id),[command.id],mode+' must preserve same command ID');
      assert.equal(queue[0].status,'pending');
      const visible=await local.listVisibleByKeys([{entity:'settings',id:'global'}]);
      assert.equal(visible[recordKey('settings','global')]?.version,1);
    }finally{coordinator.stop();await local.close();}
  }
});

test('older transports retain existing one-bootstrap receipt recovery behavior',async()=>{
  const {local,command}=await seed();
  let bootstraps=0;
  const transport={
    checkSettingsReceipts:async()=>verified(command),
    fetchAuthoritativeBootstrap:async()=>{
      bootstraps++;
      return {records:[settingsRow,
        {key:recordKey('invoices','unrelated'),entity:'invoices',
          id:'unrelated',version:1,value:{id:'unrelated'}}],
        cursor
      };
    },
    push:async()=>{throw Error('UNEXPECTED_PUSH')},
    pull:async()=>[],watchLatest:()=>()=>{}
  };
  const coordinator=new SyncCoordinator(local,transport as any,'workspace');
  try{
    await (coordinator as any).confirmCommittedSettingsReceipts();
    assert.equal(bootstraps,1);
    assert.equal((await local.pending()).length,0);
    const visible=await local.listVisibleByKeys([
      {entity:'settings',id:'global'},
      {entity:'invoices',id:'unrelated'}
    ]);
    assert.equal(visible[recordKey('settings','global')]?.value?.companyName,'After');
    assert.equal(visible[recordKey('invoices','unrelated')],null,
      'settings recovery never injects unrelated invoices');
  }finally{coordinator.stop();await local.close();}
});
