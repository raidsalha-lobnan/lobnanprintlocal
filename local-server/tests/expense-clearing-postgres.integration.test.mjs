import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import {SyncService} from '../sync-service.mjs';
import {postAccountTransfer} from '../account-transfer-posting.mjs';
import {TelegramMiniPos} from '../telegram-mini-pos.mjs';
import {migrateEightDigitClearingNumbers,verifyEightDigitClearingNumbers} from '../clearing-eight-digit-migration.mjs';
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
  // A stale browser must not inject a new yearly-numbered clearing directly.
  // Its pending command is rejected atomically, without creating any record.
  await assert.rejects(()=>svc.push(w,{
   id:'legacy-clearing-'+crypto.randomUUID(),workspaceId:w,
   changes:[{entity:'debtClearings',id:'legacy-clr',expectedVersion:0,
    value:{id:'legacy-clr',clearingNumber:'CLR-2026-999',amount:1}}]
  }),/CLEARING_CREATION_REQUIRES_ATOMIC_ENDPOINT/);
  assert.equal(await get('debtClearings','legacy-clr'),undefined);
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

  // A modern workspace starts at CLR-00000001, and all internal
  // reversals/amendments retain the same public number.
  const rowsAfter=await snapshot();
  const allClearings=rowsAfter.filter(x=>x.entity==='debtClearings');
  assert.ok(allClearings.every(x=>/^CLR-\d{8}$/.test(x.value.clearingNumber)));
  const rootNumbers=allClearings.filter(x=>!x.value.reversesId&&!x.value.replacesId)
   .map(x=>x.value.clearingNumber).sort();
  assert.deepEqual(rootNumbers,[
   'CLR-00000001','CLR-00000002','CLR-00000003','CLR-00000004'
  ]);
  assert.equal((await transfer(r)).record.clearingNumber,'CLR-00000001');
  const later=await transfer({...r,requestId:crypto.randomUUID(),amount:1});
  assert.equal(later.record.clearingNumber,'CLR-00000005');
  assert.equal((await get('journalEntries',later.record.journalEntryId)).entryNumber,'JV-CLR-00000005');
 }finally{await pool.end()}
});


