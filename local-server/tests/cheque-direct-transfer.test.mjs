import test from 'node:test';
import assert from 'node:assert/strict';
import {planChequeTransition} from '../cheque-domain.mjs';
const input=(sourceType='customer',targetType='supplier',amount=2000,currency='ILS')=>({
 id:'action-direct-1',chequeId:'cheque-direct-1',kind:'receive_transfer',
 expectedChequeVersion:0,branchId:'br-1',date:'2026-12-05',dueDate:'2027-01-05',
 chequeNumber:'IN-3388',bankName:'مصرف الساحب',drawerName:'الساحب الأصلي',
 currency,amount,exchangeRate:currency==='ILS'?1:3.6,
 endorsementExchangeRate:currency==='ILS'?1:3.7,
 sourceType,sourceId:'source-1',targetType,targetId:'target-1',
 handOverProof:'سند تسليم موقع ومؤرخ'
});
const plan=(action,options={})=>planChequeTransition(null,action,{
 serial:'CHQ-IN-00000001',actorId:'accountant-1',
 now:'2026-12-05T08:00:00.000Z',...options
});
const back=(p)=>({
 id:'return-1',kind:'return_incoming',chequeId:p.id,
 branchId:p.branchId,expectedChequeVersion:p.history.length,
 date:'2027-01-06',bankReference:'مرتجع بنكي موثق'
});
const money=lines=>lines.map(l=>[l.accountCode,l.debit,l.credit]);
const balanced=p=>assert.equal(Math.round(p.lines.reduce((n,l)=>n+l.debit-l.credit,0)*100),0);
test('one authorized command receives and endorses 2000 ILS with two custody events, zero bank and zero intermediary balance',()=>{
 const p=plan(input());
 assert.equal(p.next.serial,'CHQ-IN-00000001');
 assert.equal(p.next.status,'endorsed');
 assert.equal(p.next.sourceType,'customer');
 assert.equal(p.next.holderType,'supplier');
 assert.equal(p.next.history.length,2);
 assert.deepEqual(p.next.history.map(h=>h.kind),['receive','endorse']);
 assert.equal(p.next.history[0].directTransferId,'action-direct-1');
 assert.equal(p.next.history[1].directTransferId,'action-direct-1');
 assert.deepEqual(p.partyDeltas,[
  {type:'customer',id:'source-1',delta:-2000,role:'source'},
  {type:'supplier',id:'target-1',delta:2000,role:'target'}
 ]);
 assert.equal(p.bankDelta,0);
 assert.equal(p.bankUnitsDelta,0);
 assert.deepEqual(money(p.lines),[
  ['1135',2000,0],['1201',0,2000],
  ['2101',2000,0],['2186',0,2000],
  ['1137',2000,0],['1135',0,2000]
 ]);
 balanced(p);
});
test('reverse direction supplier debit receivable -> customer credit payable works, not a fake receipt/payment',()=>{
 const p=plan(input('supplier','customer'));
 assert.deepEqual(p.partyDeltas,[
  {type:'supplier',id:'source-1',delta:-2000,role:'source'},
  {type:'customer',id:'target-1',delta:2000,role:'target'}
 ]);
 assert.deepEqual(money(p.lines),[
  ['1135',2000,0],['2101',0,2000],
  ['1201',2000,0],['2186',0,2000],
  ['1137',2000,0],['1135',0,2000]
 ]);
 const returnPlan=planChequeTransition(p.next,back(p.next));
 assert.deepEqual(returnPlan.partyDeltas,[
  {id:'target-1',delta:-2000,type:'customer',role:'target_reverse'},
  {id:'source-1',delta:2000,type:'supplier',role:'source_reverse'}
 ]);
 assert.deepEqual(money(returnPlan.lines),[
  ['2101',2000,0],['1137',0,2000],
  ['2186',2000,0],['1201',0,2000]
 ]);
 balanced(returnPlan);
 const reac=planChequeTransition(returnPlan.next,{
  kind:'reaccept',id:'reaccept-1',chequeId:p.next.id,branchId:p.next.branchId,
  date:'2027-01-07',expectedChequeVersion:3,notes:'أصل الشيك مُستعاد'
 });
 assert.deepEqual(reac.partyDeltas,[{id:'source-1',delta:-2000,type:'supplier',role:'source'}]);
 assert.equal(reac.next.holderId,null);
 assert.equal(reac.next.status,'held');
 balanced(reac);
});
test('foreign direct USD cheque conserves native amount and two rates without bank settlement',()=>{
 const p=plan(input('customer','supplier',100,'USD'));
 assert.equal(p.next.amount,100);
 assert.equal(p.next.currency,'USD');
 assert.equal(p.next.baseAmount,360);
 assert.equal(p.next.endorsementBaseAmount,370);
 assert.equal(p.next.history[0].exchangeRate,3.6);
 assert.equal(p.next.history[1].exchangeRate,3.7);
 assert.equal(p.bankDelta,0);
 assert.deepEqual(p.partyDeltas,[
  {type:'customer',id:'source-1',delta:-360,role:'source'},
  {type:'supplier',id:'target-1',delta:370,role:'target'}
 ]);
 const settled=planChequeTransition(p.next,{
  kind:'clear_endorsed',id:'settle-1',chequeId:p.next.id,
  expectedChequeVersion:2,branchId:'br-1',date:'2027-01-06',
  bankReference:'شهادة المورد بالتحصيل'
 });
 assert.equal(settled.fxGain,10);
 assert.equal(settled.bankDelta,0);
 assert.deepEqual(money(settled.lines),[
  ['2186',370,0],['1137',0,360],['4198',0,10]
 ]);
 balanced(p);balanced(settled);
});
test('expense and employee benefit require trusted existing payable base from posting module',()=>{
 for(const type of ['expense','employee']){
  const act={...input('customer',type),expenseId:'posted-exp-1',
   targetId:type==='expense'?'posted-exp-1':'employee-1'};
  assert.throws(()=>plan(act),/CHEQUE_DIRECT_EXPENSE_BASE_INVALID/);
  const p=plan(act,{targetExpenseBaseAmount:2000,targetExpenseRate:1});
  assert.equal(p.next.targetExpenseId,'posted-exp-1');
  assert.equal(p.next.holderType,type);
  assert.equal(p.next.holderId,act.targetId);
  assert.deepEqual(p.partyDeltas,[{type:'customer',id:'source-1',delta:-2000,role:'source'}]);
  assert.ok(p.lines.some(l=>l.accountCode==='2190'&&l.debit===2000));
  balanced(p);
  const ret=planChequeTransition(p.next,back(p.next));
  assert.ok(ret.lines.some(l=>l.accountCode==='2190'&&l.credit===2000));
  balanced(ret);
 }
});
test('foreign cheque delivered against a posted USD expense uses expense historic rate, not guessed receipt rate',()=>{
 const act={...input('customer','expense',100,'USD'),expenseId:'expense-usd-1',
  targetId:'expense-usd-1'};
 const p=plan(act,{targetExpenseBaseAmount:370,targetExpenseRate:3.7});
 assert.equal(p.next.currency,'USD');
 assert.equal(p.next.baseAmount,360);
 assert.equal(p.next.endorsementBaseAmount,370);
 assert.equal(p.next.endorsementExchangeRate,3.7);
 assert.equal(p.next.history[1].exchangeRate,3.7);
 assert.deepEqual(money(p.lines),[
  ['1135',360,0],['1201',0,360],['2190',370,0],
  ['2186',0,370],['1137',360,0],['1135',0,360]
 ]);
 balanced(p);
});
test('nontransferable, same source/target, missing proof, invalid currency/FX or mismatched expense rejected',()=>{
 assert.throws(()=>plan({...input(),nonTransferable:true}),/CHEQUE_DIRECT_TRANSFER_DOCUMENT_INVALID/);
 assert.throws(()=>plan({...input(),handOverProof:''}),/CHEQUE_DIRECT_TRANSFER_DOCUMENT_INVALID/);
 assert.throws(()=>plan({...input(),targetId:'source-1'}),/CHEQUE_DIRECT_TRANSFER_SAME_PARTY/);
 assert.throws(()=>plan({...input(),endorsementExchangeRate:0}),/CHEQUE_ILS_EXCHANGE_RATE_MUST_BE_ONE/);
 assert.throws(()=>plan({...input(),sourceType:'expense'}),/CHEQUE_DIRECT_TRANSFER_DOCUMENT_INVALID/);
 assert.throws(()=>plan({...input('customer','expense'),expenseId:'another-exp'}),/CHEQUE_DIRECT_EXPENSE_ID_MISMATCH/);
 assert.throws(()=>plan({...input('customer','employee'),expenseId:'exp-1',targetId:''}),/CHEQUE_DIRECT_TRANSFER_DOCUMENT_INVALID/);
});
