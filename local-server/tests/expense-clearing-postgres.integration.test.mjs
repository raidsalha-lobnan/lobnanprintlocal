import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import {SyncService} from '../sync-service.mjs';
import {postAccountTransfer} from '../account-transfer-posting.mjs';
import {reconcileClearingNumbers} from '../clearing-number-reconcile.mjs';
import {migrateEightDigitClearingNumbers} from '../clearing-eight-digit-migration.mjs';
import {buildExpensePosting,expenseCommandId} from '../expense-posting-builder.compiled.mjs';
import {assessFinancialChains} from '../financial-chain-audit.mjs';
const url=process.env.TEST_DATABASE_URL;
test('expense clearing settles original currency and AR, with no treasury movement; edit/reverse are atomic', {skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url}),w='expense-clearing-'+crypto.randomUUID(),svc=new SyncService(pool),now=new Date().toISOString(),date=now.slice(0,10);
 const access={can:()=>true,canRead:()=>true,canChange:()=>true,profile:{fullName:'Admin'}};
 const snapshot=async()=>(await svc.bootstrap(w)).records;
 const get=async(e,id)=>(await snapshot()).find(r=>r.entity===e&&r.id===id)?.value;
 const seed=(entity,id,value)=>pool.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',[w,entity,id,value]);
 const build=async op=>{const rows={};for(const r of await snapshot())(rows[r.entity]??=[]).push(r);return {id:expenseCommandId(op),workspaceId:w,changes:buildExpensePosting(rows,op,now).map(c=>({...c,expectedVersion:rows[c.entity]?.find(r=>r.id===c.id)?.version||0}))}};
 const post=async op=>svc.push(w,await build(op));
 const transfer=r=>postAccountTransfer(svc,w,r,'admin',access);
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[w]);
  await seed('parties','customer-x',{id:'customer-x',code:'CUST-0020',name:'Customer',type:'customer',balance:1000});
  for(const [code,type,balance] of [['1201','asset',1000],['5202','expense',0],['1101','asset',100]])await seed('accounts','a'+code,{code,type,balance,name:code});
  await seed('treasuries','cash',{id:'cash',name:'Cash',accountCode:'CASH-1101',type:'cash_box',status:'active',balance:100,currencyBalances:{ILS:100},transactions:[]});
  await post({kind:'create',id:'expense-a',data:{date,amount:100,currency:'USD',exchangeRate:3.5,expenseAccountCode:'5202',category:'rent',categoryName:'Rent',beneficiary:'Landlord',notes:'',paymentMethod:'credit'}});
  const cash=await get('treasuries','cash'),original=await get('journalEntries','je-expense-a');
  const r={requestId:crypto.randomUUID(),date,source:{type:'customer',id:'customer-x'},target:{type:'expense',id:'expense-a'},amount:40,balanceSide:'debit',reason:'direct rent payment',notes:''};
  const first=await transfer(r);assert.deepEqual(await transfer(r),first);
  assert.equal(first.record.amount,140);assert.equal(first.record.expenseNativeAmount,40);
  let e=await get('expenses','expense-a');assert.equal(e.paidAmount,40);assert.equal(e.remainingAmount,60);assert.equal(e.baseRemainingAmount,210);
  assert.equal((await get('parties','customer-x')).balance,860);assert.equal((await get('accounts','a1201')).balance,860);assert.equal((await get('accounts','account-accrued-expenses-2190')).balance,210);
  assert.deepEqual(await get('treasuries','cash'),cash);assert.deepEqual(await get('journalEntries','je-expense-a'),original);
  assert.equal((await snapshot()).filter(x=>x.entity==='vouchers').length,0);
  await assert.rejects(transfer({...r,requestId:crypto.randomUUID(),amount:61}),/EXPENSE_CLEARING_EXCEEDS_DUE/);
  await assert.rejects(transfer({...r,requestId:crypto.randomUUID(),balanceSide:'credit'}),/CUSTOMER_TO_EXPENSE_ONLY/);
  await assert.rejects(build({kind:'reverse',id:'expense-a',requestId:'bad-reverse',date,reason:'test',reversalKind:'entry_error',confirmed:true}),/EXPENSE_REVERSE_LINKED_CLEARING_FIRST/);
  const replacement=await transfer({...r,requestId:crypto.randomUUID(),amount:80,replacesId:first.record.id});
  e=await get('expenses','expense-a');assert.equal(e.remainingAmount,20);assert.equal(e.paidAmount,80);
  assert.equal((await get('parties','customer-x')).balance,720);
  await transfer({...r,requestId:crypto.randomUUID(),amount:20});
  e=await get('expenses','expense-a');assert.equal(e.status,'paid');assert.equal(e.baseRemainingAmount,0);
  assert.equal((await get('accounts','a5202')).balance,350);assert.equal((await get('accounts','account-accrued-expenses-2190')).balance,0);
  const data={};for(const row of await snapshot())(data[row.entity]??=[]).push(row);
  const audit=assessFinancialChains(data);assert.equal(audit.problems.filter(p=>p.kind.startsWith('EXPENSE_')).length,0);
  await transfer({requestId:crypto.randomUUID(),date,reversesId:replacement.record.id,reason:'cancel',notes:''});
  e=await get('expenses','expense-a');assert.equal(e.remainingAmount,80);assert.equal(e.baseRemainingAmount,280);
  assert.equal((await get('parties','customer-x')).balance,930);assert.deepEqual(await get('treasuries','cash'),cash);
  assert.equal((await get('accounts','a5202')).balance,350);assert.equal((await get('accounts','account-accrued-expenses-2190')).balance,280);
  // New expense and clearing are committed in the same transaction, after
  // the operator fills the second form. No payment voucher or treasury leg.
  const draft={expenseFormVersion:2,expenseAccountCode:'5202',category:'rent',categoryName:'إيجارات ومقرات',beneficiary:'New landlord',notes:'Expense note',taxInvoiceNumber:'100',currency:'USD',currencySymbol:'$',exchangeRate:3.5,amount:100,subtotal:110,overallDiscountAmount:5,expenseDetails:[{description:'Rent',quantity:2,unitPrice:55,discount:5,notes:'Line note'}]};
  const request={...r,requestId:crypto.randomUUID(),target:{type:'expense',id:'new-expense'},amount:40,newExpense:draft};
  const before=await snapshot();
  await assert.rejects(transfer({...request,requestId:crypto.randomUUID(),amount:101}),/EXPENSE_CLEARING_EXCEEDS_DUE/);
  await assert.rejects(transfer({...request,requestId:crypto.randomUUID(),newExpense:{...draft,expenseAccountCode:'5203'}}),/EXPENSE_CLEARING_DRAFT_INVALID/);
  await assert.rejects(postAccountTransfer(svc,w,{...request,requestId:crypto.randomUUID()},'admin',{...access,canChange:(entity)=>entity!=='debtClearings'}),/ACCOUNT_TRANSFER_PERMISSION_DENIED/);
  assert.deepEqual(await snapshot(),before);
  const linked=await transfer(request);assert.deepEqual(await transfer(request),linked);
  const newId=linked.record.targetId,created=await get('expenses',newId);
  assert.notEqual(newId,'new-expense');assert.equal(created.invoiceNumber,'EXP-00000002');
  assert.equal(created.amount,100);assert.equal(created.paidAmount,40);assert.equal(created.remainingAmount,60);assert.equal(created.baseRemainingAmount,210);
  assert.equal(created.taxInvoiceNumber,'100');assert.equal(created.expenseDetails[0].notes,'Line note');
  assert.equal(created.expenseClearings[0].id,linked.record.id);assert.equal(created.settlements.length,0);
  assert.equal((await get('accounts','a5202')).balance,700);
  assert.equal((await get('accounts','account-accrued-expenses-2190')).balance,490);
  assert.equal((await get('parties','customer-x')).balance,790);
  assert.deepEqual(await get('treasuries','cash'),cash);
  assert.equal((await snapshot()).filter(x=>x.entity==='vouchers').length,0);
  await transfer({...request,requestId:crypto.randomUUID(),amount:100,newExpense:{...draft,beneficiary:'Second landlord'}});
  assert.equal((await get('accounts','a5202')).balance,1050);
  assert.equal((await get('accounts','account-accrued-expenses-2190')).balance,490);
  assert.equal((await get('parties','customer-x')).balance,440);
  const finalRows={};for(const row of await snapshot())(finalRows[row.entity]??=[]).push(row);
  assert.equal(finalRows.expenses.length,3);
  assert.equal(finalRows.vouchers?.length||0,0);
  assert.equal(assessFinancialChains(finalRows).problems.filter(p=>p.kind.startsWith('EXPENSE_')).length,0);

  // Audited migration: only public identifiers change; receipts, balances,
  // journal lines and expense settlements must retain their posted values.
  const beforeBalance=(await get('parties','customer-x')).balance;
  const beforeReceipt=(await pool.query(
   'SELECT receipt FROM sync_commands WHERE workspace=$1 AND command_id=$2',
   [w,'account-transfer-'+r.requestId])).rows[0].receipt;
  const preview=await reconcileClearingNumbers(pool,w,{apply:false});
  assert.equal(preview.dryRun,true);
  assert.equal(preview.documents.length,4);
  const migration=await reconcileClearingNumbers(pool,w,{apply:true});
  assert.equal(migration.dryRun,false);
  assert.ok(migration.changedCount>0);
  const docNumbers=migration.documents.map(x=>x.newNumber);
  assert.deepEqual(docNumbers,docNumbers.map((x,i)=>'CLR-'+date.slice(0,4)+'-'+String(i+1).padStart(3,'0')));
  assert.equal((await get('parties','customer-x')).balance,beforeBalance);
  const afterReceipt=(await pool.query(
   'SELECT receipt FROM sync_commands WHERE workspace=$1 AND command_id=$2',
   [w,'account-transfer-'+r.requestId])).rows[0].receipt;
  assert.deepEqual(afterReceipt,beforeReceipt);
  assert.equal((await transfer(r)).record.clearingNumber,(await get('debtClearings',first.record.id)).clearingNumber);
  assert.equal((await reconcileClearingNumbers(pool,w,{apply:true})).alreadyApplied,true);

  // Second migration converts the audited year-prefixed public identifiers
  // into a perpetual eight-digit document sequence, without touching amounts,
  // old receipts, journal lines, expense settlements or treasury balances.
  const beforeEight=await snapshot();
  const eightPreview=await migrateEightDigitClearingNumbers(pool,w,{apply:false});
  assert.equal(eightPreview.dryRun,true);
  assert.deepEqual(eightPreview.documents.map(x=>x.newNumber),
   ['CLR-00000001','CLR-00000002','CLR-00000003','CLR-00000004']);
  const eightApplied=await migrateEightDigitClearingNumbers(pool,w,{apply:true});
  assert.equal(eightApplied.dryRun,false);
  assert.ok(eightApplied.changedCount>=8);
  assert.equal((await get('parties','customer-x')).balance,beforeBalance);
  assert.deepEqual(await get('treasuries','cash'),cash);
  const afterEight=await snapshot();
  for(const old of beforeEight.filter(x=>!['debtClearings','journalEntries'].includes(x.entity))){
   assert.deepEqual(afterEight.find(x=>x.entity===old.entity&&x.id===old.id)?.value,old.value);
  }
  const eightReceipts=(await pool.query(
   'SELECT receipt FROM sync_commands WHERE workspace=$1 AND command_id=$2',
   [w,'account-transfer-'+r.requestId])).rows[0].receipt;
  assert.deepEqual(eightReceipts,beforeReceipt);
  assert.equal((await transfer(r)).record.clearingNumber,'CLR-00000001');
  const fromCurrent=afterEight.filter(x=>x.entity==='debtClearings');
  assert.ok(fromCurrent.every(x=>/^CLR-\d{8}$/.test(x.value.clearingNumber)));
  const reversedJournal=afterEight.filter(x=>x.entity==='journalEntries'&&x.value?.accountTransferVersion===2);
  assert.ok(reversedJournal.every(x=>x.value.entryNumber.startsWith('JV-CLR-0000000')));
  assert.equal((await migrateEightDigitClearingNumbers(pool,w,{apply:true})).alreadyApplied,true);

  const later=await transfer({...r,requestId:crypto.randomUUID(),amount:1});
  assert.equal(later.record.clearingNumber,'CLR-00000005');
  assert.equal((await get('journalEntries',later.record.journalEntryId)).entryNumber,'JV-CLR-00000005');
 }finally{await pool.end()}
});