test('isolated PostgreSQL: historical CLR years become exactly eight digits with auditable migration, without balance changes', {skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url});
 const workspace='clearing-format-'+crypto.randomUUID();
 const now=new Date().toISOString();
 const seed=(entity,id,value)=>pool.query(
  'INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',
  [workspace,entity,id,value]);
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  await pool.query('INSERT INTO sync_workspaces(id,next_sequence) VALUES($1,1)',[workspace]);
  await seed('parties','p1',{id:'p1',name:'Customer',balance:700,type:'customer'});
  await seed('accounts','a1201',{id:'a1201',code:'1201',balance:700,type:'asset'});
  const raw=[
   {id:'a',number:'CLR-2026-001'},
   {id:'ar',number:'CLR-2026-001',reversesId:'a'},
   {id:'ae',number:'CLR-2026-001',replacesId:'a'},
   {id:'b',number:'CLR-2026-002'},
   {id:'c',number:'CLR-2027-001'}
  ];
  for(const item of raw){
   const suffix=item.reversesId?'-REV-'+item.id:item.replacesId?'-EDIT-'+item.id:'';
   const entry='JV-'+item.number+suffix;
   await seed('debtClearings',item.id,{
    id:item.id,clearingNumber:item.number,journalEntryNumber:entry,
    date:'2026-11-30',createdAt:now,transferVersion:2,
    journalEntryId:'entry-'+item.id,amount:50,
    ...(item.reversesId?{reversesId:item.reversesId}:{}),
    ...(item.replacesId?{replacesId:item.replacesId}:{})
   });
   await seed('journalEntries','entry-'+item.id,{
    id:'entry-'+item.id,entryNumber:entry,referenceType:'clearance',referenceId:item.id,
    accountTransferVersion:2,lines:[{accountCode:'2101',debit:50,credit:0},{accountCode:'1201',debit:0,credit:50}]
   });
  }
  const originalCommand={commandId:'prior-command',changes:[{entity:'debtClearings',id:'a',value:{clearingNumber:'CLR-2026-001'}}]};
  await pool.query(
   'INSERT INTO sync_commands(workspace,command_id,fingerprint,receipt) VALUES($1,$2,$3,$4)',
   [workspace,'prior-command','historic',originalCommand]);
  await pool.query(
   'INSERT INTO sync_events(workspace,sequence,command_id,changes) VALUES($1,1,$2,$3)',
   [workspace,'prior-command',JSON.stringify(originalCommand.changes)]);
  const before=(await pool.query(
   "SELECT entity,record_id,value FROM sync_records WHERE workspace=$1",
   [workspace])).rows;
  const preview=await migrateEightDigitClearingNumbers(pool,workspace,{apply:false});
  assert.equal(preview.dryRun,true);
  assert.deepEqual(preview.documents.map(x=>x.newNumber),
   ['CLR-00000001','CLR-00000002','CLR-00000003']);
  const result=await migrateEightDigitClearingNumbers(pool,workspace,{apply:true});
  assert.equal(result.changedCount,10);
  assert.equal(result.dryRun,false);
  const afterward=(await pool.query(
   "SELECT entity,record_id,value FROM sync_records WHERE workspace=$1",
   [workspace])).rows;
  const m=new Map(afterward.map(row=>[row.entity+':'+row.record_id,row.value]));
  for(const x of before){
   const newValue=m.get(x.entity+':'+x.record_id);
   if(!['debtClearings','journalEntries'].includes(x.entity))assert.deepEqual(newValue,x.value);
  }
  assert.deepEqual(raw.map(x=>m.get('debtClearings:'+x.id).clearingNumber),
   ['CLR-00000001','CLR-00000001','CLR-00000001','CLR-00000002','CLR-00000003']);
  assert.ok(raw.every(x=>{
   const doc=m.get('debtClearings:'+x.id),entry=m.get('journalEntries:entry-'+x.id);
   return entry.referenceId===x.id&&entry.entryNumber===doc.journalEntryNumber &&
    doc.amount===50&&doc.eightDigitFormatMigration.previousClearingNumber===x.number;
  }));
  const previous=(await pool.query('SELECT receipt FROM sync_commands WHERE workspace=$1 AND command_id=$2',
   [workspace,'prior-command'])).rows[0].receipt;
  assert.deepEqual(previous,originalCommand);
  const events=(await pool.query('SELECT sequence,command_id FROM sync_events WHERE workspace=$1 ORDER BY sequence',
   [workspace])).rows;
  assert.deepEqual(events.map(x=>x.command_id),['prior-command','clearing-eight-digit-format-20261206-v1']);
  assert.equal((await migrateEightDigitClearingNumbers(pool,workspace,{apply:true})).alreadyApplied,true);
  const proof=await verifyEightDigitClearingNumbers(pool,workspace);
  assert.equal(proof.verified,true);
  assert.equal(proof.documents,3);
  assert.equal(proof.recordCount,5);
  assert.equal(proof.linkedJournalCount,5);
  assert.equal(proof.nextNumber,'CLR-00000004');
 }finally{await pool.end();}
});

