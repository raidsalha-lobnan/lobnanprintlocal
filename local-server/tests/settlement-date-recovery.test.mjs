import test from 'node:test';
import assert from 'node:assert/strict';
import {recoverSettlementDate} from '../settlement-date-recovery.mjs';
import {fingerprint} from '../sync-domain.mjs';
import {isValidVoucherDate} from '../settlement-date.mjs';

const workspace='test',actor='operator',date='2026-12-24';
const voucher={id:'vch-test',voucherNumber:'AUTO-RECEIPT',type:'receipt',date,
 partyId:'client',partyName:'Customer',partyType:'customer',currency:'USD',currencySymbol:'$',
 amount:2600,baseAmount:8479,exchangeRate:8479/2600,paymentMethod:'bank_transfer',
 accountCode:'1201',treasuryAccountCode:'CASH-1102'};
const command={id:'receipt-post-test',workspaceId:workspace,changes:[{entity:'vouchers',id:voucher.id,expectedVersion:0,value:voucher}]};
const access={profile:{id:actor,roleId:'cashier'},canChange:()=>true,can:()=>true,canRead:()=>true};
const body={originalDate:'',command};
const setup=(options={})=>{
 const queries=[],posts=[];
 const client={query:async(sql,args)=>{
  queries.push(sql);
  if(/FROM sync_commands WHERE/.test(sql))return {rows:options.prior?[options.prior]:[]};
  if(/FROM sync_records WHERE workspace=\$1 AND entity=\$2/.test(sql))return {rows:[]}; // permission lookup
  if(/jsonb_array_elements/.test(sql))return {rows:options.effect?[{}]:[]};
  if(/FROM sync_events/.test(sql))return {rows:options.event?[{}]:[]};
  if(/record_id<>/.test(sql))return {rows:options.match?[{}]:[]};
  return {rows:[]};
 }};
 const service={withTx:fn=>fn(client),pushInTx:async(w,cmd,who,conn)=>{
  assert.equal(conn,client);assert.equal(w,workspace);assert.equal(who,actor);
  posts.push(cmd);
  return {commandId:cmd.id,changes:[]};
 }};
 return {service,queries,posts};
};
test('calendar date validator rejects impossible dates (including empty input)',()=>{
 for(const v of ['',null,'2026-02-29','2026-04-31','0000-01-01'])assert.equal(isValidVoucherDate(v),false);
 assert.equal(isValidVoucherDate(date),true);
});
test('correction proof locks workspace first and posts through original transaction with identical IDs',async()=>{
 const {service,queries,posts}=setup();
 await recoverSettlementDate(service,workspace,body,actor,access);
 assert.match(queries[1],/FOR UPDATE/);
 assert.ok(queries.some(q=>q.includes('jsonb_array_elements')));
 assert.ok(queries.some(q=>q.includes('sync_events')));
 assert.deepEqual(posts,[command]);
});
for(const [name,options] of Object.entries({orphanJournalOrTreasury:{effect:true},orphanEvent:{event:true},similarOtherVoucher:{match:true}})){
 test(name+' fails closed without invoking financial posting',async()=>{
  const {service,posts}=setup(options);
  await assert.rejects(recoverSettlementDate(service,workspace,body,actor,access),/SETTLEMENT_DATE_CORRECTION_PRIOR_EFFECT/);
  assert.deepEqual(posts,[]);
 });
}
test('an exact committed replay is returned; wrong owner or changed date cannot post again',async()=>{
 const {service,posts,queries}=setup({prior:{fingerprint:fingerprint(command),actor_id:actor}});
 await recoverSettlementDate(service,workspace,body,actor,access);
 assert.equal(posts.length,1);
 assert.equal(queries.some(q=>q.includes('jsonb_array_elements')),false);
 const wrong={...body,command:{...command,changes:[{...command.changes[0],value:{...voucher,date:'2026-12-23'}}]}};
 await assert.rejects(recoverSettlementDate(service,workspace,wrong,actor,access),/IDEMPOTENCY_KEY_REUSED/);
 const foreign=setup({prior:{fingerprint:fingerprint(command),actor_id:'another'}});
 await assert.rejects(recoverSettlementDate(foreign.service,workspace,body,actor,access),/COMMAND_OWNER_MISMATCH/);
 assert.deepEqual(foreign.posts,[]);
});
test('invalid dates, linked financial requests, and permissions cannot use recovery route',async()=>{
 const {service,posts}=setup();
 await assert.rejects(recoverSettlementDate(service,workspace,{...body,originalDate:date},actor,access),/SETTLEMENT_DATE_CORRECTION_INVALID/);
 await assert.rejects(recoverSettlementDate(service,workspace,{...body,command:{...command,changes:[{...command.changes[0],value:{...voucher,referenceInvoiceId:'invoice'}}]}},actor,access),/SETTLEMENT_DATE_CORRECTION_INVALID/);
 await assert.rejects(recoverSettlementDate(service,workspace,body,actor,{...access,canChange:()=>false}),/ENTITY_PERMISSION_DENIED/);
 assert.deepEqual(posts,[]);
});
