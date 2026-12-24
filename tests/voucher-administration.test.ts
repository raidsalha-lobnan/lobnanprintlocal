import test from 'node:test';
import assert from 'node:assert/strict';
import {receiptAdministrativePatch,applyVoucherAdministrativePatch} from '../src/utils/voucherAdministration';
import type {PaymentVoucher} from '../src/types';
import type {EditableReceipt} from '../src/utils/receiptAmendment';
const old={id:'vch-34',type:'receipt',voucherNumber:'RCT-00000034',partyId:'CUST-0026',partyName:'Customer',date:'2026-11-30',amount:2600,baseAmount:8479,currency:'USD',exchangeRate:3.261153846153846,discountAmount:0,accountCode:'1201',treasuryAccountCode:'CASH-1106',paymentMethod:'e_wallet',description:'old',treasuryRevisionHistory:[{id:'original'}]} as const;
const v=old as unknown as PaymentVoucher;
const draft={partyId:old.partyId,date:old.date,amount:old.amount,currency:old.currency,exchangeRate:old.exchangeRate,discountAmount:0,paymentMethod:old.paymentMethod,treasuryAccountCode:old.treasuryAccountCode,description:'new'} as EditableReceipt;
test('historically corrected foreign-currency receipt note preserves every financial field',()=>{
 const patch=receiptAdministrativePatch(v,draft);
 assert.deepEqual(patch,{description:'new'});
 assert.deepEqual(applyVoucherAdministrativePatch(v,patch!),{...old,description:'new'});
 for(const changed of [{amount:2601},{exchangeRate:3.26},{discountAmount:1},{date:'2026-12-01'},{treasuryAccountCode:'CASH-1101'},{partyId:'other'},{paymentMethod:'cash'},{transferReference:'new ref'}])
  assert.equal(receiptAdministrativePatch(v,{...draft,...changed} as EditableReceipt),null);
 assert.throws(()=>applyVoucherAdministrativePatch(v,{amount:1} as any));
 assert.throws(()=>applyVoucherAdministrativePatch({...v,status:'reversed'},{description:'new'}));
});

import 'fake-indexeddb/auto';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {UnifiedRepository} from '../src/sync-next/repository';
import {BusinessCommandBus} from '../src/business/businessCommandBus';
import {CentralBusinessOperations} from '../src/business/centralBusinessOperations';
import {prepareDocumentRecovery,recoveryKind} from '../src/sync-next/documentRecovery';
test('administration saves exactly one durable voucher with no network dependency',async()=>{
 const workspace='vadmin-'+crypto.randomUUID(),local=new LocalSyncDb(workspace,'vadmin-'+crypto.randomUUID());
 let syncs=0;
 const repo=new UnifiedRepository(local,{requestSync:()=>syncs++} as any);
 const operations=new CentralBusinessOperations(workspace,{} as any,new BusinessCommandBus(repo,()=>true),repo);
 try{
  await local.applyEvent({commandId:'seed',cursor:{seconds:0,nanoseconds:0,eventId:'seed',sequence:1},changes:[{entity:'vouchers',id:v.id,version:2,value:old as any}]});
  const saved=await operations.queueVoucherAdministration(v,{description:'new'});
  assert.equal(saved.description,'new');assert.equal(syncs,1);
  const [cmd]=await local.pending();
  assert.ok(cmd.id.startsWith('voucher-admin-'));
  assert.deepEqual(cmd.changes,[{entity:'vouchers',id:v.id,expectedVersion:2,value:{...old,description:'new'}}]);
  await assert.rejects(operations.queueVoucherAdministration(v,{description:'stale'}));
  assert.equal((await local.pending()).length,1);
 }finally{await local.close();}
});
test('recovery edits only notes from the authoritative version, not stale money',()=>{
 const document={entity:'vouchers' as const,id:v.id,expectedVersion:2,value:{...old,description:'local'} as any};
 const command={id:'voucher-admin-test',workspaceId:'w',actorId:'actor',changes:[document],createdAt:1,attempts:1,retryAt:0,status:'conflict' as const};
 const target={command,document,restorable:true};
 const latest={...old,amount:2700,baseAmount:8805,description:'server'};
 const inspection={record:{entity:'vouchers' as const,id:v.id,version:3,value:latest as any},committed:false};
 assert.equal(recoveryKind(target),'administration');
 const recovered=prepareDocumentRecovery(target,inspection,{date:old.date,notes:'new note'},[],'actor');
 assert.deepEqual(recovered.changes,[{...document,expectedVersion:3,value:{...latest,description:'new note'}}]);
 assert.throws(()=>prepareDocumentRecovery(target,inspection,{date:old.date,notes:'new',amount:1},[],'actor'));
 assert.throws(()=>prepareDocumentRecovery(target,{...inspection,committed:true},{date:old.date,notes:'new'},[],'actor'));
});
