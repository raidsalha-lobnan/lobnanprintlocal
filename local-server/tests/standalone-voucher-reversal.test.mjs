import test from 'node:test';
import assert from 'node:assert/strict';
import {planStandaloneVoucherReversal,voucherReversalCommandId} from '../standalone-voucher-reversal.mjs';

const receipt={id:'vch-001',voucherNumber:'RCT-00000001',type:'receipt',
 date:'2026-12-13',partyId:'party-1',partyName:'Client',partyType:'customer',
 amount:40,baseAmount:40,currency:'ILS',exchangeRate:1,paymentMethod:'cash',
 treasuryAccountCode:'CASH-1101',accountCode:'1201',description:'Receipt'};
const row=(record_id,value,version=1)=>({record_id,version,value});
const journal=(v)=>row('je-'+v.type+'-'+v.id,{
 id:'je-'+v.type+'-'+v.id,referenceId:v.id,referenceType:v.type,
 lines:v.type==='receipt'?
  [{accountCode:'1101',debit:40,credit:0},{accountCode:'1201',debit:0,credit:40}]:
  [{accountCode:'2101',debit:40,credit:0},{accountCode:'1101',debit:0,credit:40}]
});
const treasury=(v)=>row('cash1',{id:'cash1',name:'Cash',
 accountCode:'CASH-1101',type:'cash_box',status:'active',balance:100,
 currencyBalances:{ILS:100},transactions:[{
 id:'tx-'+v.type+'-'+v.id,referenceId:v.id,referenceType:v.type,
 type:v.type==='receipt'?'deposit':'withdrawal',currency:'ILS',
 amount:40,baseAmount:v.type==='receipt'?40:-40
 }]},3);
const party=row('party-1',{id:'party-1',name:'Client',
 type:'customer',balance:60},2);
const accounts=[
 row('cash-acc',{id:'cash-acc',code:'1101',type:'asset',balance:100},7),
 row('ar-acc',{id:'ar-acc',code:'1201',type:'asset',balance:60},9)
];
const prepare=(v=receipt,overrides={})=>({
 voucherRow:row(v.id,v,3),journalRows:[journal(v)],
 treasuryRows:[treasury(v)],partyRow:party,accountRows:accounts,
 actorId:'staff-1',reason:'Confirmed accounting reversal',
 now:'2026-12-13T12:00:00.000Z',expectedVersion:3,
 ...overrides
});
test('reverses a standalone customer receipt without deleting original financial evidence',()=>{
 const original=prepare();const before=structuredClone(original);
 const result=planStandaloneVoucherReversal(original);
 assert.equal(result.id,voucherReversalCommandId(receipt.id));
 assert.equal(result.changes.length,6);
 const get=entity=>result.changes.filter(x=>x.entity===entity);
 assert.equal(get('vouchers')[0].value.status,'reversed');
 assert.equal(get('vouchers')[0].value.voucherNumber,receipt.voucherNumber);
 assert.equal(get('vouchers')[0].expectedVersion,3);
 assert.equal(get('journalEntries').length,1);
 assert.deepEqual(get('journalEntries')[0].value.lines.map(l=>[l.accountCode,l.debit,l.credit]),
  [['1101',0,40],['1201',40,0]]);
 assert.equal(get('parties')[0].value.balance,100);
 assert.equal(get('treasuries')[0].value.balance,60);
 assert.equal(get('treasuries')[0].value.currencyBalances.ILS,60);
 assert.equal(get('treasuries')[0].value.transactions.length,2);
 assert.equal(get('accounts').find(c=>c.value.code==='1101').value.balance,60);
 assert.equal(get('accounts').find(c=>c.value.code==='1201').value.balance,100);
 assert.deepEqual(original,before,'pure plan cannot mutate original PostgreSQL rows');
});
test('supplier disbursement reversal restores cash and payable exactly',()=>{
 const v={...receipt,type:'payment',voucherNumber:'PAY-00000001',
   partyType:'supplier',accountCode:'2101'};
 const data=prepare(v,{partyRow:row('party-1',{id:'party-1',name:'Client',
   type:'supplier',balance:-60},2),
   accountRows:[accounts[0],row('ap-acc',{id:'ap-acc',code:'2101',type:'liability',balance:60},4)]});
 const result=planStandaloneVoucherReversal(data),get=entity=>result.changes.filter(x=>x.entity===entity);
 assert.equal(get('parties')[0].value.balance,-100);
 assert.equal(get('treasuries')[0].value.balance,140);
 assert.equal(get('accounts').find(c=>c.value.code==='1101').value.balance,140);
 assert.equal(get('accounts').find(c=>c.value.code==='2101').value.balance,100);
});
test('linked, discounted, FX, pre-reversed and evidence-missing vouchers need manual review',()=>{
 for(const v of [
   {...receipt,referenceInvoiceId:'inv-1'},
   {...receipt,subCustomerId:'sub1'},
   {...receipt,discountAmount:10},
   {...receipt,currency:'USD',exchangeRate:3.5},
   {...receipt,status:'reversed'},
   {...receipt,relatedDocId:'order1'},
   {...receipt,workshopOrderId:'job-1',workshopAdvanceVersion:1},
   {...receipt,paymentMethod:'cheque'},
   {...receipt,fxLinkedReceiptVersion:1}
 ])assert.throws(()=>planStandaloneVoucherReversal(prepare(v)),/(?:VOUCHER_|LINKED_RECEIPT_)/);
 assert.throws(()=>planStandaloneVoucherReversal(prepare(receipt,
   {journalRows:[]})),/VOUCHER_REVERSAL_JOURNAL/);
 assert.throws(()=>planStandaloneVoucherReversal(prepare(receipt,
   {treasuryRows:[]})),/VOUCHER_REVERSAL_TREASURY/);
 assert.throws(()=>planStandaloneVoucherReversal(prepare(receipt,
   {expectedVersion:5})),/VOUCHER_REVERSAL_VERSION/);
 assert.throws(()=>planStandaloneVoucherReversal(prepare(receipt,
   {reason:'hi'})),/VOUCHER_REVERSAL_AUDIT/);
});

test('workshop receipt reversal requires separate server-verified provenance',()=>{
 const tagged={...receipt,workshopOrderId:'job-workshop-1',
   workshopAdvanceVersion:1};
 assert.throws(()=>planStandaloneVoucherReversal(prepare(tagged)),
  /VOUCHER_REVERSAL_SPECIAL_SETTLEMENT_REVIEW_REQUIRED/);
 const plan=planStandaloneVoucherReversal({
  ...prepare(tagged),verifiedWorkshopAdvance:true
 });
 assert.equal(plan.changes.find(c=>c.entity==='vouchers').value.status,'reversed');
 assert.equal(plan.changes.filter(c=>c.entity==='journalEntries').length,1);
 assert.equal(plan.changes.filter(c=>c.entity==='treasuries').length,1);
});
