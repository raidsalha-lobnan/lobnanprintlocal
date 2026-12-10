import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {SyncCoordinator,type SyncTransport} from '../src/sync-next/coordinator';
import type {StoredRecord,ServerCursor} from '../src/sync-next/types';

const cursor=(n:number):ServerCursor=>({
  sequence:n,seconds:0,nanoseconds:0,eventId:'settings-test-'+n
});
const settings=(version:number,name:string):StoredRecord=>({
  key:'settings\u001fglobal',entity:'settings',id:'global',version,
  value:{id:'global',businessName:name,headerImageUrl:'data:image/png;base64,HEADER'}
});

test('two clients repair missed shared settings even when the SQL event cursor did not move',async()=>{
  let current=settings(2,'Shared new header');
  const knownVersions:Array<number|null>=[];
  const remote:SyncTransport={
    async push(){throw new Error('NETWORK_UNAVAILABLE');},
    async pull(){return [];}, // Simulate a missed historical event.
    watchLatest(){return ()=>{};},
    async fetchCurrentWorkspaceSettings(known){
      knownVersions.push(known?.version??null);
      if(known?.id===current.id&&known.version===current.version)
        return {id:current.id,version:current.version,unchanged:true};
      return {id:current.id,version:current.version,record:current};
    }
  };
  const dbA=new LocalSyncDb('settings-device-a-'+crypto.randomUUID());
  const dbB=new LocalSyncDb('settings-device-b-'+crypto.randomUUID());
  await dbA.initializeAuthoritativeSnapshot([settings(1,'Old device A')],cursor(1));
  await dbB.initializeAuthoritativeSnapshot([settings(1,'Old device B')],cursor(1));
  const a=new SyncCoordinator(dbA,remote,'settings-a');
  const b=new SyncCoordinator(dbB,remote,'settings-b');
  try{
    await a.start();await b.start();
    await a.waitUntilIdle();await b.waitUntilIdle();
    assert.equal((await dbA.listVisible('settings'))[0]?.value?.businessName,'Shared new header');
    assert.equal((await dbB.listVisible('settings'))[0]?.value?.businessName,'Shared new header');
    assert.equal(knownVersions.filter(x=>x===null).length,2);

    current=settings(3,'Central changed again');
    (a as any).lastSettingsCheckAt=0;
    (b as any).lastSettingsCheckAt=0;
    a.requestSync();b.requestSync();
    await a.waitUntilIdle();await b.waitUntilIdle();
    assert.equal((await dbA.listVisible('settings'))[0]?.value?.businessName,'Central changed again');
    assert.equal((await dbB.listVisible('settings'))[0]?.value?.businessName,'Central changed again');

    // A queued local change must never be overwritten or silently acknowledged.
    await dbA.enqueue([{entity:'settings',id:'global',
      value:{id:'global',businessName:'Unsynced offline draft'}
    }]);
    current=settings(4,'PostgreSQL on the other device');
    (a as any).lastSettingsCheckAt=0;
    a.requestSync();await a.waitUntilIdle();
    assert.equal((await dbA.pending()).length,1);
    assert.equal((await dbA.listVisible('settings'))[0]?.value?.businessName,
      'Unsynced offline draft');
  }finally{
    a.stop();b.stop();await dbA.close();await dbB.close();
  }
});

test('new freshness endpoint is optional on a legacy server and cannot block accounting sync',async()=>{
  const db=new LocalSyncDb('settings-legacy-'+crypto.randomUUID());
  await db.initializeAuthoritativeSnapshot([settings(1,'Existing local')],cursor(1));
  const remote:SyncTransport={
    async push(){throw new Error('DISABLED');},
    async pull(){return [];},
    watchLatest(){return ()=>{};},
    async fetchCurrentWorkspaceSettings(){throw new Error('LOCAL_SYNC_HTTP_404');}
  };
  const coordinator=new SyncCoordinator(db,remote,'legacy-settings');
  try{
    await coordinator.start();await coordinator.waitUntilIdle();
    assert.equal((await db.listVisible('settings'))[0]?.value?.businessName,'Existing local');
    assert.equal((coordinator as any).settingsUnavailableUntil>Date.now(),true);
  }finally{coordinator.stop();await db.close();}
});
