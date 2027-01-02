import test from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {canonicalJson,sha256Hex} from '../src/sync-next/settingsPatch';
import {completeVoucherAmendmentReceipt,voucherAmendmentRequest,supportsStandaloneVoucherAmendment} from '../src/sync-next/voucherAmendmentIntent';
import {recordKey,type AppliedChange,type SyncCommand,type JsonObject} from '../src/sync-next/types';
import type {PaymentVoucher} from '../src/types';
import {recoveryKind} from '../src/sync-next/documentRecovery';
const old={id:'vch-test-1',type:'receipt',voucherNumber:'RCT-000001',partyId:'pt-1',partyType:'customer',partyName:'Customer',date:'2026-11-30',amount:100,baseAmount:100,currency:'ILS',exchangeRate:1,discountAmount:0,accountCode:'1201',treasuryAccountCode:'CASH-1101',paymentMethod:'cash',description:'original'} as const;
const id='vam-test-intent';
const patch={amount:125,date:'2026-12-01'};
const value={...old,_voucherAmendmentIntentV1:patch};
const change={entity:'vouchers' as const,id:old.id,value};
const event=(commandId:string,sequence:number,changes:AppliedChange[])=>({commandId,cursor:{seconds:0,nanoseconds:0,eventId:commandId,sequence},changes});
const receipt=async(cmd:SyncCommand):Promise<AppliedChange[]>=>{
 const request=voucherAmendmentRequest(cmd)!;
 const requestFingerprint=await sha256Hex(canonicalJson(request));
 return [
 {entity:'vouchers',id:old.id,version:3,value:{...old,...patch,voucherRevisionHistory:[{commandId:id,expectedVersion:2,requestFingerprint}]}},
 {entity:'journalEntries',id:'je-vam-post-'+id,version:1,value:{id:'je-vam-post-'+id,referenceId:old.id}},
 {entity:'treasuries',id:'t',version:4,value:{id:'t',transactions:[{id:'tx-vam-post-'+id,referenceId:old.id}]}}
 ];
};
test('durable local intent preserves confirmed voucher, prevents generic acknowledgement, and accepts only exact receipt',async()=>{
 const originalStorage=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
 const session=new Map([['lobnan_postgres_session_actor_id','actor'],['lobnan_postgres_user_session','test-local-session'],['lobnan_postgres_user_session_expires',String(Date.now()+60_000)],['lobnan_postgres_session_profile_v1',JSON.stringify({id:'actor',status:'active',fullName:'Test actor',roleId:'role-test'})]]);
 Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{getItem:(k:string)=>session.get(k)??null,removeItem:(k:string)=>session.delete(k)}});
 const local=new LocalSyncDb('vam-workspace','vam-'+crypto.randomUUID(),'actor');
 try{
  await local.applyEvent(event('seed',1,[{entity:'vouchers',id:old.id,version:2,value:old}]));
  const cmd=await local.enqueue([change],id);
  assert.equal(cmd.actorId,'actor');
  assert.deepEqual(voucherAmendmentRequest(cmd),{voucherId:old.id,commandId:id,expectedVersion:2,patch});
  const key=recordKey('vouchers',old.id);
  const before=(await local.listVisibleByKeys([{entity:'vouchers',id:old.id}]))[key];
  assert.deepEqual(before,{id:old.id,value:old,version:2,pending:true});
  await assert.rejects(local.enqueue([{...change,value:{...old,amount:500}}] ,'tamper-command'),/PENDING_LOCAL_CHANGES/);
  await assert.rejects(local.ack(id,[]),/REQUIRES_EXACT_SERVER_RECEIPT/);
  const proof=await receipt(cmd);
  assert.equal(await completeVoucherAmendmentReceipt(cmd,proof),true);
  assert.equal(await completeVoucherAmendmentReceipt(cmd,proof.slice(0,2)),false);
  await assert.rejects(local.ack(id,proof.slice(0,2),cmd),/RECEIPT_INCOMPLETE/);
  await local.applyEvent(event(id,2,proof));
  assert.equal((await local.pending()).length,1);
  assert.equal(await local.reconcileAlreadyConfirmed(id,[], 'SERVER_STATE_VERIFIED'),false);
  await local.ack(id,proof,cmd);
  assert.equal((await local.pending()).length,0);
  assert.equal((await local.listVisibleByKeys([{entity:'vouchers',id:old.id}]))[key]?.value?.amount,125);
 }finally{await local.close();if(originalStorage)Object.defineProperty(globalThis,'sessionStorage',originalStorage);else Reflect.deleteProperty(globalThis,'sessionStorage');}
});
test('specialized settlement and cheque gating remains conservative; recovery requires review',()=>{
 const v=old as unknown as PaymentVoucher;
 assert.equal(supportsStandaloneVoucherAmendment(v),true);
 assert.equal(supportsStandaloneVoucherAmendment({...v,currency:'USD',exchangeRate:3.5} as PaymentVoucher),true);
 assert.equal(supportsStandaloneVoucherAmendment({...v,referenceInvoiceId:'invoice'} as PaymentVoucher),true);
 for(const alternative of [{currency:'USD',exchangeRate:0},{relatedDocId:'invoice'},{subCustomerName:'child'},{paymentMethod:'cheque'},{status:'reversed'}])
  assert.equal(supportsStandaloneVoucherAmendment({...v,...alternative} as PaymentVoucher),false);
 const cmd={id,workspaceId:'w',actorId:'actor',changes:[{...change,expectedVersion:2}],createdAt:1,attempts:0,retryAt:0,status:'conflict'} as SyncCommand;
 assert.equal(recoveryKind({command:cmd,document:cmd.changes[0],restorable:true}),'review');
 assert.equal(voucherAmendmentRequest({...cmd,changes:[{...cmd.changes[0],value:{...value,_voucherAmendmentIntentV1:{balance:5}} as JsonObject}]}),null);
});

test('linked amendment acknowledgement additionally requires the committed source document',async()=>{
 const linked={...value,referenceInvoiceId:'invoice-1'};
 const cmd={id,workspaceId:'w',actorId:'actor',changes:[{...change,value:linked,expectedVersion:2}],createdAt:1,attempts:0,retryAt:0,status:'pending'} as SyncCommand;
 const proof=await receipt(cmd);
 assert.equal(await completeVoucherAmendmentReceipt(cmd,proof),false);
 assert.equal(await completeVoucherAmendmentReceipt(cmd,[...proof,{entity:'invoices',id:'invoice-1',version:4,value:{id:'invoice-1',paidAmount:125}}]),true);
});
