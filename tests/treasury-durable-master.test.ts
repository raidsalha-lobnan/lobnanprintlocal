import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import 'fake-indexeddb/auto';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {recordKey,type JsonObject} from '../src/sync-next/types';

const context=()=>readFileSync(new URL('../src/context/AccountingContext.tsx',import.meta.url),'utf8');
const view=()=>readFileSync(new URL('../src/components/TreasuriesView.tsx',import.meta.url),'utf8');

test('treasury metadata update is one durable command; shared GL bank control account stays intact',async()=>{
 const workspace='treasury-'+crypto.randomUUID(),namespace='treasury-'+crypto.randomUUID();
 const db=new LocalSyncDb(workspace,namespace);
 const tid='treasury-'+crypto.randomUUID(),aid='1102';
 const t:JsonObject={id:tid,name:'Old wallet',accountCode:'CASH-2031',balance:0,status:'active',type:'bank_app'};
 const a:JsonObject={code:'1102',name:'Shared bank control',balance:0,type:'asset',isSystem:true};
 const create=await db.enqueue([{entity:'treasuries',id:tid,value:t},{entity:'accounts',id:aid,value:a}]);
 await db.ack(create.id,[{entity:'treasuries',id:tid,value:t,version:1},{entity:'accounts',id:aid,value:a,version:1}]);
 const update=await db.enqueue([{entity:'treasuries',id:tid,value:{...t,name:'Renamed wallet'}}],
  'treasury-profile-'+crypto.randomUUID(),undefined,undefined,
  new Map([[recordKey('treasuries',tid),t]]));
 assert.equal((await db.pending()).length,1);
 assert.equal((await db.pending())[0].changes.length,1);
 assert.equal((await db.listVisibleGrouped(['treasuries'])).treasuries[0].value?.name,'Renamed wallet');
 assert.equal((await db.listVisibleGrouped(['accounts'])).accounts[0].value?.name,'Shared bank control');
 await db.close();
 const reopened=new LocalSyncDb(workspace,namespace);
 assert.equal((await reopened.pending())[0].id,update.id);
 await reopened.close();
});

test('stale treasury metadata baseline rejects update without altering cash control',async()=>{
 const db=new LocalSyncDb('treasury-cas-'+crypto.randomUUID(),'treasury-cas-'+crypto.randomUUID());
 const tid='treasury-'+crypto.randomUUID(),aid='1102';
 const oldT:JsonObject={id:tid,name:'Old wallet',accountCode:'CASH-2031',balance:0};
 const bank:JsonObject={code:'1102',name:'Shared bank control',balance:0};
 const init=await db.enqueue([{entity:'treasuries',id:tid,value:oldT},{entity:'accounts',id:aid,value:bank}]);
 await db.ack(init.id,[{entity:'treasuries',id:tid,value:oldT,version:1},{entity:'accounts',id:aid,value:bank,version:1}]);
 await assert.rejects(()=>db.enqueue([{entity:'treasuries',id:tid,value:{...oldT,name:'Stale'}}],
  'treasury-profile-'+crypto.randomUUID(),undefined,undefined,
  new Map([[recordKey('treasuries',tid),{...oldT,name:'Wrong baseline'}]])),
  /PURCHASE_CONCURRENT_MODIFICATION_REOPEN/);
 assert.equal((await db.pending()).length,0);
 assert.equal((await db.listVisibleGrouped(['treasuries'])).treasuries[0].value?.name,'Old wallet');
 assert.equal((await db.listVisibleGrouped(['accounts'])).accounts[0].value?.name,'Shared bank control');
 await db.close();
});

test('metadata and tombstone operations never rewrite shared GL control or independently sync',()=>{
 const s=context();
 const start=s.indexOf('  // Treasury CASH-xxxx identifies');
 const end=s.indexOf('  const treasuryTransferInFlight=',start);
 assert.ok(start>=0&&end>start);
 const section=s.slice(start,end);
 assert.match(section,/await queueCatalogBundle\('treasuries'/);
 assert.match(section,/row\.version\|\|0/);
 assert.ok(section.indexOf("await queueCatalogBundle('treasuries'")<section.indexOf('setTreasuries(prev=>'));
 assert.doesNotMatch(section,/setAccounts\(|entity:'accounts'|persistLocalRecord\(|pushDeltaToServer\(|registerDeletedDoc\(|removeLocalRecord\(/);
 assert.match(section,/TREASURY_FINANCIAL_FIELDS_REQUIRE_POSTING/);
 const ui=view();
 assert.match(ui,/await updateTreasury\(editingTreasury\.id/);
 assert.match(ui,/await deleteTreasury\(t\.id\)/);
 assert.match(ui,/treasuryDeleteInFlightRef\.current=true/);
});

test('chart-account metadata changes never mirror treasury names or modify balances',()=>{
 const s=context();
 const from=s.indexOf('  // A ledger account is an independent chart record');
 const to=s.indexOf('  const addTreasury=',from);
 assert.ok(from>=0&&to>from);
 const section=s.slice(from,to);
 assert.match(section,/ACCOUNT_FINANCIAL_FIELDS_REQUIRE_DOCUMENTED_POSTING/);
 assert.match(section,/SYSTEM_ACCOUNT_PROFILE_PROTECTED/);
 assert.match(section,/await queueCatalogBundle\('accounts'/);
 assert.ok(section.indexOf("await queueCatalogBundle('accounts'")<section.indexOf('setAccounts(prev=>'));
 assert.doesNotMatch(section,/entity:'treasuries'|setTreasuries\(|persistLocalRecord\(|pushDeltaToServer\(|removeLocalRecord\(/);
});
