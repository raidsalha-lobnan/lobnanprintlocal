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

import {buildVoucherAmendmentChanges,amendmentRequestFingerprint} from '../voucher-amendment-changes.mjs';
function commitFixture(f,patch){
 const request={...f.request,patch};
 const command=buildVoucherAmendmentChanges({...f,request},'test-workspace');
 for(const c of command.changes){
  const value=JSON.parse(JSON.stringify(c.value));
  if(c.entity==='vouchers')f.voucherRow=row(value,c.expectedVersion+1);
  if(c.entity==='journalEntries')f.journalRows.push(row(value,1));
  const key={treasuries:'treasuryRows',parties:'partyRows',accounts:'accountRows'}[c.entity];
  if(key)f[key]=f[key].map(r=>r.record_id===c.id?row(value,c.expectedVersion+1):r);
 }
 f.request.expectedVersion=f.voucherRow.version;
 f.request.commandId+='-next';
 return command;
}
test('materialized date correction retains unrelated treasury history and does not change balances',()=>{
 const f=fixture();
 const unrelated={id:'unrelated',referenceId:'other',referenceType:'voucher_treasury_correction',type:'deposit',currency:'ILS',amount:10,baseAmount:10};
 f.treasuryRows[0].value.transactions.push(unrelated);
 const before=structuredClone(f);
 const cmd=commitFixture(f,{date:'2026-12-01'});
 assert.equal(cmd.changes.filter(c=>c.entity==='parties'||c.entity==='accounts').length,0);
 assert.deepEqual(f.treasuryRows[0].value.transactions.slice(-2),before.treasuryRows[0].value.transactions);
 assert.equal(f.treasuryRows[0].value.balance,10000);
 assert.equal(f.voucherRow.value.voucherRevisionHistory[0].before.date,date);
 assert.equal(f.voucherRow.value.voucherRevisionHistory[0].after.date,'2026-12-01');
});
test('repeat financial amendment cancels only last effective replacement and keeps entire original chain',()=>{
 const f=fixture();
 commitFixture(f,{date:'2026-12-01',amount:160,discountAmount:10,partyId:'pt-2',treasuryAccountCode:'CASH-1101'});
 const first=structuredClone(f);
 const cmd=commitFixture(f,{date:'2026-12-02',amount:120,discountAmount:5,partyId:'pt-1',treasuryAccountCode:'CASH-1102'});
 assert.equal(cmd.changes.filter(c=>c.entity==='journalEntries').length,2);
 assert.equal(f.voucherRow.value.voucherRevisionHistory.length,2);
 assert.deepEqual(f.journalRows.slice(0,first.journalRows.length),first.journalRows);
 assert.equal(f.partyRows[0].value.balance,975);
 assert.equal(f.partyRows[1].value.balance,2000);
 assert.equal(f.treasuryRows[0].value.balance,10020);
 assert.equal(f.treasuryRows[1].value.balance,10000);
 const total=new Map();
 for(const j of f.journalRows)for(const l of j.value.lines){
  const key=[j.value.date,l.accountCode,l.counterpartyId||''].join('|');
  total.set(key,(total.get(key)||0)+Math.round((l.debit-l.credit)*100));
 }
 assert.deepEqual([...total].filter(([,v])=>v!==0).sort(),[
  ['2026-12-02|1102|',12000],['2026-12-02|1201|pt-1',-12500],['2026-12-02|5299|',500]
 ]);
});
test('a third amendment cannot proceed on missing or altered compensation evidence',()=>{
 const f=fixture();commitFixture(f,{amount:130});commitFixture(f,{amount:150});
 const copy=structuredClone(f);copy.journalRows.splice(1,1);
 assert.throws(()=>plan(copy,{amount:170}),/HISTORY_JOURNAL_MISSING/);
 f.treasuryRows[0].value.transactions.find(t=>t.originalTransactionId).baseAmount=1;
 assert.throws(()=>plan(f,{amount:170}),/HISTORY_REVERSAL_NOT_PROVEN/);
});
test('request fingerprint is order independent and changes with requested amount',()=>{
 const f=fixture();
 const a={...f.request,patch:{amount:120,date:'2026-12-03'}};
 const b={...f.request,patch:{date:'2026-12-03',amount:120}};
 assert.equal(amendmentRequestFingerprint(a),amendmentRequestFingerprint(b));
 assert.notEqual(amendmentRequestFingerprint(a),amendmentRequestFingerprint({...a,patch:{...a.patch,amount:121}}));
});

