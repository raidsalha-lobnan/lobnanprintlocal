import 'fake-indexeddb/auto';
import test,{type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {LocalHttpSyncTransport} from '../src/sync-next/httpTransport';
import {SyncCoordinator} from '../src/sync-next/coordinator';
import {isValidVoucherDate} from '../src/utils/voucherDate';
import {prepareSettlementDateCorrection,rejectedSettlementWithInvalidDate} from '../src/sync-next/settlementDateCorrection';
import type {SyncCommand,AppliedChange} from '../src/sync-next/types';
import {readFileSync} from 'node:fs';

const validDate='2026-12-24';
const commandId='receipt-post-fixture';
const voucherId='vch-fixture';
const actor='fixture-operator';
const fixture=(workspace='test',type:'receipt'|'payment'='receipt'):SyncCommand=>({
 id:commandId,workspaceId:workspace,actorId:actor,createdAt:1,status:'rejected',
 attempts:1,retryAt:0,error:type==='receipt'?'RECEIPT_DATE_OR_SERIAL_INVALID: 422':'PAYMENT_DATE_INVALID: 409',
 baseRecords:[null],changes:[{entity:'vouchers',id:voucherId,expectedVersion:0,value:{
  id:voucherId,voucherNumber:type==='receipt'?'AUTO-RECEIPT':'AUTO-PAYMENT',type,date:'',
  partyId:'test-party',partyType:type==='receipt'?'customer':'supplier',partyName:'Fixture',
  amount:2600,baseAmount:8479,discountAmount:0,baseDiscountAmount:0,currency:'USD',
  exchangeRate:8479/2600,paymentMethod:'bank_transfer',treasuryAccountCode:'CASH-1102',
  accountCode:type==='receipt'?'1201':'2101',description:'Fixture',currencySymbol:'$'
 }}]
});
function req<T>(r:IDBRequest<T>):Promise<T>{return new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
function done(tx:IDBTransaction):Promise<void>{return new Promise((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});}

async function legacyFixture(t:TestContext,type:'receipt'|'payment'='receipt'){
 const workspace='test-'+crypto.randomUUID(),namespace='date-correction-'+crypto.randomUUID();
 const dbName=namespace+'-'+workspace,db=new LocalSyncDb(workspace,namespace);
 const previous=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
 Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{getItem:(key:string)=>key==='lobnan_postgres_session_actor_id'?actor:null}});
 t.after(async()=>{await db.close();if(previous)Object.defineProperty(globalThis,'sessionStorage',previous);else delete (globalThis as any).sessionStorage;});
 await db.initializeAuthoritativeSnapshot([], {sequence:1,eventId:'1',seconds:0,nanoseconds:0});
 const legacy=fixture(workspace,type);
 const raw=await req(indexedDB.open(dbName));
 const tx=raw.transaction('outbox','readwrite'),completed=done(tx);
 tx.objectStore('outbox').put(legacy);
 await completed;raw.close();
 return {db,legacy,dbName,workspace,namespace};
}
test('actual date validation rejects empty, impossible calendar values and accepts leap day',()=>{
 for(const date of ['',undefined,null,'2026-02-29','2026-04-31','2026-13-01','2026-12-00','2026-1-02','0000-01-01','2026-12-24T12:30:00Z'])assert.equal(isValidVoucherDate(date),false,String(date));
 assert.equal(isValidVoucherDate(validDate),true);
 assert.equal(isValidVoucherDate('2024-02-29'),true);
});
test('the receipt and payment UI, common post path, and durable queue all validate dates',async t=>{
 const root=new LocalSyncDb('test-'+crypto.randomUUID());
 t.after(()=>root.close());
 for(const type of ['receipt','payment'] as const){
  const v=fixture('test',type).changes[0];
  await assert.rejects(root.enqueue([{entity:v.entity,id:v.id,value:v.value}],'receipt-post-invalid-'+type),/تاريخ/);
 }
 assert.equal((await root.pending()).length,0);
 for(const [path,pattern] of [
   ['src/components/pos/ReceiptVoucherModal.tsx',/if\(!isValidVoucherDate\(date\)\)/],
   ['src/components/purchases/PaymentVoucherModal.tsx',/if\(!isValidVoucherDate\(voucherDate\)\)/],
   ['src/context/AccountingContext.tsx',/if\(!isValidVoucherDate\(draft.date\)\)/],
 ] as const)assert.match(readFileSync(path,'utf8'),pattern);
});
test('repair changes only exact date, cannot repair another actor, linked voucher or unrelated error',()=>{
 const original=fixture();
 const next=prepareSettlementDateCorrection(original,validDate,actor);
 assert.equal(next.id,original.id);assert.equal(next.actorId,actor);assert.equal(next.createdAt,original.createdAt);
 assert.deepEqual(next.changes,[{...original.changes[0],value:{...original.changes[0].value,date:validDate}}]);
 assert.deepEqual(next.settlementDateCorrection,{originalDate:''});assert.equal(next.status,'pending');
 assert.throws(()=>prepareSettlementDateCorrection(original,validDate,'other'));
 assert.throws(()=>prepareSettlementDateCorrection(original,'2026-02-30',actor));
 assert.equal(rejectedSettlementWithInvalidDate({...original,error:'UNRELATED'}),null);
 assert.equal(rejectedSettlementWithInvalidDate({...original,changes:[{...original.changes[0],value:{...original.changes[0].value,referenceInvoiceId:'sale'}}]}),null);
 assert.equal(rejectedSettlementWithInvalidDate(next),null);
});
for(const type of ['receipt','payment'] as const){
 test(type+' correction atomically archives original and uses same IDs, remains unposted until full server ACK',async t=>{
  const {db,legacy,dbName,workspace}=await legacyFixture(t,type);
  const original=(await db.pending())[0];
  await assert.rejects(db.correctRejectedSettlementDate({...original,attempts:3},validDate),/تغيرت/);
  await db.correctRejectedSettlementDate(original,validDate);
  const next=(await db.pending())[0];
  assert.equal(next.id,legacy.id);
  assert.equal(next.changes[0].id,voucherId);
  assert.equal(next.changes[0].value?.date,validDate);
  assert.equal(next.status,'pending');
  assert.equal((await db.listVisible('vouchers')).length,0);
  await assert.rejects(db.correctRejectedSettlementDate(original,validDate),/تغيرت/);
  const raw=await req(indexedDB.open(dbName));
  const audit:any=await req(raw.transaction('receipts').objectStore('receipts').get('settlement-date-correction-'+legacy.id));
  raw.close();
  assert.deepEqual(audit.originalCommand,legacy);
  const receipt:AppliedChange[]=[
   {...next.changes[0],version:1,value:{...next.changes[0].value,voucherNumber:type==='receipt'?'RCT-00000001':'PAY-00000001'}},
   {entity:'journalEntries',id:'fixture-journal',version:1,value:{referenceId:voucherId}},
   {entity:'treasuries',id:'fixture-bank',version:1,value:{accountCode:'CASH-1102'}},
   {entity:'parties',id:'test-party',version:1,value:{id:'test-party'}},
   ...['account-a','account-b'].map(id=>({entity:'accounts' as const,id,version:1,value:{id}}))
  ];
  let sent=0;
  const sync=new SyncCoordinator(db,{watchLatest:()=>()=>{},pull:async()=>[],push:async(c:SyncCommand)=>{
   assert.equal(c.id,commandId);assert.deepEqual(c.changes,next.changes);
   assert.deepEqual(c.settlementDateCorrection,{originalDate:''});
   if(++sent===1)throw new TypeError('Failed to fetch');
   return {commandId:c.id,changes:receipt};
  }} as any,workspace);
  try{
   await sync.start();await sync.waitUntilIdle();
   assert.equal((await db.pending())[0].id,commandId);
   await db.releasePendingRetryDelays(true);
   await sync.waitUntilIdle();
   assert.equal(sent,2);
   assert.equal((await db.pending()).length,0);
   assert.equal((await db.listVisible('journalEntries')).length,1);
   assert.equal((await db.listVisible('vouchers'))[0].value?.date,validDate);
  }finally{sync.stop();}
 });
}
test('correction uses separate guarded endpoint; missing server update never falls back to ordinary push',async t=>{
 const next=prepareSettlementDateCorrection(fixture(),validDate,actor);
 const calls:string[]=[];
 t.mock.method(globalThis,'fetch',async (url:string,options:RequestInit)=>{
  calls.push(new URL(url).pathname);
  const saved=JSON.parse(String(options.body));
  assert.equal(saved.originalDate,'');assert.equal(saved.command.id,commandId);
  assert.deepEqual(saved.command.changes,next.changes);
  return Response.json({code:'NOT_FOUND'},{status:404});
 });
 const remote=new LocalHttpSyncTransport('https://example.invalid','token','test');
 await assert.rejects(remote.push(next),/SETTLEMENT_DATE_CORRECTION_SERVER_UPDATE_REQUIRED/);
 assert.deepEqual(calls,['/api/v1/vouchers/recover-date']);
});

