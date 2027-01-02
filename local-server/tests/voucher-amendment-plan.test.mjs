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
test('unproven linked and foreign baselines, reversed and cheque documents fail closed',()=>{
 for(const [edit,message] of [[{referenceInvoiceId:'inv-1'},/LINKED_SETTLEMENT_BASELINE_REVIEW/],[{status:'reversed'},/DOMAIN_REVISION_REQUIRED/],[{currency:'USD'},/TARGET_INVALID/],[{paymentMethod:'cheque'},/CHEQUE_CLEARANCE_REVIEW_REQUIRED/]]){
  const f=fixture();Object.assign(f.voucherRow.value,edit);
  assert.throws(()=>plan(f,{amount:101}),message);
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
  if(key){if(c.expectedVersion===0)f[key].push({record_id:c.id,version:1,value});
   else f[key]=f[key].map(r=>r.record_id===c.id?row(value,c.expectedVersion+1):r);}
  if(f.linkedContext&&['invoices','purchases'].includes(c.entity))f.linkedContext.documentRow=row(value,c.expectedVersion+1);
 }
 if(f.linkedContext){f.linkedContext.voucherRows=f.linkedContext.voucherRows.map(r=>r.record_id===f.voucherRow.record_id?f.voucherRow:r);
  f.linkedContext.journalRows=[...f.linkedContext.journalRows.filter(r=>r.value.referenceId!==id),...f.journalRows];}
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

function linkedFXFixture(type='receipt',currency='USD'){
 const f=fixture(type),receipt=type==='receipt',fx=currency!=='ILS',rate=fx?4:1,historical=fx?3.5:1;
 const v=f.voucherRow.value,t=f.treasuryRows[0].value,j=f.journalRows[0].value,tx=t.transactions[0],sourceId='doc-linked';
 const base=100*rate,relief=100*historical,book=receipt?base:fx?300:100,gain=receipt?book-relief:relief-book;
 Object.assign(v,{currency,exchangeRate:rate,baseAmount:base,...(receipt?{referenceInvoiceId:sourceId,...(fx?{receivableReliefBase:relief,fxRealizedAmount:gain,fxLinkedReceiptVersion:1}:{})}:{relatedDocId:sourceId,relatedDocType:'purchase_settlement',fxLinkedPaymentVersion:1,cashBookAmount:book,payableReliefBase:relief,fxRealizedAmount:gain})});
 Object.assign(tx,{currency,exchangeRate:rate,baseAmount:(receipt?1:-1)*book});
 j.lines=receipt?[line('1102',book,0),line('1201',0,relief,'pt-1')]:[line('1102',0,book),line('2101',relief,0,'pt-1')];
 if(gain)j.lines.push(line('4198',0,gain));
 if(fx){t.currency=currency;t.currencyBalances={ILS:0,USD:receipt?100:100};t.balance=book;
  if(!receipt)t.transactions.push({id:'fx-opening',type:'deposit',currency,amount:200,baseAmount:600,exchangeRate:3,referenceId:'opening'});
 }
 const d={id:sourceId,isOfficial:true,isAccountingPosted:true,postedAt:now,date:'2026-12-01',currency,exchangeRate:historical,
  ...(receipt?{customerId:'pt-1',remainingAmount:100,baseRemainingAmount:100*historical,receiptVoucherTotalBase:relief,cashPaidAmount:0,bankPaidAmount:0}:{supplierId:'pt-1',paymentVoucherTotalBase:relief}),
  totalAmount:200,baseTotalAmount:200*historical,paidAmount:100,basePaidAmount:relief,status:'partial',paymentMethod:'credit'};
 const src={id:'je-doc',entryNumber:'J-DOC',referenceId:sourceId,referenceType:receipt?'pos_invoice':'purchase',date:d.date,
  lines:receipt?[line('1201',200*historical,0,'pt-1'),line('4101',0,200*historical)]:[line('1301',200*historical,0),line('2101',0,200*historical,'pt-1')]};
 f.linkedContext={documentRow:row(d),voucherRows:[f.voucherRow],journalRows:[row(src),...f.journalRows],hasReturns:false};
 if(gain)f.accountRows.push(row({id:'fx-gain',code:'4198',name:'أرباح فروق العملة',type:'revenue',balance:gain}));
 return f;
}
test('linked ILS receipt: invoice settlement amount, treasury and AR move together',()=>{
 const f=linkedFXFixture('receipt','ILS'),cmd=commitFixture(f,{amount:130,treasuryAccountCode:'CASH-1101'});
 const invoice=cmd.changes.find(c=>c.entity==='invoices').value;
 assert.equal(invoice.paidAmount,130);assert.equal(invoice.remainingAmount,70);
 assert.equal(invoice.receiptVoucherTotalBase,130);assert.equal(invoice.paymentStatus,'partially_paid_cash');
 assert.equal(f.partyRows[0].value.balance,970);assert.equal(f.treasuryRows[0].value.balance,9900);assert.equal(f.treasuryRows[1].value.balance,10130);
});
test('linked USD receipt: spot proceeds, historical AR and realized FX remain distinct across repeat and cancellation',()=>{
 const f=linkedFXFixture(),first=commitFixture(f,{amount:120,exchangeRate:3.8});
 assert.equal(f.voucherRow.value.baseAmount,456);assert.equal(f.voucherRow.value.receivableReliefBase,420);assert.equal(f.voucherRow.value.fxRealizedAmount,36);
 assert.equal(f.treasuryRows[0].value.balance,456);assert.equal(f.treasuryRows[0].value.currencyBalances.USD,120);
 assert.equal(f.linkedContext.documentRow.value.baseRemainingAmount,280);
 const second=commitFixture(f,{amount:80,exchangeRate:3.5});
 assert.equal(f.voucherRow.value.fxRealizedAmount,0);assert.equal(f.linkedContext.documentRow.value.baseRemainingAmount,420);
 assert.equal(f.voucherRow.value.voucherRevisionHistory.length,2);
 const rev=planStandaloneVoucherReversal({...f,partyRow:f.partyRows[0],actorId:actor,reason:'verified cancellation',expectedVersion:f.voucherRow.version});
 assert.equal(rev.changes.find(c=>c.entity==='invoices').value.paidAmount,0);
 assert.equal(rev.changes.find(c=>c.entity==='treasuries').value.currencyBalances.USD,0);
 assert.equal(rev.changes.find(c=>c.entity==='treasuries').value.balance,0);
});
test('linked USD supplier payment: restored issue uses weighted carrying cost, not current spot',()=>{
 const f=linkedFXFixture('payment');
 const cmd=commitFixture(f,{amount:120,exchangeRate:3.7});
 assert.equal(f.voucherRow.value.baseAmount,444);assert.equal(f.voucherRow.value.cashBookAmount,360);
 assert.equal(f.voucherRow.value.payableReliefBase,420);assert.equal(f.voucherRow.value.fxRealizedAmount,60);
 assert.equal(f.treasuryRows[0].value.balance,240);assert.equal(f.treasuryRows[0].value.currencyBalances.USD,80);
 assert.equal(cmd.changes.find(c=>c.entity==='purchases').value.basePaidAmount,420);
 const rev=planStandaloneVoucherReversal({...f,partyRow:f.partyRows[0],actorId:actor,reason:'verified cancellation',expectedVersion:f.voucherRow.version});
 assert.equal(rev.changes.find(c=>c.entity==='purchases').value.basePaidAmount,0);
 assert.equal(rev.changes.find(c=>c.entity==='treasuries').value.balance,600);
});
test('linked settlement rejects unverifiable balances, returns, party/currency changes and excess allocation',()=>{
 const f=linkedFXFixture();
 for(const patch of [{amount:201},{partyId:'pt-2'},{currency:'ILS',exchangeRate:1,treasuryAccountCode:'CASH-1101'},{date:'2026-11-01'}])assert.throws(()=>plan(f,patch),/LINKED_SETTLEMENT_BASELINE_REVIEW/);
 for(const mutate of [x=>x.linkedContext.hasReturns=true,x=>x.linkedContext.documentRow.value.receiptVoucherTotalBase=999,x=>x.linkedContext.journalRows[0].value.lines[0].debit=600]){
  const copy=structuredClone(f);mutate(copy);assert.throws(()=>plan(copy,{amount:120}));
 }
});
test('standalone USD receipt conversion to native ILS retains exactly compensated currency history',()=>{
 const f=linkedFXFixture(),v=f.voucherRow.value;
 delete v.referenceInvoiceId;delete v.fxLinkedReceiptVersion;delete v.receivableReliefBase;delete v.fxRealizedAmount;f.linkedContext=null;
 f.journalRows[0].value.lines=[line('1102',400,0),line('1201',0,400,'pt-1')];
 const cmd=commitFixture(f,{amount:380,currency:'ILS',exchangeRate:1,treasuryAccountCode:'CASH-1101'});
 assert.equal(f.treasuryRows[0].value.balance,0);assert.equal(f.treasuryRows[0].value.currencyBalances.USD,0);
 assert.equal(f.treasuryRows[1].value.balance,10380);assert.equal(f.voucherRow.value.baseAmount,380);
 assert.equal(cmd.changes.find(c=>c.entity==='parties').value.balance,1020);
});

test('direct cleared cheque correction requires unique proof and preserves cheque identity and route',()=>{
 const f=fixture();
 Object.assign(f.voucherRow.value,{paymentMethod:'cheque',chequeNumber:'C-42',chequeBank:'Bank',chequeDueDate:'2026-12-09',paymentNotes:'bank settlement original'});
 const patch={amount:125,chequeCorrectionReference:'bank ledger correction 473'};
 assert.throws(()=>plan(f,patch),/CHEQUE_CLEARANCE_REVIEW_REQUIRED/);
 f.chequeContext={registerMatches:1,voucherMatches:1};
 assert.throws(()=>plan(f,patch),/CHEQUE_CLEARANCE_REVIEW_REQUIRED/);
 f.chequeContext={registerMatches:0,voucherMatches:1};
 f.treasuryRows[0].value.transactions[0].paymentMethod='cheque';
 const cmd=commitFixture(f,patch);
 const v=cmd.changes.find(c=>c.entity==='vouchers').value;
 assert.equal(v.chequeNumber,'C-42');assert.equal(v.chequeBank,'Bank');assert.equal(v.paymentMethod,'cheque');
 assert.equal(v.chequeCorrectionReference,'bank ledger correction 473');
 assert.throws(()=>plan(f,{...patch,amount:130}),/CHEQUE_CLEARANCE_REVIEW_REQUIRED/);
 assert.throws(()=>plan(f,{...patch,chequeCorrectionReference:'bank settlement original',amount:130}),/CHEQUE_CLEARANCE_REVIEW_REQUIRED/);
 assert.throws(()=>plan(f,{...patch,chequeCorrectionReference:'new confirmation',treasuryAccountCode:'CASH-1101'}),/CHEQUE_IDENTITY_IMMUTABLE/);
});

import {partitionSourceSettlement,sourceSaleProposal,reattachSourceSettlement,purchaseSourceJournals} from '../voucher-amendment-linked.mjs';
test('source invoice financial correction partitions independent FX receipts without reposting their money',()=>{
 const f=linkedFXFixture(),part=partitionSourceSettlement(f.linkedContext);
 assert.equal(part.direct.paidAmount,0);assert.equal(part.direct.basePaidAmount,0);
 const proposed={...part.document,totalAmount:250,baseTotalAmount:875};
 const direct=sourceSaleProposal(part,proposed);
 assert.equal(direct.paidAmount,0);
 const final=reattachSourceSettlement(part,direct);
 assert.equal(final.paidAmount,100);assert.equal(final.basePaidAmount,350);
 assert.equal(final.baseRemainingAmount,525);assert.equal(final.receiptVoucherTotalBase,350);
 const withCash=sourceSaleProposal(part,{...proposed,cashPaidAmount:20,cashBaseAmount:70,paidAmount:120,basePaidAmount:420});
 assert.equal(reattachSourceSettlement(part,withCash).paidAmount,120);
 for(const patch of [{totalAmount:99,baseTotalAmount:346.5},{exchangeRate:3.6},{date:'2026-12-31'},{customerId:'different'}]){
  assert.throws(()=>sourceSaleProposal(part,{...proposed,...patch}),/LINKED_SETTLEMENT_BASELINE_REVIEW/);
 }
 assert.equal(f.linkedContext.documentRow.value.totalAmount,200);
});
test('source purchase journal proof retains original and verifies every revision pair',()=>{
 const f=linkedFXFixture('payment'),part=partitionSourceSettlement(f.linkedContext);
 assert.equal(part.direct.paidAmount,0);
 const final=reattachSourceSettlement(part,{...part.direct,totalAmount:300,baseTotalAmount:1050});
 assert.equal(final.paidAmount,100);assert.equal(final.paymentVoucherTotalBase,350);
 const initial=f.linkedContext.journalRows[0].value;
 const rev={...initial,id:'reverse',referenceType:'purchase_correction',cashierRevisionId:'r1',approvedRevision:true,lines:initial.lines.map(l=>({...l,debit:l.credit,credit:l.debit}))};
 const next={...initial,id:'next',cashierRevisionId:'r1',approvedRevision:true};
 assert.equal(purchaseSourceJournals([initial,rev,next],initial.referenceId).length,3);
 assert.throws(()=>purchaseSourceJournals([initial,rev],initial.referenceId),/LINKED_SETTLEMENT_BASELINE_REVIEW/);
});

import {planChequeTransition} from '../cheque-domain.mjs';
test('foreign cheque bank reversal cancels its own original rate, bank book and realized gain',()=>{
 const date='2027-01-02',a=(kind,id,extra={})=>({kind,id,chequeId:'chq',date,expectedChequeVersion:1,...extra});
 const held=planChequeTransition(null,a('receive','a1',{expectedChequeVersion:0,branchId:'b1',customerId:'c1',amount:100,currency:'USD',exchangeRate:3.5,drawerName:'Drawer',bankName:'Bank',chequeNumber:'42',dueDate:date}),{serial:'CHQ-IN-1'}).next;
 const deposited=planChequeTransition(held,a('deposit','a2',{bankTreasuryCode:'CASH-1102'})).next;
 const cleared=planChequeTransition(deposited,a('clear_incoming','a3',{exchangeRate:4,bankReference:'original'}));
 const journal={id:'je-cheque-a3',referenceType:'cheque',referenceId:'chq',chequeActionId:'a3',date,lines:cleared.lines};
 const movement={id:'tx-cheque-a3',referenceType:'cheque',referenceId:'chq',date,currency:'USD',treasuryAccountCode:'CASH-1102',amount:100,baseAmount:400,type:'deposit'};
 const req=a('reverse_clearance','a4',{notes:'actual bank reversal',bankReference:'new proof'}),ctx={clearanceJournal:journal,clearanceMovement:movement};
 const reversed=planChequeTransition(cleared.next,req,ctx);
 assert.equal(reversed.next.status,'deposited');assert.equal(reversed.fxGain,-50);assert.equal(reversed.bankDelta,-400);assert.equal(reversed.bankUnitsDelta,-100);
 assert.equal(reversed.next.history.at(-1).reversesActionId,'a3');
 assert.equal(reversed.next.clearingBaseAmount,undefined);assert.equal(reversed.reversalEvidence.movementId,movement.id);
 assert.deepEqual(reversed.lines,journal.lines.map(l=>({...l,debit:l.credit,credit:l.debit})));
 assert.throws(()=>planChequeTransition(cleared.next,req,{...ctx,clearanceMovement:{...movement,baseAmount:401}}),/CHEQUE_CLEARANCE_BANK_MOVEMENT_REVIEW_REQUIRED/);
 assert.throws(()=>planChequeTransition(cleared.next,{...req,bankReference:'original'},ctx),/CHEQUE_CLEARANCE_REVERSAL_NEW_PROOF_REQUIRED/);
 assert.throws(()=>planChequeTransition(reversed.next,req,ctx),/CHEQUE_CLEARANCE_REVERSAL_INVALID_STATE/);
});