test('isolated PostgreSQL: two independent clearing discounts, replay, replacement and exact reversal', {skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url}),w='clearing-discounts-'+crypto.randomUUID(),svc=new SyncService(pool),date=new Date().toISOString().slice(0,10);
 const access={can:()=>true,canRead:()=>true,canChange:()=>true,profile:{fullName:'Admin'}};
 const seed=(entity,id,value)=>pool.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',[w,entity,id,value]);
 const snapshot=async()=>(await svc.bootstrap(w)).records;
 const get=async(e,id)=>(await snapshot()).find(r=>r.entity===e&&r.id===id)?.value;
 const transfer=r=>postAccountTransfer(svc,w,r,'admin',access);
 const input={requestId:crypto.randomUUID(),discountContract:1,date,source:{type:'customer',id:'customer-d'},target:{type:'supplier',id:'supplier-d'},amount:1000,sourceDiscount:50,targetDiscount:20,balanceSide:'debit',reason:'discounts',notes:''};
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[w]);
  await seed('parties','customer-d',{id:'customer-d',code:'CUST-0020',name:'Customer',type:'customer',balance:1500});
  await seed('parties','supplier-d',{id:'supplier-d',code:'SUP-0020',name:'Supplier',type:'supplier',balance:-1600});
  for(const [code,type,balance] of [['1201','asset',1500],['2101','liability',1600],['1101','asset',100]])
   await seed('accounts','a'+code,{code,type,balance,name:code});
  await seed('treasuries','cash',{id:'cash',name:'Cash',accountCode:'CASH-1101',type:'cash_box',status:'active',balance:100,currencyBalances:{ILS:100},transactions:[]});
  const cash=await get('treasuries','cash');
  const account=async code=>(await snapshot()).find(x=>x.entity==='accounts'&&x.value.code===code)?.value.balance;
  const mini=new TelegramMiniPos(pool,w,svc);
  mini.session=async()=>({telegramUserId:'123',user:{id:'admin'},access});
  const queued=await mini.queuedCommit('signed',input.requestId,'clearing',input,'123:admin');
  assert.equal(queued.voucherNumber,'CLR-00000001');
  assert.deepEqual(await mini.queuedCommit('signed',input.requestId,'clearing',input,'123:admin'),queued);
  const [original,concurrent,retry]=await Promise.all([transfer(input),transfer(input),transfer(input)]);
  assert.deepEqual(concurrent,original);assert.deepEqual(retry,original);
  assert.equal(original.record.id,queued.voucherId);
  assert.equal(original.record.transferVersion,3);assert.equal(original.record.sourceDiscount,50);assert.equal(original.record.targetDiscount,20);
  assert.deepEqual(await transfer(input),original);
  const afterFirst=await snapshot();
  assert.equal(afterFirst.filter(x=>x.entity==='debtClearings').length,1);
  assert.equal(afterFirst.filter(x=>x.entity==='journalEntries').length,1);
  await assert.rejects(transfer({...input,sourceDiscount:51}),/ACCOUNT_TRANSFER_REQUEST_REUSED/);
  await assert.rejects(transfer({...input,requestId:crypto.randomUUID(),discountContract:undefined}),/DISCOUNT_CONTRACT_REQUIRED/);
  assert.deepEqual(await snapshot(),afterFirst);
  assert.equal((await get('parties','customer-d')).balance,450);
  assert.equal((await get('parties','supplier-d')).balance,-580);
  assert.equal(await account('1201'),450);assert.equal(await account('2101'),580);
  assert.equal(await account('5299'),50);assert.equal(await account('4299'),20);
  const j=await get('journalEntries',original.record.journalEntryId);
  assert.equal(j.lines.length,4);assert.equal(j.lines.reduce((s,l)=>s+l.debit,0),1070);assert.equal(j.lines.reduce((s,l)=>s+l.credit,0),1070);
  const denied={requestId:crypto.randomUUID(),date,reversesId:original.record.id,reason:'old client',notes:''};
  await assert.rejects(transfer(denied),/DISCOUNT_CONTRACT_REQUIRED/);
  assert.deepEqual(await snapshot(),afterFirst);
  const edit={...input,requestId:crypto.randomUUID(),amount:800,sourceDiscount:10,targetDiscount:0,replacesId:original.record.id};
  const corrected=await transfer(edit);
  assert.deepEqual(await transfer(edit),corrected);assert.equal(corrected.record.clearingNumber,original.record.clearingNumber);
  assert.equal((await get('parties','customer-d')).balance,690);
  assert.equal((await get('parties','supplier-d')).balance,-800);
  assert.equal(await account('5299'),10);assert.equal(await account('4299'),0);
  const reverse={requestId:crypto.randomUUID(),date,discountContract:1,reversesId:corrected.record.id,reason:'cancel',notes:''};
  const reversal=await transfer(reverse);assert.deepEqual(await transfer(reverse),reversal);
  assert.equal((await get('parties','customer-d')).balance,1500);
  assert.equal((await get('parties','supplier-d')).balance,-1600);
  assert.equal(await account('1201'),1500);assert.equal(await account('2101'),1600);assert.equal(await account('5299'),0);assert.equal(await account('4299'),0);
  assert.deepEqual(await get('treasuries','cash'),cash);assert.equal(await account('1101'),100);
  assert.equal((await snapshot()).filter(x=>x.entity==='vouchers').length,0);
  await assert.rejects(transfer({...reverse,requestId:crypto.randomUUID()}),/ALREADY_REVERSED/);
  const fresh=await transfer({...input,requestId:crypto.randomUUID(),sourceDiscount:0,targetDiscount:0});
  assert.equal(fresh.record.transferVersion,2);assert.equal(fresh.record.clearingNumber,'CLR-00000002');
 }finally{await pool.query('DELETE FROM sync_workspaces WHERE id=$1',[w]).catch(()=>{});await pool.end();}
});