test('the actual coordinator PermanentSyncError string exposes the correction form, not unrelated errors',async t=>{
 const {legacy}=await legacyFixture(t);
 const {PermanentSyncError}=await import('../src/sync-next/types');
 const {SettlementDateCorrectionPanel}=await import('../src/components/SettlementDateCorrectionPanel');
 const React=(await import('react')).default;
 const {renderToStaticMarkup}=await import('react-dom/server');
 const productionError=String(new PermanentSyncError('RECEIPT_DATE_OR_SERIAL_INVALID: 422'));
 const cmd={...legacy,error:productionError};
 assert.match(productionError,/^PermanentSyncError:/);
 assert.ok(rejectedSettlementWithInvalidDate(cmd));
 assert.equal(rejectedSettlementWithInvalidDate({...cmd,error:'PermanentSyncError: ENTITY_PERMISSION_DENIED: 403 — RECEIPT_DATE_OR_SERIAL_INVALID'}),null);
 assert.equal(rejectedSettlementWithInvalidDate({...cmd,error:'Error: RECEIPT_DATE_OR_SERIAL_INVALID_OTHER: 422'}),null);
 const html=renderToStaticMarkup(React.createElement(SettlementDateCorrectionPanel,{cmd,busy:false,onCorrect:async()=>{}}));
 assert.match(html,/تصحيح تاريخ السند المرفوض/);
 const foreign=renderToStaticMarkup(React.createElement(SettlementDateCorrectionPanel,{cmd:{...cmd,actorId:'another-user'},busy:false,onCorrect:async()=>{}}));
 assert.match(foreign,/الطلب يخص حسابًا آخر/);
 assert.doesNotMatch(foreign,/type="date"/);
});

