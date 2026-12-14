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
