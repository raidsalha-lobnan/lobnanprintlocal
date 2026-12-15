import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {SyncCoordinator,type SyncTransport} from '../src/sync-next/coordinator';
import {recordKey,type StoredRecord,type ServerCursor} from '../src/sync-next/types';

const code=(path:string)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const cursor:ServerCursor={
  sequence:31,seconds:0,nanoseconds:0,eventId:'network-test-31'
};
const record:StoredRecord={
  key:recordKey('settings','global'),entity:'settings',id:'global',version:4,
  value:{id:'global',businessName:'Saved company name',headerImageUrl:'data:image/png;base64,ABC123'}
};

test('browser online/offline events are indicators only and cannot change manually chosen mode',()=>{
 const context=code('src/context/AccountingContext.tsx');
 const begin=context.indexOf('const handleOnline =');
 const end=context.indexOf('const handleOffline =',begin);
 assert.ok(begin>=0&&end>begin);
 const handler=context.slice(begin,end);
 assert.match(handler,/setIsOnline\(true\)/);
 assert.doesNotMatch(handler,/setIsLocalOnlyMode\(/);
 assert.doesNotMatch(handler,/localStorage\.setItem\(/);
 assert.doesNotMatch(handler,/syncToServerRef\.current\(/);
 assert.doesNotMatch(handler,/fetchFromServerRef\.current\(/);
 // Only explicit mode toggle can set persistent preference.
 assert.match(context,/const toggleLocalOnlyMode =/);
 assert.match(context,/localStorage\.setItem\('accounting_is_local_only_mode', String\(next\)\)/);
 assert.match(context,/setTimeout\(\(\) => unifiedRepoRef\.current\?\.requestSync\(\), 100\)/);
});

test('manual sync uses actual PostgreSQL request even if public internet indicator is false',()=>{
 const context=code('src/context/AccountingContext.tsx');
 const syncStart=context.indexOf('const syncWithCoordinator =');
 const syncEnd=context.indexOf('syncToServerRef.current = syncWithCoordinator;',syncStart);
 const sync=context.slice(syncStart,syncEnd);
 assert.match(sync,/await coordinator\.syncNow\(30000\)/);
 assert.doesNotMatch(sync,/navigator\.onLine/);
 const forceStart=context.indexOf('const forceSyncNow =');
 const forceEnd=context.indexOf('// Retired: historical',forceStart);
 assert.ok(forceStart>=0&&forceEnd>forceStart);
 const force=context.slice(forceStart,forceEnd);
 assert.match(force,/await coordinator\.syncNow\(30000\)/);
 assert.doesNotMatch(force,/!navigator\.onLine/);
 assert.match(force,/if \(isLocalOnlyMode\)/);
 const coordinator=code('src/sync-next/coordinator.ts');
 const gateStart=coordinator.indexOf('private cloudAllowed =');
 const gateEnd=coordinator.indexOf('// Network recovery',gateStart);
 assert.ok(gateStart>=0&&gateEnd>gateStart);
 const gate=coordinator.slice(gateStart,gateEnd);
 assert.match(gate,/accounting_is_local_only_mode/);
 assert.doesNotMatch(gate,/VITE_SYNC_BACKEND === 'local-postgres'\) return true/);
 assert.match(coordinator,/private online = \(\) => true/);
});

test('returning browser signal must not advertise a stale PostgreSQL sync as successful',()=>{
 const banner=code('src/components/OfflineIndicator.tsx');
 assert.match(banner,/setNetworkRestoredAt\(Date\.now\(\)\)/);
 assert.match(banner,/syncCoordinatorState\.lastSuccessAt >= networkRestoredAt/);
 assert.match(banner,/justConfirmed\s*\?/);
 assert.match(banner,/المزامنة لم يؤكدها PostgreSQL بعد/);
 assert.doesNotMatch(banner,/setIsLocalOnlyMode\(false\)/);
});

test('stalled DNS or lost internet never destroys the durable settings command or changes the company letterhead',async()=>{
 const workspace='network-flaps-'+crypto.randomUUID(),dbName='offline-settings-'+crypto.randomUUID();
 let local=new LocalSyncDb(workspace,dbName);
 try{
  await local.initializeAuthoritativeSnapshot([record],cursor);
  const cmd=await local.enqueue([{
   entity:'settings',id:'global',
   value:{id:'global',businessName:'Locally approved new name',
    headerImageUrl:'data:image/png;base64,ABC123'}
  }]);
  const originalId=cmd.id;
  const remote:SyncTransport={
   async pull(){throw new Error('FAILED_TO_FETCH DNS_UNAVAILABLE');},
   async push(){throw new Error('OFFLINE_BACKEND_UNAVAILABLE');},
   watchLatest(){return ()=>{};}
  };
  const coord=new SyncCoordinator(local,remote,workspace);
  try{
   await coord.start();
   await coord.waitUntilIdle();
   const visible=(await local.listVisible('settings'))[0];
   assert.equal(visible?.value?.businessName,'Locally approved new name');
   assert.equal(visible?.value?.headerImageUrl,'data:image/png;base64,ABC123');
   const pending=await local.pending();
   assert.equal(pending.length,1);
   assert.equal(pending[0].id,originalId);
   assert.equal((await local.cursor())?.sequence,31);
   assert.ok((coord as any).state.lastError,'network failure is visible, not treated as a successful SQL commit');
  }finally{coord.stop();}
  await local.close();
  local=new LocalSyncDb(workspace,dbName);
  assert.equal((await local.pending())[0].id,originalId,
   'a browser restart after an outage must retain the exact command ID');
  assert.equal((await local.listVisible('settings'))[0]?.value?.businessName,
   'Locally approved new name');
  assert.equal((await local.listVisible('settings'))[0]?.value?.headerImageUrl,
   'data:image/png;base64,ABC123');
 }finally{await local.close();}
});