for(const type of ['receipt','payment'] as const){
 test(type+' reviewed archive: restore exactly once, preserve original, retry same guarded command and post only after ACK',async t=>{
  const {db,legacy,dbName,workspace}=await legacyFixture(t,type);
  const archive=await db.quarantineBlockedAfterBackup(await db.pending());
  await db.markQuarantinedArchiveReviewed(archive.archiveId);
  const before=await db.exportQuarantinedArchive(archive.archiveId);
  assert.equal((await db.pending()).length,0);
  assert.equal((await db.listVisible('vouchers')).length,0);
  assert.deepEqual(await db.listArchivedSettlementDateCandidates(archive.archiveId),[legacy]);
  await assert.rejects(db.restoreArchivedSettlementDate(archive.archiveId,{...legacy,attempts:9},validDate),/تغيّر/);
  await assert.rejects(db.restoreArchivedSettlementDate(archive.archiveId,legacy,'2026-02-30'),/تاريخ/);
  assert.deepEqual(await db.exportQuarantinedArchive(archive.archiveId),before);
  const attempts=await Promise.allSettled([
   db.restoreArchivedSettlementDate(archive.archiveId,legacy,validDate),
   db.restoreArchivedSettlementDate(archive.archiveId,legacy,validDate)
  ]);
  assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1);
  const pending=await db.pending();
  assert.equal(pending.length,1);
  const next=pending[0];
  assert.equal(next.id,legacy.id);assert.equal(next.actorId,legacy.actorId);
  assert.deepEqual(next.changes,[{...legacy.changes[0],value:{...legacy.changes[0].value,date:validDate}}]);
  assert.deepEqual(next.settlementDateCorrection,{originalDate:''});
  assert.deepEqual(await db.exportQuarantinedArchive(archive.archiveId),before);
  assert.deepEqual(await db.listArchivedSettlementDateCandidates(archive.archiveId),[]);
  assert.equal((await db.listVisible('vouchers')).length,0);
  const raw=await req(indexedDB.open(dbName));
  const audit:any=await req(raw.transaction('receipts').objectStore('receipts').get('settlement-date-correction-'+legacy.id));
  raw.close();
  assert.equal(audit.sourceArchiveId,archive.archiveId);
  assert.deepEqual(audit.originalCommand,legacy);
  const receipt:AppliedChange[]=[
   {...next.changes[0],version:1,value:{...next.changes[0].value,voucherNumber:type==='receipt'?'RCT-00000001':'PAY-00000001'}},
   {entity:'journalEntries',id:'fixture-journal',version:1,value:{referenceId:voucherId}},
   {entity:'treasuries',id:'fixture-bank',version:1,value:{accountCode:'CASH-1102'}},
   {entity:'parties',id:'test-party',version:1,value:{id:'test-party'}},
   ...['account-a','account-b'].map(id=>({entity:'accounts' as const,id,version:1,value:{id}}))
  ];
  let sends=0;
  const sync=new SyncCoordinator(db,{watchLatest:()=>()=>{},pull:async()=>[],push:async(cmd:SyncCommand)=>{
   assert.equal(cmd.id,legacy.id);assert.deepEqual(cmd.changes,next.changes);
   assert.deepEqual(cmd.settlementDateCorrection,{originalDate:''});
   if(++sends===1)throw new TypeError('Failed to fetch');
   return {commandId:cmd.id,changes:receipt};
  }} as any,workspace);
  try{
   await sync.start();await sync.waitUntilIdle();
   assert.equal((await db.listVisible('vouchers')).length,0);
   await db.releasePendingRetryDelays(true);await sync.waitUntilIdle();
   assert.equal(sends,2);
   assert.equal((await db.pending()).length,0);
   assert.equal((await db.listVisible('vouchers')).length,1);
   assert.equal((await db.listVisible('journalEntries')).length,1);
   await assert.rejects(db.restoreArchivedSettlementDate(archive.archiveId,legacy,validDate),/غير متاح/);
   assert.deepEqual(await db.listArchivedSettlementDateCandidates(archive.archiveId),[]);
   assert.deepEqual(await db.exportQuarantinedArchive(archive.archiveId),before);
  }finally{sync.stop();}
 });
}

