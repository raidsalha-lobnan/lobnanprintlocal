import test from 'node:test';
import assert from 'node:assert/strict';
import {buildAccountTransferPlan,TRANSFER_ACCOUNTS} from '../account-transfer-plan.mjs';
import {validateJournal} from '../sync-domain.mjs';
import {nextClearingNumber,allocateClearingNumber} from '../account-transfer-posting.mjs';

const types=['customer','supplier','employee'];
const endpoint=(type,id)=>({type,id,name:type+' '+id});
test('all nine type combinations and both transfer directions create one balanced journal',()=>{
 for(const from of types)for(const to of types)for(const balanceSide of ['debit','credit']){
  const source=endpoint(from,'source'),target=endpoint(to,'target');
  const plan=buildAccountTransferPlan({source,target,amount:125.35,balanceSide});
  validateJournal({lines:plan.lines});
  assert.equal(plan.lines.length,2);
  const debit=balanceSide==='debit'?target:source,credit=balanceSide==='debit'?source:target;
  assert.equal(plan.lines[0].accountCode,TRANSFER_ACCOUNTS[debit.type].code);
  assert.equal(plan.lines[0].counterpartyId,debit.id);
  assert.equal(plan.lines[0].debit,125.35);
  assert.equal(plan.lines[1].accountCode,TRANSFER_ACCOUNTS[credit.type].code);
  assert.equal(plan.lines[1].counterpartyId,credit.id);
  assert.equal(plan.lines[1].credit,125.35);
  assert.equal(plan.effects.reduce((sum,x)=>sum+x.signedLedgerDelta,0),0);
  for(const e of plan.effects)
   assert.equal(e.statementDelta,e.type==='employee'?-e.signedLedgerDelta:e.signedLedgerDelta);
  if(from===to)assert.equal(plan.accountDeltas[TRANSFER_ACCOUNTS[from].code],0);
 }
});
test('customer supplier offset has credit receivables and debit payables; both cards decrease',()=>{
 const result=buildAccountTransferPlan({source:endpoint('customer','c'),target:endpoint('supplier','s'),amount:100});
 assert.deepEqual(result.accountDeltas,{'1201':-100,'2101':-100});
});
test('supplier credit transfer reverses debit/credit correctly',()=>{
 const result=buildAccountTransferPlan({source:endpoint('supplier','s'),target:endpoint('employee','e'),amount:100,balanceSide:'credit'});
 assert.deepEqual(result.accountDeltas,{'2101':-100,'1104':-100});
 assert.equal(result.effects.find(x=>x.id==='e').statementDelta,100);
});
test('invalid inputs and same underlying balance are rejected',()=>{
 const source=endpoint('customer','c'),target=endpoint('supplier','s');
 for(const amount of [0,-1,0.001,NaN,Infinity,'100']){
  assert.throws(()=>buildAccountTransferPlan({source,target,amount}),/ACCOUNT_TRANSFER_/);
 }
 assert.throws(()=>buildAccountTransferPlan({source,target:{...source,type:'supplier'},amount:10}),/SAME_ACCOUNT/);
 assert.throws(()=>buildAccountTransferPlan({source:{...source,code:'CUST-0001'},target,amount:10}),/CASH_CUSTOMER_IMMUTABLE/);
 assert.throws(()=>buildAccountTransferPlan({source,target,amount:10,balanceSide:'unknown'}),/SIDE_INVALID/);
});

test('one-time reclaim: 002,003 then 001 then 004; no renumbering and no other gap reuse',()=>{
 const rows=[{number:'CLR-2026-002'},{number:'CLR-2026-003'}];
 assert.equal(nextClearingNumber('2026',rows),'CLR-2026-001');
 rows.push({number:'CLR-2026-001'});assert.equal(nextClearingNumber('2026',rows),'CLR-2026-004');
 assert.equal(nextClearingNumber('2026',[...rows,{number:'CLR-2026-006'}]),'CLR-2026-007');
 assert.equal(nextClearingNumber('2027',[{number:'CLR-2027-003'}]),'CLR-2027-004');
});
test('internal reversals do not consume public clearing numbers',()=>{
 const rows=[
  {number:'CLR-2026-001'},
  {number:'CLR-2026-001',reversesId:'clr-one'},
  {number:'CLR-2026-002'},
  {number:'CLR-2026-002',reversesId:'clr-two'}
 ];
 assert.equal(nextClearingNumber('2026',rows),'CLR-2026-003');
 assert.equal(nextClearingNumber('2027',rows),'CLR-2027-001');
});
test('reclaim fails closed on residual demo ledger record; no destructive queries',async()=>{
 const queries=[];const client={async query(sql,args){queries.push(sql);assert.match(sql,/^SELECT/);return {rows:queries.length===1?[{number:'CLR-2026-002'},{number:'CLR-2026-003'}]:[{entity:'journalEntries',record_id:'entry-clr-sample-1'}]};}};
 await assert.rejects(()=>allocateClearingNumber(client,'lobnan_main','2026'),/LEGACY_REMAINS_REVIEW_REQUIRED/);
 assert.equal(queries.length,2);
});
test('clean retired number may be allocated',async()=>{
 const client={async query(sql){return {rows:sql.startsWith('SELECT value')?[{number:'CLR-2026-002'},{number:'CLR-2026-003'}]:[]};}};
 assert.equal(await allocateClearingNumber(client,'lobnan_main','2026'),'CLR-2026-001');
});
