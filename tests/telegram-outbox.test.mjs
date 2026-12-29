import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {IDBFactory} from 'fake-indexeddb';
const context={};
vm.runInNewContext(fs.readFileSync(new URL('../public/telegram-outbox.js',import.meta.url),'utf8'),context);
const {createOutbox,openIndexedStore}=context.TelegramOutbox;
const id='1a36c2f0-e744-4fe1-8114-0a7dd204cc0b',id2='2a36c2f0-e744-4fe1-8114-0a7dd204cc0b';
const invoice={documentType:'sale',date:'2026-11-30',customerId:'c1',items:[{itemId:'i1',quantity:1,unitPrice:50}]};
const owner='12:user-1';
const receipt={ok:true,draftId:id,invoiceId:'inv-pos-'+id,invoiceNumber:'INV-0867'};
test('approved payload survives reopening, lost response, and wrong acknowledgement',async()=>{
 const db=new IDBFactory();
 const q=createOutbox(await openIndexedStore(db),owner);
 await q.put(id,'invoice',invoice);
 const reopened=createOutbox(await openIndexedStore(db),owner);
 assert.equal((await reopened.read(id)).status,'pending');
 await assert.rejects(reopened.confirm(id,{...receipt,invoiceId:'wrong'}),/OFFICIAL_CONFIRMATION_REQUIRED/);
 await assert.rejects(reopened.confirm(id,{...receipt,ok:false}),/OFFICIAL_CONFIRMATION_REQUIRED/);
 await assert.rejects(reopened.confirm(id,{...receipt,draftId:id2}),/OFFICIAL_CONFIRMATION_REQUIRED/);
 assert.deepEqual(JSON.parse(JSON.stringify((await reopened.read(id)).body)),invoice);
 await reopened.confirm(id,receipt);
 const confirmed=await q.read(id);
 assert.equal(confirmed.status,'confirmed');assert.equal(confirmed.receipt.invoiceNumber,'INV-0867');
 assert.deepEqual(JSON.parse(JSON.stringify(confirmed.body)),invoice);
 await q.confirm(id,receipt);
 await assert.rejects(q.confirm(id,{...receipt,invoiceNumber:'INV-0999'}),/CONFIRMATION_MISMATCH/);
});
test('concurrent sessions cannot overwrite a pending UUID, and new records are independent',async()=>{
 const db=new IDBFactory();
 const a=createOutbox(await openIndexedStore(db),owner),b=createOutbox(await openIndexedStore(db),owner);
 const results=await Promise.allSettled([a.put(id,'invoice',invoice),b.put(id,'invoice',{...invoice,date:'2026-11-29'})]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(results.filter(r=>r.status==='rejected').length,1);
 await a.put(id2,'voucher',{type:'receipt',amount:50,paymentNotes:'note'});
 assert.equal((await a.list()).length,2);
 await assert.rejects(a.confirm(id2,{ok:true,draftId:id2,voucherId:'vch-tg-'+id2,voucherNumber:'AUTO-RECEIPT'}),/OFFICIAL_CONFIRMATION_REQUIRED/);
 await a.confirm(id2,{ok:true,draftId:id2,voucherId:'vch-tg-'+id2,voucherNumber:'RCT-2026-0001'});
 assert.equal((await a.read(id)).status,'pending');
 const other=createOutbox(await openIndexedStore(db),'12:user-2');
 assert.equal((await other.list()).length,0);assert.equal(await other.read(id),null);
});
test('unapproved draft stays draft, edits are allowed before approval only',async()=>{
 const q=createOutbox(await openIndexedStore(new IDBFactory()),owner);
 await q.put(id,'invoice',invoice,false);
 assert.equal((await q.read(id)).status,'draft');
 await assert.rejects(q.confirm(id,receipt),/NOT_PENDING/);
 await q.put(id,'invoice',{...invoice,date:'2026-11-29'},false);
 await q.put(id,'invoice',invoice,true);
 await assert.rejects(q.put(id,'invoice',{...invoice,date:'2026-11-29'},false),/ALREADY_LOCKED/);
 assert.equal((await q.read(id)).status,'pending');
});
test('failed storage transaction rejects instead of claiming success',async()=>{
 const store={read:async()=>null,list:async()=>[],mutate:async()=>{throw Error('QuotaExceededError');}};
 await assert.rejects(createOutbox(store,owner).put(id,'invoice',invoice),/QuotaExceededError/);
});
test('UI awaits durable enqueue before sending; server rejects changed owner and body',()=>{
 const ui=fs.readFileSync(new URL('../public/telegram-pos.js',import.meta.url),'utf8');
 const server=fs.readFileSync(new URL('../local-server/telegram-mini-pos.mjs',import.meta.url),'utf8');
 assert.match(ui,/await enqueue\(id,'invoice'/);assert.match(ui,/await enqueue\(id,'voucher'/);
 assert.match(ui,/await outbox\.confirm\(r\.id,receipt\)/);
 assert.match(server,/MINI_QUEUE_OWNER_CHANGED/);assert.match(server,/body=EXCLUDED\.body/);assert.match(server,/same_body===true/);
});

test('clearing stays pending until its official clearing record acknowledgement',async()=>{
 const q=createOutbox(await openIndexedStore(new IDBFactory()),owner);await q.put(id,'clearing',{source:{type:'customer',id:'c1'},target:{type:'employee',id:'e1'},amount:100});
 await assert.rejects(q.confirm(id,{ok:true,draftId:id,voucherId:'vch-tg-'+id,voucherNumber:'CLR-00000001'}),/OFFICIAL_CONFIRMATION_REQUIRED/);
 assert.equal((await q.read(id)).status,'pending');await q.confirm(id,{ok:true,draftId:id,voucherId:'clr-transfer-'+id,voucherNumber:'CLR-00000001'});assert.equal((await q.read(id)).status,'confirmed');
});
test('PDF intent waits for official invoice and concurrent claims cannot duplicate delivery',async()=>{
 const store=await openIndexedStore(new IDBFactory());
 const q=createOutbox(store,'123:app'),id='11111111-1111-4111-8111-111111111111';
 const body={documentType:'sale',_localPdf:true};
 await q.put(id,'invoice',body,true);
 await assert.rejects(q.claimPdf(id,'a'),/OUTBOX_OFFICIAL_CONFIRMATION_REQUIRED/);
 await q.confirm(id,{ok:true,draftId:id,invoiceId:'inv-pos-'+id,invoiceNumber:'INV-1'});
 const [a,b]=await Promise.all([q.claimPdf(id,'a'),q.claimPdf(id,'b')]);
 assert.equal(a.pdfDelivery.attempt,b.pdfDelivery.attempt);
 const winner=a.pdfDelivery.attempt;
 await q.finishPdf(id,winner,false);
 assert.equal((await q.claimPdf(id,'c')).pdfDelivery.status,'failed');
 const manual=await q.claimPdf(id,'d',true);assert.equal(manual.pdfDelivery.attempt,'d');
 await q.finishPdf(id,'d',true);
 const saved=await q.read(id);assert.equal(saved.status,'confirmed');assert.equal(saved.pdfDelivery.status,'sent');assert.equal(saved.body._localPdf,true);
});

test('cheque, employee and treasury receipts must identify the exact sealed financial operation',async()=>{
 const db=new IDBFactory(),outbox=createOutbox(await openIndexedStore(db),owner);
 const cases=[
  ['cheque',{action:'receive'},'chq-tg-'+id,'cheque-cmd-cact-tg-'+id],
  ['employee',{action:'approvePayroll',recordId:'prs-one',expectedVersion:2},'prs-one','employee-posting-approvePayroll-prs-one-2026-01-01T01:00:00.000Z'],
  ['treasury',{action:'transfer'},'je-trf-'+id,'treasury-transfer-trf-'+id]
 ];
 for(let index=0;index<cases.length;index++){
  const [kind,body,recordId,commandId]=cases[index],q=createOutbox(await openIndexedStore(new IDBFactory()),owner);
  await q.put(id,kind,body,true);
  const receipt={ok:true,kind,draftId:id,recordId,commandId,number:'official',status:'posted'};
  await assert.rejects(q.confirm(id,{...receipt,recordId:'wrong'}),/OFFICIAL_CONFIRMATION_REQUIRED/);
  await assert.rejects(q.confirm(id,{...receipt,commandId:'wrong'}),/OFFICIAL_CONFIRMATION_REQUIRED/);
  assert.equal((await q.read(id)).status,'pending');
  await q.confirm(id,receipt);await q.confirm(id,receipt);
  assert.equal((await q.read(id)).status,'confirmed');
  await assert.rejects(q.confirm(id,{...receipt,number:'another'}),/OFFICIAL_CONFIRMATION_REQUIRED/);
 }
 assert.equal((await outbox.list()).length,0);
});

test('standalone treasury waits for both the journal and exact voucher confirmation without dropping an older transfer',async()=>{
 const q=createOutbox(await openIndexedStore(new IDBFactory()),owner);
 await q.put(id,'treasury',{action:'standaloneDeposit'},true);
 const r={ok:true,kind:'treasury',draftId:id,recordId:'je-trf-'+id,commandId:'treasury-standalone-trf-'+id,number:'DEP-1',status:'posted',version:1,voucherId:'vch-trf-'+id,voucherNumber:'DEP-1',voucherVersion:1};
 await assert.rejects(q.confirm(id,{...r,voucherId:'wrong'}),/OFFICIAL_CONFIRMATION_REQUIRED/);
 await assert.rejects(q.confirm(id,{...r,voucherVersion:undefined}),/OFFICIAL_CONFIRMATION_REQUIRED/);
 assert.equal((await q.read(id)).status,'pending');
 await q.confirm(id,r);await q.confirm(id,r);
 await assert.rejects(q.confirm(id,{...r,voucherVersion:2}),/OFFICIAL_CONFIRMATION_REQUIRED/);
 assert.equal((await q.read(id)).status,'confirmed');
});
