import test from 'node:test';
import assert from 'node:assert/strict';
import {planChequeTransition} from '../cheque-domain.mjs';
const receive=(currency='USD',rate=3.60,amount=100)=>({
 kind:'receive',id:'fx-receipt-1',chequeId:'foreign-in-1',expectedChequeVersion:0,
 date:'2026-12-05',dueDate:'2027-01-05',chequeNumber:'FOREIGN-001',
 bankName:'USD Bank',drawerName:'Original drawer',customerId:'customer-1',
 amount,currency,exchangeRate:rate,branchId:'br-1'
});
const issue=()=>({...receive('USD',3.60,200),kind:'issue',id:'fx-issue-1',
 chequeId:'foreign-out-1',supplierId:'supplier-1',bankTreasuryCode:'CASH-1102'});
const next=(doc,kind,rate,other={})=>({
 kind,id:'fx-'+kind+'-'+(doc.history.length+1),chequeId:doc.id,
 branchId:doc.branchId,expectedChequeVersion:doc.history.length,
 date:['clear_incoming','clear_outgoing','clear_endorsed','return_outgoing'].includes(kind)?
  '2027-01-06':'2026-12-10',
 ...(rate===undefined?{}:{exchangeRate:rate}),...other
});
const plan=(prior,action,extra={})=>planChequeTransition(prior,action,{
 serial:action.kind==='receive'?'CHQ-IN-00000001':action.kind==='issue'?'CHQ-OUT-00000001':undefined,
 now:'2026-12-05T12:00:00.000Z',actorId:'operator',...extra
});
const lines=p=>p.lines.map(l=>[l.accountCode,l.debit,l.credit]);
const checkBalanced=p=>assert.equal(Math.round(p.lines.reduce((sum,l)=>sum+l.debit-l.credit,0)*100),0);
test('foreign USD 100 at 3.60 reduces customer by exactly ILS 360, not USD 100',()=>{
 const rec=plan(null,receive());
 assert.equal(rec.next.currency,'USD');
 assert.equal(rec.next.amount,100);
 assert.equal(rec.next.exchangeRate,3.6);
 assert.equal(rec.next.baseAmount,360);
 assert.deepEqual(rec.partyDeltas,[{id:'customer-1',delta:-360,type:'customer'}]);
 assert.deepEqual(lines(rec),[['1135',360,0],['1201',0,360]]);
 assert.equal(rec.bankDelta,0);
 assert.equal(rec.bankUnitsDelta,0);
 checkBalanced(rec);
});
test('foreign clearing records native 100 USD, booked at 380 ILS, and 20 ILS FX gain',()=>{
 const rec=plan(null,receive());
 const deposited=plan(rec.next,next(rec.next,'deposit',undefined,{bankTreasuryCode:'CASH-1102'}));
 assert.deepEqual(lines(deposited),[['1136',360,0],['1135',0,360]]);
 assert.equal(deposited.bankUnitsDelta,0);
 const cleared=plan(deposited.next,next(deposited.next,'clear_incoming',3.8,{
  bankReference:'bank-clearing-1'
 }));
 assert.equal(cleared.bankUnitsDelta,100);
 assert.equal(cleared.bankDelta,380);
 assert.equal(cleared.fxGain,20);
 assert.deepEqual(lines(cleared),[['1102',380,0],['1136',0,360],['4198',0,20]]);
 assert.equal(cleared.next.baseAmount,360,'historical acquisition valuation must never change');
 assert.equal(cleared.next.clearingBaseAmount,380);
 assert.equal(cleared.next.clearingExchangeRate,3.8);
 checkBalanced(cleared);
});
test('foreign incoming clearing at lower rate posts 5298 exchange loss, not customer debt',()=>{
 const rec=plan(null,receive());
 const dep=plan(rec.next,next(rec.next,'deposit',undefined,{bankTreasuryCode:'CASH-1102'}));
 const cleared=plan(dep.next,next(dep.next,'clear_incoming',3.4,{bankReference:'bank-lower-rate'}));
 assert.deepEqual(lines(cleared),[['1102',340,0],['1136',0,360],['5298',20,0]]);
 assert.deepEqual(cleared.partyDeltas,[]);
 assert.equal(cleared.bankUnitsDelta,100);
 assert.equal(cleared.fxGain,-20);
 checkBalanced(cleared);
});
test('endorsed 100 USD cheque at 3.70 relieves supplier by ILS 370 while preserving customer original ILS 360',()=>{
 const rec=plan(null,receive());
 const end=plan(rec.next,next(rec.next,'endorse',3.7,{
  supplierId:'supplier-1',notes:'Supplier signed original instrument receipt'
 }));
 assert.deepEqual(end.partyDeltas,[{id:'supplier-1',delta:370,type:'supplier'}]);
 assert.equal(end.next.endorsementBaseAmount,370);
 assert.deepEqual(lines(end),[
  ['2101',370,0],['2186',0,370],['1137',360,0],['1135',0,360]
 ]);
 assert.equal(end.bankUnitsDelta,0);
 const cleared=plan(end.next,next(end.next,'clear_endorsed',undefined,{
  bankReference:'supplier-proof-1'
 }));
 assert.equal(cleared.bankDelta,0);
 assert.deepEqual(lines(cleared),[['2186',370,0],['1137',0,360],['4198',0,10]]);
 const ret=plan(end.next,next(end.next,'return_incoming',undefined,{
  bankReference:'supplier-bank-return'
 }));
 assert.deepEqual(ret.partyDeltas,[
  {id:'supplier-1',delta:-370,type:'supplier'},
  {id:'customer-1',delta:360,type:'customer'}
 ]);
 assert.deepEqual(lines(ret),[
  ['1201',360,0],['1137',0,360],['2186',370,0],['2101',0,370]
 ]);
 checkBalanced(end);checkBalanced(cleared);checkBalanced(ret);
});
test('foreign outgoing: debit supplier at original ILS 720, bank at PROVEN ILS 700 cost; report market ILS 780',()=>{
 const draft=plan(null,issue());
 assert.equal(draft.next.amount,200);
 assert.equal(draft.next.baseAmount,720);
 const delivered=plan(draft.next,next(draft.next,'deliver',undefined,{notes:'Vendor signed delivery'}));
 assert.deepEqual(delivered.partyDeltas,[{id:'supplier-1',delta:720,type:'supplier'}]);
 assert.deepEqual(lines(delivered),[['2101',720,0],['2185',0,720]]);
 const clear=plan(delivered.next,next(delivered.next,'clear_outgoing',3.9,{
  bankReference:'foreign-bank-debit'
 }),{bankBookAmount:700});
 assert.equal(clear.bankUnitsDelta,-200);
 assert.equal(clear.bankDelta,-700);
 assert.equal(clear.fxGain,20);
 assert.equal(clear.next.clearingBaseAmount,780);
 assert.equal(clear.next.bankBookAmount,700);
 assert.deepEqual(lines(clear),[['2185',720,0],['1102',0,700],['4198',0,20]]);
 checkBalanced(clear);
 const lost=plan(delivered.next,next(delivered.next,'clear_outgoing',3.9,{
  bankReference:'foreign-bank-debit'
 }),{bankBookAmount:740});
 assert.deepEqual(lines(lost),[['2185',720,0],['1102',0,740],['5298',20,0]]);
 checkBalanced(lost);
});
test('foreign cheque amounts, rates and ILS rate 1 are server-validated',()=>{
 assert.throws(()=>plan(null,receive('USD',null)),/CHEQUE_EXCHANGE_RATE_INVALID/);
 assert.throws(()=>plan(null,receive('USD',-1)),/CHEQUE_EXCHANGE_RATE_INVALID/);
 assert.throws(()=>plan(null,receive('USD',0)),/CHEQUE_EXCHANGE_RATE_INVALID/);
 assert.throws(()=>plan(null,receive('ILS',3.6)),/CHEQUE_ILS_EXCHANGE_RATE_MUST_BE_ONE/);
 assert.throws(()=>plan(null,receive('USD',3.6,100.001)),/CHEQUE_AMOUNT_INVALID/);
 const rec=plan(null,receive());
 const deposited=plan(rec.next,next(rec.next,'deposit',undefined,{bankTreasuryCode:'CASH-1102'}));
 assert.throws(()=>plan(deposited.next,next(deposited.next,'clear_incoming',undefined,{
  bankReference:'bank-proof'
 })),/CHEQUE_EXCHANGE_RATE_INVALID/);
 const issued=plan(null,issue());
 const delivered=plan(issued.next,next(issued.next,'deliver',undefined,{notes:'proof'}));
 assert.throws(()=>plan(delivered.next,next(delivered.next,'clear_outgoing',3.9,{
  bankReference:'proof'
 })),/CHEQUE_AMOUNT_INVALID/);
});
