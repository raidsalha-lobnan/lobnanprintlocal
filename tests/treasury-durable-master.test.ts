import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import 'fake-indexeddb/auto';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {recordKey,type JsonObject} from '../src/sync-next/types';

const context=()=>readFileSync(new URL('../src/context/AccountingContext.tsx',import.meta.url),'utf8');
const view=()=>readFileSync(new URL('../src/components/TreasuriesView.tsx',import.meta.url),'utf8');

test('treasury rename and related account label use one atomic local outbox command',async()=>{
 const workspace='treasury-'+crypto.randomUUID(),namespace='treasury-'+crypto.randomUUID();
 const db=new LocalSyncDb(workspace,namespace);
 const tid='treasury-'+crypto.randomUUID(),aid='acct-'+crypto.randomUUID();
 const t:JsonObject={id:tid,name:'Old treasury',accountCode:'CASH-2031',balance:0,status:'active',type:'bank'};
 const a:JsonObject={code:'CASH-2031',name:'Old treasury',balance:0,type:'asset'};
 const create=await db.enqueue([{entity:'treasuries',id:tid,value:t},{entity:'accounts',id:aid,value:a}]);
 await db.ack(create.id,[
  {entity:'treasuries',id:tid,value:t,version:1},
  {entity:'accounts',id:aid,value:a,version:1}
 ]);
 const update=await db.enqueue([
  {entity:'treasuries',id:tid,value:{...t,name:'New treasury'}},
  {entity:'accounts',id:aid,value:{...a,name:'New treasury'}}
 ],'treasury-profile-'+crypto.randomUUID(),undefined,undefined,new Map([
  [recordKey('treasuries',tid),t],
  [recordKey('accounts',aid),a]
 ]));
 assert.equal((await db.pending()).length,1);
 assert.equal((await db.pending())[0].changes.length,2);
 assert.equal((await db.listVisibleGrouped(['treasuries'])).treasuries[0].value?.name,'New treasury');
 assert.equal((await db.listVisibleGrouped(['accounts'])).accounts[0].value?.name,'New treasury');
 await db.close();
 const reopened=new LocalSyncDb(workspace,namespace);
 assert.equal((await reopened.pending())[0].id,update.id);
 await reopened.close();
});

test('concurrent treasury rename refuses both sides without partial local changes',async()=>{
 const db=new LocalSyncDb('treasury-cas-'+crypto.randomUUID(),'treasury-cas-'+crypto.randomUUID());
 const tid='treasury-'+crypto.randomUUID(),aid='acct-'+crypto.randomUUID();
 const oldT:JsonObject={id:tid,name:'Old',accountCode:'CASH-2031',balance:0};
 const oldA:JsonObject={code:'CASH-2031',name:'Old',balance:0};
 const init=await db.enqueue([
  {entity:'treasuries',id:tid,value:oldT},{entity:'accounts',id:aid,value:oldA}
 ]);
 await db.ack(init.id,[
  {entity:'treasuries',id:tid,value:oldT,version:1},
  {entity:'accounts',id:aid,value:oldA,version:1}
 ]);
 await assert.rejects(()=>db.enqueue([
  {entity:'treasuries',id:tid,value:{...oldT,name:'Other'}},
  {entity:'accounts',id:aid,value:{...oldA,name:'Other'}}
 ],'treasury-profile-'+crypto.randomUUID(),undefined,undefined,new Map([
  [recordKey('treasuries',tid),{...oldT,name:'Stale'}],
  [recordKey('accounts',aid),oldA]
 ])),/PURCHASE_CONCURRENT_MODIFICATION_REOPEN/);
 assert.equal((await db.pending()).length,0);
 assert.equal((await db.listVisibleGrouped(['treasuries'])).treasuries[0].value?.name,'Old');
 assert.equal((await db.listVisibleGrouped(['accounts'])).accounts[0].value?.name,'Old');
 await db.close();
});

test('treasury write paths wait for local outbox and never issue duplicate deletes',()=>{
 const s=context();
 const start=s.indexOf('  const treasuryMasterWriteInFlight=');
 const end=s.indexOf('  const treasuryTransferInFlight=',start);
 assert.ok(start>=0&&end>start);
 const section=s.slice(start,end);
 assert.match(section,/await queueCatalogBundle\('treasuries',changes/);
 assert.ok(section.indexOf("await queueCatalogBundle('treasuries',changes")<section.indexOf('setTreasuries(prev=>'));
 assert.match(section,/row\.version\|\|0/);
 assert.match(section,/account\.version\|\|0/);
 assert.doesNotMatch(section,/persistLocalRecord\(|pushDeltaToServer\(|registerDeletedDoc\(|removeLocalRecord\(/);
 assert.match(section,/TREASURY_FINANCIAL_FIELDS_REQUIRE_POSTING/);
 const ui=view();
 assert.match(ui,/await updateTreasury\(editingTreasury\.id/);
 assert.match(ui,/await deleteTreasury\(t\.id\)/);
 assert.match(ui,/treasuryDeleteInFlightRef\.current=true/);
});

test('account-only profile changes cannot bypass the treasury mirror or ledger guards',()=>{
 const source=context();
 const from=source.indexOf('  const accountMasterWriteInFlight=');
 const to=source.indexOf('  const addTreasury=',from);
 assert.ok(from>=0&&to>from);
 const section=source.slice(from,to);
 assert.match(section,/ACCOUNT_FINANCIAL_FIELDS_REQUIRE_DOCUMENTED_POSTING/);
 assert.match(section,/await queueCatalogBundle\('accounts',changes/);
 assert.ok(section.indexOf("await queueCatalogBundle('accounts',changes")<section.indexOf('setAccounts(prev=>'));
 assert.match(section,/entity:'treasuries'/);
 assert.doesNotMatch(section,/persistLocalRecord\(|pushDeltaToServer\(|registerDeletedDoc\(|removeLocalRecord\(/);
});