import {amendPostedVoucher} from '../voucher-amendment-transaction.mjs';
test('transaction locks workspace, emits exact versioned changes, retries same receipt, rejects altered retry',async()=>{
 const f=fixture(),queries=[];
 let receipt;
 const access={profile:{id:actor},can:()=>true,canRead:()=>true};
 const client={query:async(sql,params)=>{
  queries.push(sql);
  if(sql.includes('FROM sync_commands'))return {rows:receipt&&params[1]===receipt.commandId?[{actor_id:actor,receipt}]:[]};
  if(sql.includes("entity='vouchers'"))return {rows:[f.voucherRow]};
  for(const [entity,key] of Object.entries({treasuries:'treasuryRows',journalEntries:'journalRows',parties:'partyRows',accounts:'accountRows'}))
   if(sql.includes("entity='"+entity+"'"))return {rows:f[key]};
  return {rows:[]};
 }};
 let writes=0;
 const service={withTx:async fn=>fn(client),pushInTx:async(...args)=>{
  writes++;
  const cmd=args[1],scope=args.at(-1);
  assert.equal(args[3],client);
  assert.equal(scope.commandId,cmd.id);
  assert.deepEqual(scope.changes,cmd.changes);
  receipt={commandId:cmd.id,changes:cmd.changes.map(c=>({...c,version:c.expectedVersion+1}))};
  return receipt;
 }};
 const req={...f.request,patch:{date:'2026-12-01',amount:125}};
 const first=await amendPostedVoucher(service,'test-workspace',req,actor,access);
 assert.ok(queries[1].includes('FOR UPDATE'));
 assert.deepEqual(await amendPostedVoucher(service,'test-workspace',req,actor,access),first);
 assert.equal(writes,1);
 await assert.rejects(amendPostedVoucher(service,'test-workspace',{...req,patch:{amount:126}},actor,access),/IDEMPOTENCY_KEY_REUSED/);
 await assert.rejects(amendPostedVoucher(service,'test-workspace',{...req,commandId:'vam-stale',expectedVersion:2},actor,access),/VERSION_CONFLICT/);
 await assert.rejects(amendPostedVoucher(service,'test-workspace',req,'different-user',access),/PERMISSION_DENIED/);
 assert.equal(writes,1);
});
test('discount cannot exceed verifiable supplier debt after old disbursement is undone',()=>{
 const f=fixture('payment');f.partyRows[0].value.balance=-10;
 assert.throws(()=>plan(f,{amount:110,discountAmount:1}),/DISCOUNT_EXCEEDS_PAYABLE/);
});

import {planStandaloneVoucherReversal} from '../standalone-voucher-reversal.mjs';
for(const type of ['receipt','payment']){
 test('amended '+type+' reversal cancels last amount and discount only, after two treasury changes',()=>{
  const f=fixture(type);
  commitFixture(f,{amount:160,discountAmount:10,partyId:'pt-2',treasuryAccountCode:'CASH-1101'});
  commitFixture(f,{amount:120,discountAmount:5,partyId:'pt-1',treasuryAccountCode:'CASH-1102'});
  const before=structuredClone(f),input={...f,partyRow:f.partyRows[0],actorId:actor,reason:'verified cancellation',expectedVersion:f.voucherRow.version};
  const plan=planStandaloneVoucherReversal(input);
  const v=plan.changes.find(c=>c.entity==='vouchers').value;
  assert.equal(v.status,'reversed');assert.deepEqual(v.voucherRevisionHistory,f.voucherRow.value.voucherRevisionHistory);
  const treasury=plan.changes.find(c=>c.entity==='treasuries').value;
  assert.equal(treasury.balance,type==='receipt'?9900:10100);
  assert.equal(treasury.transactions[0].originalTransactionId,'tx-vam-post-vam-test-1-next');
  assert.equal(plan.changes.find(c=>c.entity==='parties').value.balance,type==='receipt'?1100:-1100);
  assert.equal(plan.changes.find(c=>c.entity==='accounts'&&c.value.code===(type==='receipt'?'5299':'4299')).value.balance,50000);
  const reversal=plan.changes.find(c=>c.entity==='journalEntries').value;
  assert.equal(reversal.reversesJournalId,'je-vam-post-vam-test-1-next');
  validateJournal(reversal);assert.deepEqual(f,before);
  const broken=structuredClone(input);broken.journalRows.pop();
  assert.throws(()=>planStandaloneVoucherReversal(broken),/HISTORY_JOURNAL_MISSING/);
 });
}
