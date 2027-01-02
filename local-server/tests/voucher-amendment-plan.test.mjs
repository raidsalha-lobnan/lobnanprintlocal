import test from 'node:test';
import assert from 'node:assert/strict';
import {planVoucherAmendment} from '../voucher-amendment-plan.mjs';
import {planVoucherTreasuryRevision} from '../voucher-treasury-revision.mjs';
import {validateJournal} from '../sync-domain.mjs';

const id='v-revision-test', date='2026-12-10',now='2027-01-02T12:00:00Z', actor='user-1';
const row=(value,version=3)=>({record_id:value.id,version,value});
const a=(code,type)=>row({id:code,code,name:code,type,balance:50000});
const line=(accountCode,debit,credit,partyId)=>({accountCode,accountName:accountCode,debit,credit,...(partyId?{counterpartyId:partyId}: {})});
function fixture(type='receipt',partyType=type==='receipt'?'customer':'supplier'){
 const isR=type==='receipt',sign=isR?1:-1,party=partyType==='supplier'?'2101':'1201';
 const v={id,type,partyType,partyId:'pt-1',partyName:'Party 1',voucherNumber:isR?'RCT-00043':'PAY-00043',
  date,amount:100,baseAmount:100,currency:'ILS',exchangeRate:1,discountAmount:0,
  accountCode:party,treasuryAccountCode:'CASH-1102',paymentMethod:'bank_transfer',description:'Original'};
 const tx={id:'tx-'+type+'-'+id,treasuryId:'bank',treasuryName:'Bank',
 date,referenceId:id,referenceType:type,voucherNumber:v.voucherNumber,
 currency:'ILS',type:isR?'deposit':'withdrawal',amount:100,baseAmount:100*sign,
 exchangeRate:1,balanceAfter:10000};
 const journal={id:'je-'+type+'-'+id,entryNumber:'J1',date,referenceId:id,referenceType:type,
 lines:isR?[line('1102',100,0),line(party,0,100,'pt-1')]:[line('1102',0,100),line(party,100,0,'pt-1')]};
 return {voucherRow:row(v),journalRows:[row(journal)],treasuryRows:[
  row({id:'bank',name:'Bank',accountCode:'CASH-1102',type:'bank_account',status:'active',currency:'ILS',balance:10000,currencyBalances:{ILS:10000},transactions:[tx]}),
  row({id:'cash',name:'Cash',accountCode:'CASH-1101',type:'cash_box',status:'active',balance:10000,currencyBalances:{ILS:10000},transactions:[]})],
  partyRows:[row({id:'pt-1',name:'Party 1',type:partyType,balance:isR?1000:-1000}),
   row({id:'pt-2',name:'Party 2',type:partyType,balance:isR?2000:-2000})],
  accountRows:[a('1101','asset'),a('1102','asset'),a('1201','asset'),a('2101','liability'),a('5299','expense'),a('4299','revenue')],
  request:{voucherId:id,expectedVersion:3,commandId:'vam-test-1',patch:{}},actor,now};
}
const plan=(f,patch)=>planVoucherAmendment({...f,request:{...f.request,patch}});
const checkJournals=p=>[...p.journalReversals,p.journalReplacement].forEach(validateJournal);