test('archived restoration refuses foreign owner, a live command, and an archived dependent journal',async t=>{
 const {db,legacy,dbName}=await legacyFixture(t);
 const archive=await db.quarantineBlockedAfterBackup(await db.pending());
 Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{getItem:()=> 'foreign-actor'}});
 assert.deepEqual(await db.listArchivedSettlementDateCandidates(archive.archiveId),[]);
 await assert.rejects(db.restoreArchivedSettlementDate(archive.archiveId,legacy,validDate),/الحساب الحالي/);
 Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{getItem:()=> actor}});
 const raw=await req(indexedDB.open(dbName));
 const put=async(cmd:SyncCommand)=>{
  const tx=raw.transaction('outbox','readwrite'),completed=done(tx);
  tx.objectStore('outbox').put(cmd);await completed;
 };
 await put(legacy);
 assert.deepEqual(await db.listArchivedSettlementDateCandidates(archive.archiveId),[]);
 await assert.rejects(db.restoreArchivedSettlementDate(archive.archiveId,legacy,validDate),/غير متاح/);
 const del=raw.transaction('outbox','readwrite'),deleted=done(del);
 del.objectStore('outbox').delete(legacy.id);await deleted;
 const dependent:SyncCommand={...legacy,id:'dependent-ledger',changes:[{entity:'journalEntries',id:'je-receipt-'+voucherId,expectedVersion:0,value:{referenceId:voucherId}}]};
 await put(dependent);raw.close();
 await db.quarantineBlockedAfterBackup(await db.pending());
 await assert.rejects(db.restoreArchivedSettlementDate(archive.archiveId,legacy,validDate),/مرتبطة/);
 assert.equal((await db.pending()).length,0);
 assert.equal((await db.listVisible('journalEntries')).length,0);
 assert.deepEqual((await db.exportQuarantinedArchive(archive.archiveId)).originalCommands,[legacy]);
});

