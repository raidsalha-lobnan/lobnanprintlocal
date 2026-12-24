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