test('date correction for a receipt changes dates without changing final balances or input',()=>{
 const f=fixture(),before=structuredClone(f);
 const p=plan(f,{date:'2026-12-01'});
 assert.equal(p.kind,'financial');
 assert.deepEqual(p.affectedDates,['2026-12-01',date]);
 assert.equal(p.journalReversals[0].date,date);
 assert.equal(p.journalReplacement.date,'2026-12-01');
 assert.equal(p.treasuryReversals[0].date,date);
 assert.equal(p.treasuryReplacement.date,'2026-12-01');
 assert.deepEqual(p.partyDeltas,{'pt-1':0});
 assert.deepEqual(p.accountDeltas,{'1102':0,'1201':0});
 assert.deepEqual(p.treasuryDeltas,{bank:0});
 checkJournals(p);assert.deepEqual(f,before);
});
test('combined receipt edit corrects amount, discount, customer, date, bank and prose',()=>{
 const p=plan(fixture(),{date:'2026-12-01',amount:160,discountAmount:10,partyId:'pt-2',treasuryAccountCode:'CASH-1101',description:'Amended'});
 assert.equal(p.voucher.id,id);assert.equal(p.voucher.voucherNumber,'RCT-00043');
 assert.equal(p.voucher.description,'Amended');assert.equal(p.voucher.paymentMethod,'cash');
 assert.deepEqual(p.partyDeltas,{'pt-1':100,'pt-2':-170});
 assert.deepEqual(p.treasuryDeltas,{bank:-100,cash:160});
 assert.deepEqual(p.accountDeltas,{'1102':-100,'1201':-70,'1101':160,'5299':10});
 checkJournals(p);
});
test('supplier payment edits reverse debit and credit using supplier sign',()=>{
 const p=plan(fixture('payment'),{date:'2026-12-08',amount:160,discountAmount:10,partyId:'pt-2',treasuryAccountCode:'CASH-1101'});
 assert.equal(p.voucher.voucherNumber,'PAY-00043');
 assert.deepEqual(p.partyDeltas,{'pt-1':-100,'pt-2':170});
 assert.deepEqual(p.treasuryDeltas,{bank:100,cash:-160});
 assert.deepEqual(p.accountDeltas,{'1102':100,'2101':-70,'1101':-160,'4299':10});
 checkJournals(p);
});
test('customer payment uses receivable, not supplier payable',()=>{
 const p=plan(fixture('payment','customer'),{amount:120});
 assert.deepEqual(p.partyDeltas,{'pt-1':20});
 assert.deepEqual(p.accountDeltas,{'1102':-20,'1201':20});
 checkJournals(p);
});
test('previous treasury route is fully reversed on each original date',()=>{
 const f=fixture();
 const rev=planVoucherTreasuryRevision({...f,request:{voucherId:id,expectedVersion:3,commandId:'vtr-1',treasuryAccountCode:'CASH-1101'},actor,now});
 for(const ch of rev){
  if(ch.entity==='vouchers')f.voucherRow=row(ch.value,4);
  if(ch.entity==='journalEntries')f.journalRows.push(row(ch.value,1));
  if(ch.entity==='treasuries')f.treasuryRows=f.treasuryRows.map(r=>r.record_id===ch.id?row(ch.value,4):r);
  if(ch.entity==='accounts')f.accountRows=f.accountRows.map(r=>r.record_id===ch.id?row(ch.value,4):r);
 }
 f.request.expectedVersion=4;
 const p=plan(f,{date:'2026-12-01',amount:130});
 assert.equal(p.journalReversals.length,2);assert.equal(p.treasuryReversals.length,3);
 assert.deepEqual(p.affectedDates,['2026-12-01',date,'2027-01-02']);
 assert.deepEqual(p.treasuryDeltas,{bank:0,cash:30});
 assert.deepEqual(p.partyDeltas,{'pt-1':-30});
 checkJournals(p);
});
test('notes-only edit preserves all original financial fields byte-for-byte',()=>{
 const f=fixture();
 const p=plan(f,{description:'Correct note',paymentNotes:'Reference'});
 assert.equal(p.kind,'administrative');
 assert.deepEqual(p.voucher,{...f.voucherRow.value,description:'Correct note',paymentNotes:'Reference'});
 assert.deepEqual(p.journalReversals,[]);
});
test('stale version, impossible date and tampered money fail closed',()=>{
 const f=fixture();
 assert.throws(()=>planVoucherAmendment({...f,request:{...f.request,expectedVersion:2,patch:{amount:200}}}),/VERSION_OR_REQUEST_INVALID/);
 assert.throws(()=>plan(f,{date:'2026-02-30'}),/DATE_INVALID/);
 assert.throws(()=>plan(f,{amount:100.001}),/MONEY_INVALID/);
});
test('wrong party journal attribution and insufficient funds rejected',()=>{
 const f=fixture();f.journalRows[0].value.lines[1].counterpartyId='other';
 assert.throws(()=>plan(f,{amount:101}),/ORIGINAL_LEDGER_NOT_PROVEN/);
 assert.throws(()=>plan(fixture('payment'),{amount:99999}),/INSUFFICIENT_TREASURY_BALANCE/);
});
test('linked, reversed, FX and cheque documents require domain specific engines',()=>{
 for(const edit of [{referenceInvoiceId:'inv-1'},{status:'reversed'},{currency:'USD'},{paymentMethod:'cheque'}]){
  const f=fixture();Object.assign(f.voucherRow.value,edit);
  assert.throws(()=>plan(f,{amount:101}),/DOMAIN_REVISION_REQUIRED/);
 }
});
test('unrecognized patch cannot overwrite identity or computed balance',()=>{
 const f=fixture();
 assert.throws(()=>plan(f,{voucherNumber:'RCT-999'}),/FIELDS_INVALID/);
 assert.throws(()=>plan(f,{balance:0}),/FIELDS_INVALID/);
});