test('archive UI exposes an explicit lazy restoration action without loading financial payloads at render',async()=>{
 const React=(await import('react')).default;
 const {renderToStaticMarkup}=await import('react-dom/server');
 const {ArchivedSettlementDateRecovery}=await import('../src/components/SettlementDateCorrectionPanel');
 let reads=0;
 const html=renderToStaticMarkup(React.createElement(ArchivedSettlementDateRecovery,{
  archiveId:'quarantined-outbox-v1-test',busy:false,db:{listArchivedSettlementDateCandidates:async()=>{reads++;return []}} as any,
  onRestore:async()=>{}
 }));
 assert.equal(reads,0);
 assert.match(html,/عرض السندات المرفوضة القابلة للاستعادة/);
 const modal=readFileSync('src/components/SyncConflictModal.tsx','utf8');
 assert.equal((modal.match(/<ArchivedSettlementDateRecovery /g)||[]).length,2);
});

test('a previously acknowledged archived command is never offered or posted again',async t=>{
 const {db,legacy,dbName}=await legacyFixture(t);
 const archive=await db.quarantineBlockedAfterBackup(await db.pending());
 const raw=await req(indexedDB.open(dbName));
 const tx=raw.transaction('receipts','readwrite'),saved=done(tx);
 tx.objectStore('receipts').put({id:legacy.id,resolution:'SERVER_COMMITTED'});
 await saved;raw.close();
 assert.deepEqual(await db.listArchivedSettlementDateCandidates(archive.archiveId),[]);
 await assert.rejects(db.restoreArchivedSettlementDate(archive.archiveId,legacy,validDate),/غير متاح/);
 assert.equal((await db.pending()).length,0);
 assert.deepEqual((await db.exportQuarantinedArchive(archive.archiveId)).originalCommands,[legacy]);
});