test('cash supplier: approve the screenshot amount exactly once; replacement, reversal, permissions and cash remain safe', {skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url}),w='cash-supplier-clearing-'+crypto.randomUUID(),svc=new SyncService(pool),date='2026-12-31';
 const access={can:()=>true,canRead:()=>true,canChange:()=>true,profile:{fullName:'Admin'}};
 const seed=(entity,id,value)=>pool.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',[w,entity,id,value]);
 const snapshot=async()=>(await svc.bootstrap(w)).records;
 const get=async(entity,id)=>(await snapshot()).find(r=>r.entity===entity&&r.id===id)?.value;
 const transfer=r=>postAccountTransfer(svc,w,r,'admin',access);
 const customer='ministry',supplier='pt-cash-supplier';
 const input={requestId:crypto.randomUUID(),date,source:{type:'customer',id:customer},target:{type:'supplier',id:supplier},amount:2353,balanceSide:'debit',reason:'تسوية',notes:''};
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[w]);
  const cashSupplier={id:supplier,code:'SUPP-0001',name:'مورد نقدي',type:'supplier',balance:0,openingBalance:0};
  await seed('parties',customer,{id:customer,code:'CUST-0020',name:'وزارة الأوقاف',type:'customer',balance:2378});
  await seed('parties',supplier,cashSupplier);
  await seed('parties','pt-cust-1',{id:'pt-cust-1',code:'CUST-0001',name:'زبون نقدي',type:'customer',balance:0,openingBalance:0});
  for(const [code,type,balance] of [['1201','asset',2378],['2101','liability',0],['1101','asset',100]])
   await seed('accounts','a'+code,{code,type,balance,name:code});
  await seed('treasuries','cash',{id:'cash',name:'Cash',accountCode:'CASH-1101',type:'cash_box',status:'active',balance:100,currencyBalances:{ILS:100},transactions:[]});
  const cash=await get('treasuries','cash');
  const account=async code=>(await snapshot()).find(x=>x.entity==='accounts'&&x.value.code===code)?.value.balance;
  const before=await snapshot();
  await assert.rejects(svc.push(w,{id:'forged-cash-supplier-'+crypto.randomUUID(),workspaceId:w,changes:[
   {entity:'parties',id:supplier,expectedVersion:1,value:{...cashSupplier,balance:2353}}]},'admin'),/CASH_SUPPLIER_IMMUTABLE/);
  await assert.rejects(transfer({...input,requestId:crypto.randomUUID(),source:{type:'customer',id:'pt-cust-1'}}),/CASH_CUSTOMER_IMMUTABLE/);
  await assert.rejects(postAccountTransfer(svc,w,{...input,requestId:crypto.randomUUID()},'denied',{...access,canChange:(entity)=>entity!=='parties'}),/PERMISSION_DENIED/);
  assert.deepEqual(await snapshot(),before);
  const [first,retry,retry2]=await Promise.all([transfer(input),transfer(input),transfer(input)]);
  assert.deepEqual(retry,first);assert.deepEqual(retry2,first);
  assert.equal((await get('parties',customer)).balance,25);
  assert.deepEqual(await get('parties',supplier),{...cashSupplier,balance:2353});
  assert.equal(await account('1201'),25);assert.equal(await account('2101'),-2353);
  const journal=await get('journalEntries',first.record.journalEntryId);
  assert.equal(journal.lines.find(l=>l.counterpartyId===supplier).debit,2353);
  assert.equal(journal.lines.find(l=>l.counterpartyId===customer).credit,2353);
  assert.equal((await snapshot()).filter(x=>x.entity==='debtClearings').length,1);
  assert.equal((await snapshot()).filter(x=>x.entity==='journalEntries').length,1);
  await assert.rejects(transfer({...input,amount:2354}),/REQUEST_REUSED/);
  const edit={...input,requestId:crypto.randomUUID(),amount:2300,discountContract:1,sourceDiscount:25,targetDiscount:10,replacesId:first.record.id};
  const corrected=await transfer(edit);assert.deepEqual(await transfer(edit),corrected);
  assert.equal(corrected.record.clearingNumber,first.record.clearingNumber);
  assert.equal((await get('parties',customer)).balance,53);
  assert.deepEqual(await get('parties',supplier),{...cashSupplier,balance:2310});
  assert.equal(await account('1201'),53);assert.equal(await account('2101'),-2310);
  const reversal={requestId:crypto.randomUUID(),date,discountContract:1,reversesId:corrected.record.id,reason:'عكس',notes:''};
  const undone=await transfer(reversal);assert.deepEqual(await transfer(reversal),undone);
  assert.equal((await get('parties',customer)).balance,2378);assert.deepEqual(await get('parties',supplier),cashSupplier);
  assert.equal(await account('1201'),2378);assert.equal(await account('2101'),0);
  assert.equal(await account('5299'),0);assert.equal(await account('4299'),0);
  // Telegram's queue uses the same trusted central path; credit the cash supplier.
  const opposite={...input,requestId:crypto.randomUUID(),source:input.target,target:input.source,amount:100};
  const mini=new TelegramMiniPos(pool,w,svc);mini.session=async()=>({telegramUserId:'123',user:{id:'admin'},access});
  const queued=await mini.queuedCommit('signed',opposite.requestId,'clearing',opposite,'123:admin');
  const credited=await transfer(opposite);assert.equal(queued.voucherId,credited.record.id);
  assert.equal((await get('parties',customer)).balance,2478);assert.deepEqual(await get('parties',supplier),{...cashSupplier,balance:-100});
  assert.equal(await account('1201'),2478);assert.equal(await account('2101'),100);
  await transfer({requestId:crypto.randomUUID(),date,reversesId:credited.record.id,reason:'عكس',notes:''});
  assert.equal((await get('parties',customer)).balance,2378);assert.deepEqual(await get('parties',supplier),cashSupplier);
  assert.equal(await account('1201'),2378);assert.equal(await account('2101'),0);
  assert.deepEqual(await get('treasuries','cash'),cash);assert.equal(await account('1101'),100);
  assert.equal((await snapshot()).filter(x=>x.entity==='vouchers').length,0);
 }finally{await pool.query('DELETE FROM sync_workspaces WHERE id=$1',[w]).catch(()=>{});await pool.end();}
});
