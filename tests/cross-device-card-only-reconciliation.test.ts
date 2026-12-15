import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {recordKey,type StoredRecord,type ServerCursor,type ServerEvent} from '../src/sync-next/types';

const correction='verified-card-cache-reconcile-inv-00001178-v1';
const customerId='synthetic-receivable-customer';
const invoiceId='synthetic-historical-invoice';
const amount=540;

function row(entity:StoredRecord['entity'],id:string,version:number,value:StoredRecord['value']):StoredRecord{
 return {key:recordKey(entity,id),entity,id,version,value};
}
function cursor(sequence:number):ServerCursor{
 return {seconds:1797360000,nanoseconds:0,eventId:'synthetic-sync-'+sequence,sequence};
}
async function readAllViews(db:LocalSyncDb){
 const single=(await db.listVisible('parties')).find(x=>x.id===customerId);
 const grouped=(await db.listVisibleGrouped(['parties'])).parties.find(x=>x.id===customerId);
 const keyed=(await db.listVisibleByKeys([{entity:'parties',id:customerId}]))
  [recordKey('parties',customerId)];
 assert.deepEqual(single,grouped,'single and grouped views must agree');
 assert.deepEqual(keyed,single,'record-level subscription view must agree');
 return single;
}
test('Windows and browser accept one PostgreSQL card-only correction event, preserve financial ledgers and reject stale local projection',async()=>{
 const workspace='card-only-cross-device-'+crypto.randomUUID();
 const namespaces=[
  'windows-copy-'+crypto.randomUUID(),
  'browser-copy-'+crypto.randomUUID(),
  'offline-device-'+crypto.randomUUID()
 ];
 const base=[
  row('parties',customerId,62,{
   id:customerId,name:'Synthetic customer',type:'customer',
   balance:4718,openingBalance:342,openingBalanceType:'credit'
  }),
  row('accounts','ar-control',7,{
   id:'ar-control',code:'1201',type:'asset',balance:5258
  }),
  row('invoices',invoiceId,2,{
   id:invoiceId,invoiceNumber:'INV-00001178',
   totalAmount:540,baseTotalAmount:540,paidAmount:0,
   isAccountingPosted:true,customerId
  }),
  row('journalEntries','original-sales-journal',1,{
   id:'original-sales-journal',referenceId:invoiceId,
   referenceType:'pos_invoice',lines:[
    {accountCode:'1201',debit:540,credit:0},
    {accountCode:'4101',debit:0,credit:540}
   ]
  })
 ];
 let windows=new LocalSyncDb(workspace,namespaces[0]);
 let browser=new LocalSyncDb(workspace,namespaces[1]);
 const offline=new LocalSyncDb(workspace,namespaces[2]);
 try{
  for(const db of [windows,browser,offline])
   await db.initializeAuthoritativeSnapshot(base,cursor(70));

  // One offline window may hold an unrelated local nonfinancial change
  // against the obsolete customer record. It must never hide the committed
  // server balance or be silently acknowledged by the correction event.
  const pending=await windows.enqueue([{
   entity:'parties',id:customerId,value:{
    ...base[0].value,name:'Local draft, not committed',balance:4718
   }
  }],'unrelated-pending-party-edit');
  assert.equal(pending.changes[0].expectedVersion,62);
  assert.equal((await windows.pending()).length,1);
  assert.equal((await readAllViews(browser))?.value?.balance,4718);

  const authorized:ServerEvent={
   commandId:correction,
   cursor:cursor(71),
   changes:[{entity:'parties',id:customerId,version:63,value:{
    ...base[0].value,balance:5258,
    balanceReconciliations:[{
     id:correction,sourceInvoiceId:invoiceId,
     adjustment:amount,previousBalance:4718,correctedBalance:5258,
     originalDocumentsUnchanged:true,noAdditionalJournal:true
    }]
   }}]
  };
  await windows.applyEvent(authorized);
  await browser.applyEvent(authorized);
  await browser.applyEvent(authorized); // replay from server is idempotent
  await windows.applyEvent(authorized);
  for(const db of [windows,browser]){
   const shown=await readAllViews(db);
   assert.equal(shown?.value?.balance,5258);
   assert.equal(shown?.version,63);
   assert.equal(shown?.pending,false);
   assert.equal((await db.cursor())?.sequence,71);
   assert.deepEqual((await db.listVisible('accounts'))[0].value,
    base.find(x=>x.entity==='accounts')?.value,'1201 control account remains unchanged');
   assert.deepEqual((await db.listVisible('invoices'))[0].value,
    base.find(x=>x.entity==='invoices')?.value,'invoice remains unchanged');
   assert.deepEqual((await db.listVisible('journalEntries'))[0].value,
    base.find(x=>x.entity==='journalEntries')?.value,'journal remains unchanged');
   assert.equal((await db.listVisible('stockMovements')).length,0);
   assert.equal((await db.listVisible('vouchers')).length,0);
  }
  const pendingAfter=await windows.pending();
  assert.equal(pendingAfter.length,1,'unrelated financially sensitive local edit must remain for review');
  assert.equal(pendingAfter[0].id,pending.id);
  assert.equal(pendingAfter[0].changes[0].expectedVersion,62);

  // A disconnected third device has not applied the authoritative event.
  // Server health and a clean Windows outbox cannot certify this device.
  assert.equal((await readAllViews(offline))?.value?.balance,4718);
  assert.equal((await offline.cursor())?.sequence,70);

  await windows.close();
  windows=new LocalSyncDb(workspace,namespaces[0]);
  await browser.close();
  browser=new LocalSyncDb(workspace,namespaces[1]);
  for(const db of [windows,browser]){
   assert.equal((await readAllViews(db))?.value?.balance,5258,
    'card correction persists across application restart');
   assert.equal((await db.cursor())?.sequence,71);
  }
  assert.equal((await windows.pending()).length,1,'restart cannot consume unrelated pending edits');

  await offline.applyEvent(authorized);
  assert.equal((await readAllViews(offline))?.value?.balance,5258);
  assert.equal((await offline.cursor())?.sequence,71);
 } finally {
  await Promise.all([windows,browser,offline].map(db=>db.close().catch(()=>{})));
 }
});