import {prepareDocumentRecovery,recoveryTargets,recoveryKind} from '../src/sync-next/documentRecovery';
test('unified center restores archived rejected voucher, corrects amount and date, and does not project or acknowledge old event',async t=>{
 const {db,legacy}=await legacyFixture(t);
 const archive=await db.quarantineBlockedAfterBackup([legacy]);
 const [target]=await db.listDocumentRecoveryTargets();
 assert.equal(target.archiveId,archive.archiveId);
 assert.equal(recoveryKind(target),'voucher');
 const noRecord={record:null,committed:false};
 const edit={date:validDate,notes:'corrected',amount:2500,discount:10,exchangeRate:3.2,partyId:'test-party'};
 const result=prepareDocumentRecovery(target,noRecord,edit,[],actor);
 assert.equal(result.id,legacy.id);
 assert.equal(result.changes[0].id,voucherId);
 assert.equal(result.changes[0].value?.baseAmount,8000);
 assert.equal(result.changes[0].value?.baseDiscountAmount,32);
 assert.throws(()=>prepareDocumentRecovery(target,noRecord,edit,[],'other'));
 await db.stageDocumentRecovery(target,result,noRecord);
 assert.equal((await db.pending()).length,1);
 assert.deepEqual((await db.pending())[0],result);
 assert.equal((await db.listVisible('vouchers')).length,0);
 await assert.rejects(db.stageDocumentRecovery(target,result,noRecord));
 const restored=(await db.listDocumentRecoveryTargets()).find(t=>!t.archiveId)!;
 assert.ok(restored.restorable);
 assert.equal((await db.listDocumentRecoveryTargets()).find(t=>t.archiveId)?.restorable,false);
 await db.applyEvent({commandId:legacy.id,changes:[{entity:'vouchers',id:voucherId,version:1,value:{...legacy.changes[0].value!,voucherNumber:'RCT-00000001'}}],
  cursor:{sequence:2,eventId:'2',seconds:2,nanoseconds:0}});
 assert.equal((await db.pending()).length,1,'historical event cannot ACK changed request');
 assert.deepEqual((await db.exportQuarantinedArchive(archive.archiveId)).originalCommands,[legacy]);
});
test('unified center rejects stale and dependent requests, keeps authoritative copy without claiming a commit',async t=>{
 const {db,legacy}=await legacyFixture(t);
 const target=recoveryTargets(legacy)[0],edit={date:validDate,notes:'corrected',amount:2600,discount:0,exchangeRate:8479/2600};
 const empty={record:null,committed:false};
 const next=prepareDocumentRecovery(target,empty,edit,[],actor);
 await assert.rejects(db.stageDocumentRecovery({...target,command:{...legacy,attempts:5}},next,empty));
 const record:AppliedChange={entity:'vouchers',id:voucherId,version:1,value:{...legacy.changes[0].value!,date:validDate,voucherNumber:'RCT-00000001'}};
 assert.throws(()=>prepareDocumentRecovery(target,{record,committed:true},edit,[],actor));
 await db.stageDocumentRecovery(target,null,{record,committed:true});
 assert.equal((await db.pending()).length,0);
 assert.equal((await db.listVisible('vouchers')).length,0,'do not install isolated document before its linked server effects');
 assert.equal((await db.inspectAuditProofs([{commandId:legacy.id,entity:'vouchers',documentId:voucherId}]))[legacy.id],'unverified');
});

import {buildNewAtomicPosSale} from '../src/sync-next/atomicPosSaleBuilder';
import {buildAtomicInvoicePosting} from '../src/sync-next/accountingBundle';
import {toJsonObject,recordKey,type StoredRecord} from '../src/sync-next/types';
import {validateAtomicInvoicePosting} from '../local-server/atomic-invoice-posting.mjs';
test('new invoice correction recalculates quantity, stock, receivable and journals through the original atomic POS builder',()=>{
 const item={id:'inv-recovery-item',code:'PRI-001',name:'Paper',category:'print_raw',unit:'EA',stockQuantity:100,purchasePrice:2,sellingPrice:10} as any;
 const party={id:'customer-recovery',code:'CUST-0002',name:'Customer',type:'customer',balance:0} as any;
 const view=(value:any)=>({id:value.id,version:1,value,pending:false});
 const {posting}=buildNewAtomicPosSale({invoiceId:'inv-pos-recovery-test',commandId:'recovery-test',createdAt:'2026-12-23T12:00:00Z',items:[{item,quantity:3,unitPrice:10}],
  customerId:party.id,customerName:party.name,paymentMethod:'credit',vatRate:0,inventory:[view(item)],parties:[view(party)],options:{date:'2026-12-23',workflowStatus:'new'}});
 const original:SyncCommand={id:posting.commandId,workspaceId:'test',actorId:actor,atomicInvoiceId:posting.invoiceId,status:'rejected',attempts:1,retryAt:0,createdAt:1,
  changes:buildAtomicInvoicePosting(posting).map(c=>({...c,value:toJsonObject(c.value!),expectedVersion:['inventory','parties'].includes(c.entity)?1:0}))};
 const stored=(entity:StoredRecord['entity'],v:any):StoredRecord=>({entity,id:v.id,value:v,key:recordKey(entity,v.id),version:3});
 const rows=[stored('inventory',item),stored('parties',party)];
 const t=recoveryTargets(original)[0];
 const next=prepareDocumentRecovery(t,{record:null,committed:false},{date:validDate,notes:'fix quantity',partyId:party.id,lines:[{itemId:item.id,quantity:5,unitPrice:10,discount:0}]},rows,actor);
 assert.equal(next.id,original.id);
 assert.equal(next.changes.find(c=>c.entity==='invoices')?.value?.totalAmount,50);
 assert.equal(next.changes.find(c=>c.entity==='inventory')?.value?.stockQuantity,95);
 assert.equal(next.changes.find(c=>c.entity==='parties')?.value?.balance,50);
 assert.equal(next.changes.find(c=>c.entity==='stockMovements')?.value?.quantity,5);
 assert.equal(next.changes.find(c=>c.entity==='inventory')?.expectedVersion,3);
 assert.equal(validateAtomicInvoicePosting(next),true);
 const originalDoc=t.document;
 const revision:SyncCommand={...original,atomicInvoiceId:undefined,invoiceRevision:true,changes:[{...originalDoc,expectedVersion:1,value:{...originalDoc.value!,invoiceNumber:'INV-00000009'}}]};
 const rt=recoveryTargets(revision)[0];
 const server={entity:'invoices' as const,id:rt.document.id,version:3,value:{...rt.document.value!,notes:'remote change',invoiceNumber:'INV-00000009'}};
 const rebased=prepareDocumentRecovery(rt,{record:server,committed:false},{date:validDate,notes:'merge',useLocalFinancials:false},[],actor);
 assert.equal(rebased.changes[0].expectedVersion,3);
 assert.equal(rebased.changes[0].value?.invoiceNumber,'INV-00000009');
 assert.equal(rebased.changes[0].value?.notes,'merge');
 assert.equal(rebased.invoiceRevision,true);
});

