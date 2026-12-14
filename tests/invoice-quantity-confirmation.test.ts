import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {previewConfirmedQuantities,isVerifiedQuantityConfirmationReceipt}
  from '../src/sync-next/quantityConfirmationProof';
import type {SyncCommand} from '../src/sync-next/types';

const original={
  id:'invoice-confirm-test',invoiceNumber:'INV-00001178',
  customerId:'customer-1',date:'2026-12-09',warehouse:'main',currency:'ILS',
  paymentMethod:'credit',isOfficial:true,isAccountingPosted:true,
  subtotal:210090,totalAmount:210090,remainingAmount:210090,paidAmount:0,
  discountTotal:0,taxAmount:0,items:[
    {itemId:'paper',itemName:'مقوى',quantity:28,unitPrice:1,total:28,notes:''},
    {itemId:'poster',itemName:'بوستر',quantity:7000,unitPrice:30,total:210000,notes:''},
    {itemId:'sticker',itemName:'ملصق',quantity:2,unitPrice:31,total:62,notes:''}
  ]
};
const changed={...original,
  subtotal:540,totalAmount:540,remainingAmount:540,
  items:original.items.map(x=>x.itemId==='poster'?{...x,quantity:15,total:450}:x)};
const mock=(status:'rejected'|'pending'='rejected'):SyncCommand=>({
  id:'command-confirm-1178',workspaceId:'test',invoiceRevision:true,
  createdAt:1794470000000,attempts:1,retryAt:0,status,
  changes:[{entity:'invoices',id:original.id,expectedVersion:1,
    value:changed}],
  baseRecords:[{key:'invoices\u001f'+original.id,entity:'invoices',
    id:original.id,version:1,value:original}]
});
const proof=(command:SyncCommand)=>{
 const preview=previewConfirmedQuantities(command)!;
 return {
  status:'applied' as const,invoiceId:original.id,invoiceNumber:original.invoiceNumber,
  invoiceVersion:2,sourceInvoiceVersion:1,totalAmount:540,
  confirmedItems:preview.lines.map(x=>({itemId:x.itemId,quantity:x.confirmed,
    unitPrice:x.unitPrice,total:x.confirmedTotal})),
  record:{entity:'invoices' as const,id:original.id,version:2,value:changed}
 };
};
test('user sees actual historical and confirmed quantities, not area 100x70',()=>{
 const p=previewConfirmedQuantities(mock())!;
 assert.ok(p);
 assert.deepEqual(p.lines.map(x=>[x.before,x.confirmed]),[[28,28],[7000,15],[2,2]]);
 assert.equal(p.confirmedTotal,540);
 assert.ok(isVerifiedQuantityConfirmationReceipt(proof(mock()),p));
 assert.equal(previewConfirmedQuantities(mock('pending')),null);
});
test('server receipt must prove each item, final invoice version and totals',()=>{
 const cmd=mock(),p=previewConfirmedQuantities(cmd)!;
 assert.ok(isVerifiedQuantityConfirmationReceipt(proof(cmd),p));
 assert.equal(isVerifiedQuantityConfirmationReceipt({...proof(cmd),invoiceVersion:1},p),false);
 assert.equal(isVerifiedQuantityConfirmationReceipt({...proof(cmd),totalAmount:541},p),false);
 assert.equal(isVerifiedQuantityConfirmationReceipt({...proof(cmd),
   confirmedItems:[{itemId:'poster',quantity:16,unitPrice:30,total:480}]},p),false);
 assert.equal(isVerifiedQuantityConfirmationReceipt({...proof(cmd),
   record:{...proof(cmd).record,value:{...changed,totalAmount:210090}}},p),false);
});
const cursor={sequence:1,eventId:'start',seconds:0,nanoseconds:0};
test('only exact rejected revision is archived atomically after server proof; unrelated queue survives',async()=>{
 const db=new LocalSyncDb('quantity-archive-'+crypto.randomUUID());
 await db.initializeAuthoritativeSnapshot([{
  key:'invoices\u001f'+original.id,entity:'invoices',id:original.id,
  version:1,value:original
 }],cursor);
 try{
  const entry=await db.enqueue([{entity:'invoices',id:original.id,value:changed}],
    'command-confirm-1178',undefined,1);
  await db.markError(entry.id,'rejected','INVOICE_REVISION_BASELINE_NEEDS_RECONCILIATION');
  const unrelated=await db.enqueue([{entity:'parties',id:'independent',
    value:{id:'independent',name:'other'}}]);
  const pending=await db.pending();
  const saved=pending.find(x=>x.id===entry.id)!;
  assert.ok(previewConfirmedQuantities(saved));
  await db.archiveConfirmedQuantityCorrection(saved,proof(saved));
  assert.deepEqual((await db.pending()).map(x=>x.id),[unrelated.id]);
  const visible=await db.confirmedInvoice(original.id);
  assert.equal(visible?.version,2);
  assert.equal((visible?.value as any)?.totalAmount,540);
  await assert.rejects(()=>db.archiveConfirmedQuantityCorrection(saved,proof(saved)),
    /QUANTITY_OUTBOX_CHANGED/);
 }finally{await db.close();}
});
test('stale queue or dependent invoice must not be silently removed',async()=>{
 const workspace='quantity-unsafe-'+crypto.randomUUID();
 const db=new LocalSyncDb(workspace);
 await db.initializeAuthoritativeSnapshot([{
  key:'invoices\u001f'+original.id,entity:'invoices',id:original.id,
  version:1,value:original
 }],cursor);
 try{
  const command=await db.enqueue([{entity:'invoices',id:original.id,value:changed}],
    'command-confirm-1178',undefined,1);
  await db.markError(command.id,'rejected','INVOICE_REVISION_BASELINE_NEEDS_RECONCILIATION');
  const snapshot=(await db.pending())[0];
  // The ordinary API blocks adding a dependent invoice revision at source.
  // Simulate a legacy/corrupted outbox containing one anyway and assert
  // that archive still refuses to lose any dependent command.
  await assert.rejects(()=>db.enqueue([
    {entity:'invoices',id:original.id,value:changed}
  ],'dependent-invoice-edit',undefined,1),/INVOICE_HAS_PENDING_LOCAL_CHANGES_REVIEW_FIRST/);
  const raw=await new Promise<IDBDatabase>((resolve,reject)=>{
    const open=indexedDB.open('lobnan-offline-v1-'+workspace);
    open.onsuccess=()=>resolve(open.result);
    open.onerror=()=>reject(open.error);
  });
  await new Promise<void>((resolve,reject)=>{
    const tx=raw.transaction('outbox','readwrite');
    tx.objectStore('outbox').add({...snapshot,id:'dependent-invoice-edit',
      status:'pending',createdAt:snapshot.createdAt+1});
    tx.oncomplete=()=>resolve();
    tx.onerror=()=>reject(tx.error);
    tx.onabort=()=>reject(tx.error);
  });
  raw.close();
  await assert.rejects(()=>db.archiveConfirmedQuantityCorrection(snapshot,proof(snapshot)),
    /QUANTITY_DEPENDENT_INVOICE_COMMAND_REQUIRES_REVIEW/);
  assert.equal((await db.pending()).length,2);
  await db.markError(command.id,'conflict','VERSION_CONFLICT');
  await assert.rejects(()=>db.archiveConfirmedQuantityCorrection(snapshot,proof(snapshot)),
    /QUANTITY_OUTBOX_CHANGED_REVIEW_BEFORE_ARCHIVE/);
  assert.equal((await db.pending()).length,2);
 }finally{await db.close();}
});
