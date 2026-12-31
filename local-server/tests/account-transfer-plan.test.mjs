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

test('clearing serial is eight digits with no year and never resets',()=>{
 assert.equal(nextClearingNumber([]),'CLR-00000001');
 assert.equal(nextClearingNumber([{number:'CLR-00000001'}]),'CLR-00000002');
 assert.equal(nextClearingNumber([{number:'CLR-00000001'},{number:'CLR-00000002'}]),'CLR-00000003');
 assert.equal(nextClearingNumber([{number:'CLR-00000042'}]),'CLR-00000043');
 assert.equal(nextClearingNumber([{number:'CLR-99999998'}]),'CLR-99999999');
});
test('internal reversals reuse the source number and cannot consume serials',()=>{
 const rows=[{number:'CLR-00000001'},
  {number:'CLR-00000001',reversesId:'original'},
  {number:'CLR-00000002',replacesId:'original'},
  {number:'CLR-00000002',reversesId:'second'}];
 assert.equal(nextClearingNumber(rows),'CLR-00000003');
});
test('unmigrated annual formats, malformed serial and exhausted sequence fail closed',()=>{
 for(const v of ['CLR-2026-003','CLR-001','CLR-00000000','CLR-100000000','PAY-00000001','CLR-99999999']){
  assert.throws(()=>nextClearingNumber([{number:v}]),/ACCOUNT_TRANSFER_SERIAL_/);
 }
});
test('locked server allocator only reads central numbers and never uses date',async()=>{
 const calls=[];
 const client={async query(sql,args){calls.push({sql,args});return {rows:[{number:'CLR-00000003'}]};}};
 assert.equal(await allocateClearingNumber(client,'lobnan_main'),'CLR-00000004');
 assert.equal(calls.length,1);
 assert.match(calls[0].sql,/^SELECT value/);
 assert.deepEqual(calls[0].args,['lobnan_main']);
});
test('server allocator refuses old format before allocating a mixed series',async()=>{
 const client={async query(){return {rows:[{number:'CLR-2026-003'}]};}};
 await assert.rejects(()=>allocateClearingNumber(client,'lobnan_main'),/FORMAT_MIGRATION_REQUIRED/);
});

test('clearing with distinct discounts balances both subledgers and the established discount accounts',()=>{
 const source=endpoint('customer','c'),target=endpoint('supplier','s');
 const plan=buildAccountTransferPlan({source,target,amount:1000,sourceDiscount:50,targetDiscount:20});
 assert.deepEqual(plan.accountDeltas,{'1201':-1050,'2101':-1020,'5299':50,'4299':20});
 assert.equal(plan.lines.reduce((s,l)=>s+l.debit,0),1070);
 assert.equal(plan.lines.reduce((s,l)=>s+l.credit,0),1070);
 assert.equal(plan.effects.find(e=>e.id==='c').signedLedgerDelta,-1050);
 assert.equal(plan.effects.find(e=>e.id==='s').signedLedgerDelta,1020);
 assert.equal(plan.lines.find(l=>l.accountCode==='5299').debit,50);
 assert.equal(plan.lines.find(l=>l.accountCode==='4299').credit,20);
 for(const balanceSide of ['debit','credit']){
  for(const [sourceDiscount,targetDiscount] of [[0,12.34],[23.45,0],[12.34,56.78]]){
   const a=buildAccountTransferPlan({source,target,amount:1000.25,sourceDiscount,targetDiscount,balanceSide});
   const b=buildAccountTransferPlan({source,target,amount:1000.25,sourceDiscount,targetDiscount,balanceSide:balanceSide==='debit'?'credit':'debit',reverseDiscounts:true});
   for(const [code,delta] of Object.entries(a.accountDeltas))assert.equal(b.accountDeltas[code],-delta);
   const signatures=(lines,reverse)=>lines.map(l=>[l.accountCode,l.counterpartyId??'',reverse?l.credit:l.debit,reverse?l.debit:l.credit].join('|')).sort();
   assert.deepEqual(signatures(a.lines,true),signatures(b.lines,false));
  }
 }
});
test('discount validation prohibits negative, subcent, unsupported party, and expense clearing discounts',()=>{
 const source=endpoint('customer','c'),target=endpoint('supplier','s');
 for(const n of [-1,NaN,0.001,'3'])assert.throws(()=>buildAccountTransferPlan({source,target,amount:100,sourceDiscount:n}),/ACCOUNT_TRANSFER_/);
 assert.throws(()=>buildAccountTransferPlan({source,target:endpoint('employee','e'),amount:100,targetDiscount:1}),/DISCOUNT_PARTY_UNSUPPORTED/);
 assert.throws(()=>buildAccountTransferPlan({source,target:endpoint('expense','e'),amount:100,sourceDiscount:1}),/DISCOUNT_PARTY_UNSUPPORTED/);
});

test('discount contract is explicit; old pending requests preserve original normalized JSON',async()=>{
 const {normalizeAccountTransferRequest}=await import('../account-transfer-posting.mjs');
 const legacy={requestId:'test-legacy-id',date:'2026-12-27',source:{type:'customer',id:'c'},target:{type:'supplier',id:'s'},amount:100,balanceSide:'debit',reason:'old',notes:''};
 assert.equal(JSON.stringify(normalizeAccountTransferRequest(legacy)),JSON.stringify(legacy));
 assert.throws(()=>normalizeAccountTransferRequest({...legacy,sourceDiscount:10}),/DISCOUNT_CONTRACT_REQUIRED/);
 const r=normalizeAccountTransferRequest({...legacy,discountContract:1,sourceDiscount:10,targetDiscount:0});
 assert.equal(r.sourceDiscount,10);assert.equal(r.targetDiscount,0);
 assert.throws(()=>normalizeAccountTransferRequest({requestId:legacy.requestId,date:legacy.date,reversesId:'clr-1',discountContract:1,sourceDiscount:10}),/DISCOUNT_REVERSAL_IMMUTABLE/);
});

test('cash supplier clearing supports both sides without admitting the protected cash customer',()=>{
 const customer={...endpoint('customer','ministry'),code:'CUST-0020'};
 const cash={...endpoint('supplier','pt-cash-supplier'),code:'SUPP-0001'};
 for(const side of ['debit','credit']){
  for(const [source,target] of [[customer,cash],[cash,customer]]){
   const plan=buildAccountTransferPlan({source,target,amount:2353,balanceSide:side});
   const supplier=plan.effects.find(x=>x.id===cash.id);
   const debit=source.id===cash.id?side==='credit':side==='debit';
   assert.equal(supplier.signedLedgerDelta,debit?2353:-2353);
   assert.equal(plan.accountDeltas['2101'],debit?-2353:2353);
   assert.equal(plan.lines.reduce((n,l)=>n+l.debit,0),2353);
   assert.equal(plan.lines.reduce((n,l)=>n+l.credit,0),2353);
  }
 }
 assert.throws(()=>buildAccountTransferPlan({source:{...customer,id:'pt-cust-1'},target:cash,amount:10}),/CASH_CUSTOMER_IMMUTABLE/);
 assert.throws(()=>buildAccountTransferPlan({source:{...customer,code:'CUST-0001'},target:cash,amount:10}),/CASH_CUSTOMER_IMMUTABLE/);
 assert.throws(()=>buildAccountTransferPlan({source:{...cash,type:'customer'},target:customer,amount:10}),/ACCOUNT_TRANSFER_PARTY_INVALID/);
});