test('unified recovery never sends corrected commands through an old or ordinary server route',async t=>{
 const target=recoveryTargets(fixture())[0];
 const cmd=prepareDocumentRecovery(target,{record:null,committed:false},{date:validDate,notes:'recovery',amount:2600,discount:0,exchangeRate:8479/2600},[],actor);
 const calls:string[]=[];
 let supported=false;
 t.mock.method(globalThis,'fetch',async (url:string,options:RequestInit)=>{
  const path=new URL(url).pathname;calls.push(path);
  if(path.endsWith('/health'))return Response.json({features:{documentRecoveryV1:supported}});
  assert.equal(path,'/api/v1/documents/recover');
  const body=JSON.parse(String(options.body));
  assert.deepEqual(body.original,target.document);
  assert.deepEqual(body.command.changes,cmd.changes);
  return Response.json({commandId:cmd.id,changes:[{entity:'vouchers',id:voucherId,version:1,value:{...cmd.changes[0].value,voucherNumber:'RCT-00000001'}}]});
 });
 const remote=new LocalHttpSyncTransport('https://example.invalid','token','test');
 await assert.rejects(remote.push(cmd),/DOCUMENT_RECOVERY_SERVER_UPDATE_REQUIRED/);
 assert.deepEqual(calls,['/api/v1/health']);
 supported=true;
 assert.equal((await remote.push(cmd)).commandId,cmd.id);
 assert.deepEqual(calls,['/api/v1/health','/api/v1/health','/api/v1/documents/recover']);
});

test('recovery corrects a pending foreign receipt treasury from verified catalog, never creates ledger rows',()=>{
 const target=recoveryTargets(fixture())[0];
 const bank={entity:'treasuries' as const,id:'bank-new',key:recordKey('treasuries','bank-new'),version:3,value:{id:'bank-new',type:'digital_wallet',status:'active',accountCode:'CASH-1110',currency:'USD'}};
 const edit={date:validDate,notes:'recovery',amount:2600,discount:0,exchangeRate:8479/2600,treasuryId:bank.id};
 const cmd=prepareDocumentRecovery(target,{record:null,committed:false},edit,[bank],actor);
 assert.equal(cmd.id,target.command.id);
 assert.equal(cmd.changes.length,1);
 assert.equal(cmd.changes[0].value?.treasuryAccountCode,'CASH-1110');
 assert.equal(cmd.changes[0].value?.paymentMethod,'e_wallet');
 assert.throws(()=>prepareDocumentRecovery(target,{record:null,committed:false},edit,[{...bank,value:{...bank.value,currency:'ILS'}}],actor));
});