test('date-only supplier payment preserves all final ILS balances',()=>{
 const p=plan(fixture('payment'),{date:'2026-12-01'});
 assert.deepEqual(p.partyDeltas,{'pt-1':0});
 assert.deepEqual(p.accountDeltas,{'1102':0,'2101':0});
 assert.deepEqual(p.treasuryDeltas,{bank:0});
 assert.equal(p.journalReplacement.date,'2026-12-01');
 checkJournals(p);
});
test('ILS carrying fields must agree exactly and follow the revised amount',()=>{
 const f=fixture('payment');
 Object.assign(f.voucherRow.value,{cashBookAmount:100,payableReliefBase:100,fxRealizedAmount:0});
 const p=plan(f,{amount:140});
 assert.equal(p.voucher.cashBookAmount,140);assert.equal(p.voucher.payableReliefBase,140);
 f.voucherRow.value.cashBookAmount=101;
 assert.throws(()=>plan(f,{amount:140}),/OLD_VALUE_NOT_PROVEN/);
});
test('discount-only independent ILS correction preserves treasury amount',()=>{
 const p=plan(fixture('receipt'),{discountAmount:25});
 assert.deepEqual(p.treasuryDeltas,{bank:0});
 assert.deepEqual(p.partyDeltas,{'pt-1':-25});
 assert.deepEqual(p.accountDeltas,{'1102':0,'1201':-25,'5299':25});
 checkJournals(p);
});

test('per-date journal reversal cancels every original line, not just closing balance',()=>{
 const f=fixture();
 const rev=planVoucherTreasuryRevision({...f,request:{voucherId:id,expectedVersion:3,commandId:'vtr-period',treasuryAccountCode:'CASH-1101'},actor,now});
 for(const ch of rev){
  if(ch.entity==='vouchers')f.voucherRow=row(ch.value,4);
  if(ch.entity==='journalEntries')f.journalRows.push(row(ch.value,1));
  if(ch.entity==='treasuries')f.treasuryRows=f.treasuryRows.map(r=>r.record_id===ch.id?row(ch.value,4):r);
  if(ch.entity==='accounts')f.accountRows=f.accountRows.map(r=>r.record_id===ch.id?row(ch.value,4):r);
 }
 f.request.expectedVersion=4;
 const before=structuredClone(f);
 const p=plan(f,{date:'2026-12-01',amount:125,partyId:'pt-2'});
 const net=new Map();
 for(const journal of [...f.journalRows.map(r=>r.value),...p.journalReversals]){
  for(const line of journal.lines){
   const key=[journal.date,line.accountCode,line.counterpartyId||''].join('|');
   net.set(key,(net.get(key)||0)+Math.round((line.debit-line.credit)*100));
  }
 }
 assert.ok([...net.values()].every(n=>n===0));
 const treasuryNet=new Map();
 for(const tx of [...f.treasuryRows.flatMap(r=>r.value.transactions),...p.treasuryReversals]){
  const key=tx.treasuryId+'|'+tx.date;
  treasuryNet.set(key,(treasuryNet.get(key)||0)+Math.round(tx.baseAmount*100));
 }
 assert.ok([...treasuryNet.values()].every(n=>n===0));
 assert.deepEqual(f,before);
});
