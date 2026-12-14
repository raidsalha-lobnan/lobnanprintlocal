import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {SyncCoordinator} from '../src/sync-next/coordinator';
import {recordKey,type StoredRecord,type SyncCommand} from '../src/sync-next/types';

const cursor={seconds:0,nanoseconds:0,eventId:'conflict-fixture',sequence:1};
const entity='dailyEntrySheets' as const;
const id='sheet-321';
const key=recordKey(entity,id);
const original:StoredRecord={key,entity,id,version:1,value:{id,notes:'original'}};
const updated:StoredRecord={key,entity,id,version:2,value:{id,notes:'other device'}};
async function seed(){
  const local=new LocalSyncDb('scoped-conflicts-'+crypto.randomUUID(),'scoped-conflicts');
  await local.initializeAuthoritativeSnapshot([original],cursor);
  const command=await local.enqueue([{entity,id,value:{id,notes:'our change'}}],
    'conflict-'+crypto.randomUUID());
  await local.markError(command.id,'rejected','UNPROVEN_FINANCIAL_OR_PERMISSION_CONFLICT');
  return {local,command};
}
const startForReadOnlyReview=(coordinator:SyncCoordinator)=>{
  // Reconciliation is invoked without spinning up network polling or timers.
  (coordinator as any).started=true;
};

test('one rejected known record triggers one exact-ID query, not a workspace bootstrap',async()=>{
  const {local,command}=await seed();
  const calls={scoped:0,bootstrap:0};
  const remote={
    fetchRecordsById:async(keys:any[])=>{
      calls.scoped++;
      assert.deepEqual(keys,[{entity,id,version:1}]);
      return [updated];
    },
    fetchAuthoritativeBootstrap:async()=>{
      calls.bootstrap++;throw Error('UNEXPECTED_WHOLE_DATABASE_DOWNLOAD');
    }
  };
  const coordinator=new SyncCoordinator(local,remote as any,'workspace');
  try{
    startForReadOnlyReview(coordinator);
    await (coordinator as any).reconcileConflicts();
    assert.equal(calls.scoped,1);
    assert.equal(calls.bootstrap,0);
    const remaining=await local.pending();
    assert.deepEqual(remaining.map(c=>c.id),[command.id]);
    assert.equal(remaining[0].status,'rejected','an unrelated server edit is NOT an approval');
  }finally{coordinator.stop();await local.close();}
});

test('missing/tombstoned/inaccessible IDs cannot be treated as evidence that a rejected command is safe',async()=>{
  const {local,command}=await seed();
  let requests=0,full=0;
  const remote={
    fetchRecordsById:async()=>{requests++;return [];},
    fetchAuthoritativeBootstrap:async()=>{
      full++;throw Error('UNEXPECTED_FULL_BOOTSTRAP');
    }
  };
  const coordinator=new SyncCoordinator(local,remote as any,'workspace');
  try{
    startForReadOnlyReview(coordinator);
    await (coordinator as any).reconcileConflicts();
    await (coordinator as any).reconcileConflicts();
    assert.equal(requests,1,'identical unresolved state must not poll repeatedly');
    assert.equal(full,0);
    const remaining=await local.pending();
    assert.equal(remaining.length,1);
    assert.equal(remaining[0].id,command.id);
    assert.equal(remaining[0].status,'rejected');
  }finally{coordinator.stop();await local.close();}
});

test('more than 80 unresolved IDs retain one historical bootstrap, never 81 POSTs',async()=>{
  const commands:SyncCommand[]=Array.from({length:81},(_,i)=>({
    id:'unresolved-'+i,workspaceId:'workspace',createdAt:i,
    retryAt:0,attempts:1,status:'rejected',error:'VERSION_CONFLICT',
    changes:[{entity,id:'sheet-'+i,expectedVersion:1,value:{id:'sheet-'+i}}]
  }));
  let scoped=0,bootstrap=0;
  const remote={
    fetchRecordsById:async()=>{scoped++;throw Error('UNEXPECTED_SCOPED_REQUEST')},
    fetchAuthoritativeBootstrap:async()=>{
      bootstrap++;return {records:[],cursor};
    }
  };
  const local={
    pending:async()=>commands,
    recordVerifiedRejectedBulkBystanders:async()=>0
  };
  const coordinator=new SyncCoordinator(local as any,remote as any,'workspace');
  try{
    // No sync is started: the evidence read happens, but no mock outbox write.
    await (coordinator as any).reconcileConflicts();
    assert.equal(scoped,0);
    assert.equal(bootstrap,1);
  }finally{coordinator.stop();}
});

test('older gateway missing scoped API falls back once and remembers capability failure',async()=>{
  const {local,command}=await seed();
  let scoped=0,bootstrap=0;
  const remote={
    fetchRecordsById:async()=>{scoped++;throw Error('LOCAL_SYNC_HTTP_404')},
    fetchAuthoritativeBootstrap:async()=>{
      bootstrap++;return {records:[updated],cursor};
    }
  };
  const coordinator=new SyncCoordinator(local,remote as any,'workspace');
  try{
    startForReadOnlyReview(coordinator);
    await (coordinator as any).reconcileConflicts();
    assert.equal(scoped,1);
    assert.equal(bootstrap,1);
    assert.deepEqual((await local.pending()).map(c=>c.id),[command.id]);
    (coordinator as any).forceConflictReview=true;
    await (coordinator as any).reconcileConflicts();
    assert.equal(scoped,1,'unsupported endpoint is never retried');
    assert.equal(bootstrap,2,'historical fallback remains authoritative');
  }finally{coordinator.stop();await local.close();}
});
