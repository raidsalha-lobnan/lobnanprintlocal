import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import 'fake-indexeddb/auto';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {recordKey,type JsonObject} from '../src/sync-next/types';

const read=(path:string)=>readFileSync(new URL('../src/'+path,import.meta.url),'utf8');
test('party deletion is one durable tombstone, never a second delete path',()=>{
  const ctx=read('context/AccountingContext.tsx');
  const start=ctx.indexOf("const deleteParty:AccountingContextType['deleteParty']");
  const end=ctx.indexOf('const employeeMasterWriteInFlight=',start);
  assert.ok(start>=0&&end>start,'central party deletion missing');
  const handler=ctx.slice(start,end);
  assert.match(handler,/await queueCatalogBundle\('parties'/);
  assert.match(handler,/visible\.version>0/);
  assert.ok(handler.indexOf("await queueCatalogBundle('parties'")<handler.indexOf('setParties(prev'));
  assert.doesNotMatch(handler,/pushDeltaToServer\(|registerDeletedDoc\(|removeLocalRecord\(|persistLocalRecord\(/);
  assert.match(read('components/PartiesView.tsx'),/const result=await deleteParty\(id\)/);
  assert.match(read('components/PurchasesView.tsx'),/const result=await deleteParty\(supplier\.id\)/);
});

test('stale party baseline cannot erase a newer record and leave no extra command',async()=>{
  const db=new LocalSyncDb('party-cas-'+crypto.randomUUID(),'party-cas-'+crypto.randomUUID());
  const id='pt-'+crypto.randomUUID(),key=recordKey('parties',id);
  const record:JsonObject={id,code:'CUST-041',name:'Customer',type:'customer',balance:0};
  const first=await db.enqueue([{entity:'parties',id,value:record}]);
  await db.ack(first.id,[{entity:'parties',id,value:record,version:1}]);
  const stale:JsonObject={...record,name:'Old name'};
  await assert.rejects(
    ()=>db.enqueue([{entity:'parties',id,value:null}],
      'party-delete-'+crypto.randomUUID(),undefined,undefined,new Map([[key,stale]])),
    /PURCHASE_CONCURRENT_MODIFICATION_REOPEN/
  );
  assert.equal((await db.pending()).length,0);
  assert.equal((await db.listVisibleGrouped(['parties'])).parties[0].value?.name,'Customer');
  await db.close();
});

test('party profile updates reject direct money changes and route to the durable profile command',()=>{
 const context=read('context/AccountingContext.tsx');
 const start=context.indexOf('  const updateParty = ');
 const end=context.indexOf('  // A party tombstone is ONE atomic',start);
 assert.ok(start>=0&&end>start);
 const party=context.slice(start,end);
 assert.match(party,/PARTY_BALANCE_REQUIRES_DOCUMENTED_FINANCIAL_POSTING/);
 assert.match(party,/await savePartyProfile\(existing\.id,updated\)/);
 assert.doesNotMatch(party,/setParties\(|pushToServerSync\(|pushDeltaToServer\(/);
});

test('customer special prices await the existing atomic party profile and mirror writer',()=>{
 const modal=read('components/pos/CustomerSpecialPricesModal.tsx');
 assert.match(modal,/const locallySaved = await savePartyProfile\(party\.id, \{specialPrices: tempPrices\}\)/);
 assert.match(modal,/if\(!locallySaved\)/);
 assert.match(modal,/saveInFlightRef\.current=true/);
 assert.doesNotMatch(modal,/updateParty\(party\.id/);
 const ctx=read('context/AccountingContext.tsx');
 const a=ctx.indexOf("const savePartyProfile:");
 const b=ctx.indexOf("const correctPartyOpening=",a);
 const profile=ctx.slice(a,b);
 assert.match(profile,/partyProfileChanges\(existing,patch/);
 assert.match(profile,/await queueCanonicalChanges\(changes,commandId,undefined,expected\)/);
});

test('balance audit UI does not silently overwrite money or claim financial correction',()=>{
 const modal=read('components/BalanceReconciliationModal.tsx');
 assert.match(modal,/فحص فروقات الأرصدة \(قراءة فقط\)/);
 assert.match(modal,/لم يُعدّل أي رصيد أو قيد/);
 assert.doesNotMatch(modal,/updateParty\(|تمت معالجة ومطابقة/);
});
