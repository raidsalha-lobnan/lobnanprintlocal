import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import pg from 'pg';
import {createHash} from 'node:crypto';
import {stableJson} from '../settings-field-patch.mjs';
import {SyncService} from '../sync-service.mjs';
import {TelegramMiniPos} from '../telegram-mini-pos.mjs';
import {miniFinancialChanges} from '../telegram-mini-purchase-posting.mjs';
import {buildExpensePosting,expenseCommandId} from '../expense-posting-builder.compiled.mjs';
const url=process.env.TEST_DATABASE_URL;
const at='2026-12-03T10:00:00Z',date='2026-12-03',id='exp-one';
const a=(code,type,balance=0)=>({code,type,name:code,balance});
const cash={id:'treasury-cash-main',accountCode:'CASH-1101',name:'Cash',type:'cash_box',status:'active',isDefault:true,balance:1350,currencyBalances:{ILS:1000,USD:100},transactions:[{id:'cash-opening-usd',type:'deposit',currency:'USD',amount:100,baseAmount:350}]};
const bank={id:'bank',accountCode:'CASH-1102',name:'Bank',type:'bank_account',status:'active',isDefault:false,balance:350,currencyBalances:{USD:100},transactions:[{id:'bank-opening-usd',type:'deposit',currency:'USD',amount:100,baseAmount:350}]};
const rows={accounts:[a('1101','asset',1350),a('1102','asset',350),a('5202','expense'),a('5203','expense')].map(value=>({id:'a'+value.code,value,version:1})),treasuries:[cash,bank].map(value=>({id:value.id,value,version:1})),expenses:[],journalEntries:[],vouchers:[]};
const payment=(amount,treasuryCode='CASH-1101',method='cash')=>({amount,treasuryCode,method});
const create={kind:'create',id,data:{date,amount:100,currency:'USD',currencySymbol:'$',exchangeRate:3.5,expenseAccountCode:'5202',expenseAccountName:'Utilities',category:'utilities',categoryName:'Utilities',beneficiary:'Provider',notes:'Test',paymentMethod:'cash',treasuryAccountCode:'CASH-1101',treasuryName:'Cash'},payment:payment(40)};
test('expense recognition, partial payment and isolated original currency',()=>{
 const changes=buildExpensePosting(rows,create,at),get=(e,id)=>changes.find(c=>c.entity===e&&(!id||c.id===id))?.value;
 assert.equal(get('expenses').remainingAmount,60);assert.equal(get('expenses').baseRemainingAmount,210);
 assert.equal(get('accounts','a5202').balance,350);assert.equal(get('accounts','account-accrued-expenses-2190').balance,210);
 assert.equal(get('treasuries',cash.id).currencyBalances.USD,60);assert.equal(get('treasuries',cash.id).currencyBalances.ILS,1000);
 assert.equal(get('vouchers').amount,40);assert.equal(get('vouchers').baseAmount,140);
 assert.equal(rows.treasuries[0].value.balance,1350);
 assert.throws(()=>buildExpensePosting(rows,{...create,payment:payment(101)},at),/EXPENSE_PAYMENT_EXCEEDS_DUE/);
});
test('PostgreSQL expense lifecycle, settlement, reclassification, refund, replay and rollback',{skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url}),w='ci-expense-'+crypto.randomUUID(),svc=new SyncService(pool);
 const snapshot=async()=>(await svc.bootstrap(w)).records;
 const get=async(e,id)=>(await snapshot()).find(r=>r.entity===e&&r.id===id)?.value;
 const build=async op=>{const grouped={};for(const r of await snapshot())(grouped[r.entity]??=[]).push(r);return {id:expenseCommandId(op),workspaceId:w,changes:buildExpensePosting(grouped,op,at).map(c=>({...c,expectedVersion:grouped[c.entity]?.find(r=>r.id===c.id)?.version??0}))}};
 const post=async op=>{const cmd=await build(op);const r=await svc.push(w,cmd);assert.deepEqual(await svc.push(w,cmd),r)};
 try{
 await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
 await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[w]);
 for(const [e,rs] of Object.entries(rows))for(const r of rs)await pool.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',[w,e,r.id,r.value]);
 const bad=await build(create);bad.changes.find(c=>c.entity==='accounts'&&c.id==='a5202').value.balance=999;
 await assert.rejects(svc.push(w,bad),/EXPENSE_EFFECT_MISMATCH/);assert.equal(await get('expenses',id),undefined);
 await post(create);
 assert.equal((await get('expenses',id)).invoiceNumber,'EXP-00000001');
 assert.equal((await get('accounts','a5202')).balance,350);
 assert.equal((await get('accounts','account-accrued-expenses-2190')).balance,210);
 await assert.rejects(build({kind:'settle',id,requestId:'bad-rate',date,payment:{...payment(60,'CASH-1102','bank_transfer'),actualRate:0}}),/EXPENSE_ACTUAL_RATE_REQUIRED/);
 await post({kind:'settle',id,requestId:'second',date,payment:{...payment(60,'CASH-1102','bank_transfer'),actualRate:3.5}});
 assert.equal((await get('expenses',id)).status,'paid');
 assert.equal((await get('accounts','a5202')).balance,350);
 assert.equal((await get('accounts','account-accrued-expenses-2190')).balance,0);
 assert.equal((await get('treasuries',bank.id)).currencyBalances.USD,40);
 await post({kind:'reclassify',id,requestId:'classify',date,expenseAccountCode:'5203',reason:'correct classification'});
 assert.equal((await get('accounts','a5202')).balance,0);assert.equal((await get('accounts','a5203')).balance,350);
 const reverse={kind:'reverse',id,requestId:'reverse-one',date,reason:'refund confirmed',reversalKind:'refund',confirmed:true,actualRate:3.5};
 await assert.rejects(build({...reverse,confirmed:false}),/EXPENSE_REVERSAL_CONFIRMATION_REQUIRED/);
 await post(reverse);
 assert.equal((await get('expenses',id)).status,'reversed');
 assert.equal((await get('accounts','a5203')).balance,0);assert.equal((await get('accounts','account-accrued-expenses-2190')).balance,0);
 assert.equal((await get('treasuries',cash.id)).currencyBalances.USD,100);assert.equal((await get('treasuries',cash.id)).currencyBalances.ILS,1000);
 assert.equal((await get('treasuries',bank.id)).currencyBalances.USD,100);
 assert.equal((await get('accounts','a1101')).balance,1350);assert.equal((await get('accounts','a1102')).balance,350);
 const all=await snapshot(),journals=all.filter(r=>r.entity==='journalEntries');
 assert.equal(journals.length,7);assert.ok(journals.every(r=>Math.round(r.value.lines.reduce((s,l)=>s+l.debit-l.credit,0)*100)===0));
 assert.equal(all.filter(r=>r.entity==='vouchers').length,4);
 const historical=all.find(r=>r.entity==='journalEntries'&&r.id==='je-exp-one');
 assert.equal(historical.value.lines[0].debit,350);
 await assert.rejects(svc.push(w,{id:'legacy-change',workspaceId:w,changes:[{entity:'expenses',id,expectedVersion:(await snapshot()).find(r=>r.entity==='expenses'&&r.id===id).version,value:{...(await get('expenses',id)),amount:0}}]}),/EXPENSE_REQUIRES_UPDATED_ATOMIC_CLIENT/);
 const unpaid={...create,id:'exp-unpaid',data:{...create.data,amount:200,expenseFormVersion:1,category:'rent',categoryName:'إيجارات ومقرات',expenseDetails:[{description:'Rent',quantity:2,unitPrice:100,total:200,notes:'Line note'}],notes:'General note'},payment:undefined};
 await post(unpaid);assert.equal((await get('expenses','exp-unpaid')).invoiceNumber,'EXP-00000002');
 assert.equal((await get('expenses','exp-unpaid')).expenseDetails[0].notes,'Line note');assert.equal((await get('expenses','exp-unpaid')).notes,'General note');assert.equal((await get('accounts','account-accrued-expenses-2190')).balance,700);
 await post({kind:'reverse',id:'exp-unpaid',requestId:'reverse-unpaid',date,reason:'erroneous bill',reversalKind:'entry_error',confirmed:true});
 assert.equal((await get('accounts','account-accrued-expenses-2190')).balance,0);
 assert.equal((await get('accounts','a5202')).balance,0);
 console.log('EXPENSE_PG_VERIFIED '+JSON.stringify({expenseRecognition:350,partialPaid:140,remaining:210,fullySettled:true,refundOriginalCurrency:true,reclassified:true,noDuplicate:true,rollback:true}));
 }finally{await pool.end()}
});

test('existing authenticated Telegram supplier expense is accepted while public legacy bundle is rejected',{skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url}),w='ci-expense-mini-'+crypto.randomUUID(),svc=new SyncService(pool);
 const supplier={id:'vendor',name:'Vendor',type:'supplier',code:'SUPP-0001',balance:0};
 const item={id:'sku',name:'Maintenance service',code:'SRV-0001',unit:'piece',category:'services',stockQuantity:0,purchasePrice:0};
 const values=[...rows.accounts.map(r=>['accounts',r.id,r.value]),['accounts','a2101',a('2101','liability')],['parties',supplier.id,supplier],['inventory',item.id,item],...rows.treasuries.map(r=>['treasuries',r.id,r.value])];
 const row=(entity,id,value)=>({entity,record_id:id,version:1,value});
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[w]);
  for(const [entity,id,value] of values)await pool.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',[w,entity,id,value]);
  const draftId=crypto.randomUUID();
  const body={documentType:'expense',date,customerId:supplier.id,counterpartyKind:'supplier',expenseAccountCode:'5202',expenseCategory:'maintenance',paymentMethod:'credit',paidAmount:0,cashPaidAmount:0,bankPaidAmount:0,overallDiscount:0,notes:'Test maintenance',items:[{itemId:item.id,quantity:1,unitPrice:50,hasDimensions:false,notes:''}]};
  const {command,id}=miniFinancialChanges({workspace:w,body,draftId,createdAt:at,documentNumber:'EXP-00000001',supplierRow:row('parties',supplier.id,supplier),stockRows:[row('inventory',item.id,item)],accountRows:values.filter(v=>v[0]==='accounts').map(v=>row(...v)),treasuryRows:values.filter(v=>v[0]==='treasuries').map(v=>row(...v)),vatRate:0,actor:{id:'admin'}});
  await assert.rejects(svc.push(w,command),/EXPENSE_REQUIRES_UPDATED_ATOMIC_CLIENT/);
  const r=await svc.withTx(client=>svc.pushInTx(w,command,'admin',client,null,true));
  assert.equal(r.changes.find(x=>x.entity==='expenses'&&x.id===id).value.amount,50);
  const snap=(await svc.bootstrap(w)).records;
  assert.equal(snap.find(x=>x.entity==='accounts'&&x.id==='a5202').value.balance,50);
  assert.equal(snap.find(x=>x.entity==='accounts'&&x.id==='a2101').value.balance,50);
  assert.equal(snap.find(x=>x.entity==='parties'&&x.id===supplier.id).value.balance,-50);
  assert.equal(snap.filter(x=>x.entity==='stockMovements').length,0);
 }finally{await pool.end()}
});

test('foreign expense settlement uses historical liability and cash carrying cost separately; refund at actual rate',{skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url}),w='ci-expense-fx-'+crypto.randomUUID(),svc=new SyncService(pool);
 const snapshot=async()=>(await svc.bootstrap(w)).records;
 const get=async(e,id)=>(await snapshot()).find(r=>r.entity===e&&r.id===id)?.value;
 const post=async op=>{const grouped={};for(const r of await snapshot())(grouped[r.entity]??=[]).push(r);const cmd={id:expenseCommandId(op),workspaceId:w,changes:buildExpensePosting(grouped,op,at).map(c=>({...c,expectedVersion:grouped[c.entity]?.find(r=>r.id===c.id)?.version??0}))};const r=await svc.push(w,cmd);assert.deepEqual(await svc.push(w,cmd),r)};
 try{
 await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
 await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[w]);
 for(const [e,rs] of Object.entries(rows))for(const r of rs){
  const v=r.id===cash.id?{...r.value,currency:'ILS',balance:1380,transactions:[{id:'cash-opening-usd',type:'deposit',currency:'USD',amount:100,baseAmount:380}]}:r.id==='a1101'?{...r.value,balance:1380}:r.value;
  await pool.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',[w,e,r.id,v]);
 }
 await post({...create,id:'fx-exp',payment:undefined});
 await post({kind:'settle',id:'fx-exp',requestId:'fx-settlement',date,payment:{...payment(100),actualRate:3.6}});
 const e=await get('expenses','fx-exp');
 assert.equal(e.basePaidAmount,350);assert.equal(e.baseRemainingAmount,0);assert.equal(e.settlements[0].actualBaseAmount,360);assert.equal(e.settlements[0].cashBookAmount,380);
 assert.equal((await get('accounts','a5202')).balance,350);
 assert.equal((await get('accounts','account-accrued-expenses-2190')).balance,0);
 assert.equal((await get('accounts','account-fx-5298')).balance,30);
 assert.deepEqual((await get('treasuries',cash.id)).currencyBalances,{ILS:1000,USD:0});
 assert.equal((await get('accounts','a1101')).balance,1000);
 await post({kind:'reverse',id:'fx-exp',requestId:'fx-refund',date,reason:'actual refund',reversalKind:'refund',confirmed:true,actualRate:3.7});
 assert.deepEqual((await get('treasuries',cash.id)).currencyBalances,{ILS:1000,USD:100});
 assert.equal((await get('accounts','a1101')).balance,1370);
 assert.equal((await get('accounts','a5202')).balance,0);
 assert.equal((await get('accounts','account-fx-4198')).balance,20);
 assert.equal((await get('accounts','account-accrued-expenses-2190')).balance,0);
 console.log('FX_EXPENSE_VERIFIED: historical 350, payment market 360, cash carrying 380, refund 370; net realized loss 10; native USD restored');
 }finally{await pool.end()}
});

test('new expense invoice discounts, currency, initial evidence and later official voucher', {skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url}),w='ci-expense-v2-'+crypto.randomUUID(),svc=new SyncService(pool);
 const snapshot=async()=>(await svc.bootstrap(w)).records;
 const get=async(e,id)=>(await snapshot()).find(r=>r.entity===e&&r.id===id)?.value;
 const post=async op=>{const grouped={};for(const r of await snapshot())(grouped[r.entity]??=[]).push(r);const cmd={id:expenseCommandId(op),workspaceId:w,changes:buildExpensePosting(grouped,op,at).map(c=>({...c,expectedVersion:grouped[c.entity]?.find(r=>r.id===c.id)?.version??0}))};const r=await svc.push(w,cmd);assert.deepEqual(await svc.push(w,cmd),r)};
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[w]);
  for(const [e,rs] of Object.entries(rows))for(const r of rs)await pool.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',[w,e,r.id,r.value]);
  const newId='exp-v2';
  const draft={...create,id:newId,data:{...create.data,expenseFormVersion:2,category:'rent',categoryName:'إيجارات ومقرات',subtotal:110,overallDiscountAmount:5,amount:100,taxInvoiceNumber:'100',paymentReceiptNote:'Initial',expenseDetails:[{description:'Rent',quantity:2,unitPrice:55,gross:110,discount:5,total:105,notes:'January'}]},payment:{...payment(40),notes:'Initial'}};
  await post(draft);
  const initial=await get('expenses',newId);
  assert.equal(initial.invoiceNumber,'EXP-00000001');assert.equal(initial.amount,100);assert.equal(initial.subtotal,110);assert.equal(initial.remainingAmount,60);assert.equal(initial.expenseDetails[0].total,105);assert.equal(initial.paymentReceiptNote,'Initial');
  assert.equal((await get('vouchers','pay-'+newId)).expensePaymentOrigin,'initial');
  const oldJ=await get('journalEntries','je-'+newId),oldV=await get('vouchers','pay-'+newId),oldCash=await get('treasuries',cash.id);
  const data={category:'maintenance',beneficiary:'Updated provider',notes:'Updated notes',taxInvoiceNumber:'101',expenseDetails:[{description:'Maintenance',quantity:1,unitPrice:120,discount:5,notes:'Line note'}],overallDiscountAmount:5};
  const revise={kind:'revise',id:newId,requestId:'revise-v2',date,data};
  await post(revise);
  const revised=await get('expenses',newId);
  assert.equal(revised.amount,110);assert.equal(revised.remainingAmount,70);assert.equal(revised.baseRemainingAmount,245);assert.equal(revised.invoiceNumber,initial.invoiceNumber);assert.equal(revised.exchangeRate,3.5);assert.equal(revised.paidAmount,40);
  assert.equal((await get('accounts','a5202')).balance,0);assert.equal((await get('accounts','a5203')).balance,385);assert.equal((await get('accounts','account-accrued-expenses-2190')).balance,245);
  assert.deepEqual(await get('journalEntries','je-'+newId),oldJ);assert.deepEqual(await get('vouchers','pay-'+newId),oldV);assert.deepEqual(await get('treasuries',cash.id),oldCash);
  await assert.rejects(post({...revise,requestId:'below-paid',data:{...data,expenseDetails:[{description:'Invalid',quantity:1,unitPrice:10}],overallDiscountAmount:0}}),/EXPENSE_REVISION_BELOW_SETTLED_AMOUNT/);
  await post({...revise,requestId:'restore-v2',data:{category:'rent',beneficiary:'Provider',notes:'Test',taxInvoiceNumber:'100',expenseDetails:draft.data.expenseDetails,overallDiscountAmount:5}});
  const journalCount=(await snapshot()).filter(r=>r.entity==='journalEntries').length;
  await post({...revise,requestId:'note-v2',data:{category:'rent',beneficiary:'Provider',notes:'New note only',taxInvoiceNumber:'100',expenseDetails:draft.data.expenseDetails,overallDiscountAmount:5}});
  assert.equal((await snapshot()).filter(r=>r.entity==='journalEntries').length,journalCount);
  assert.equal((await get('expenses',newId)).notes,'New note only');

  await post({kind:'settle',id:newId,requestId:'v2-second',date,payment:{...payment(60,'CASH-1102','bank_transfer'),actualRate:3.6,notes:'Bank transfer'}});
  const settled=await get('expenses',newId),v=await get('vouchers','pay-v2-second');
  assert.equal(v.expensePaymentOrigin,'settlement');assert.equal(v.voucherNumber,'PAY-00000001');assert.equal(v.paymentNotes,'Bank transfer');
  assert.equal(settled.settlements[1].voucherNumber,v.voucherNumber);assert.equal(settled.remainingAmount,0);assert.equal(settled.basePaidAmount,350);
  assert.equal((await get('treasuries',bank.id)).transactions.find(t=>t.referenceId===v.id).voucherNumber,v.voucherNumber);
  assert.equal((await get('treasuries',bank.id)).currencyBalances.USD,40);
  assert.equal((await get('accounts','a5202')).balance,350);
  assert.equal((await get('accounts','account-accrued-expenses-2190')).balance,0);
  assert.equal((await get('expenses',newId)).expenseDetails[0].notes,'January');
 }finally{await pool.end()}
});


test('Telegram employee credit and named customer expense commit and replay against PostgreSQL without duplicate ledger or treasury effects',{skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url}),w='ci-mini-parity-'+crypto.randomUUID(),svc=new SyncService(pool);
 const seed=(entity,id,value)=>pool.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',[w,entity,id,value]);
 const snapshot=async()=>(await svc.bootstrap(w)).records;
 const get=async(e,id)=>(await snapshot()).find(r=>r.entity===e&&r.id===id)?.value;
 const emp={id:'employee-x',name:'Employee',status:'active'},customer={id:'customer-x',name:'Customer',type:'customer',code:'CUST-0020',balance:100};
 const stock={id:'item-x',name:'Paper',code:'PRI-0020',category:'printing',unit:'piece',stockQuantity:20,purchasePrice:2,sellingPrice:10,warehouseStock:{wh:20},warehouseStocks:{main:20}};
 const access={can:()=>true,canRead:()=>true,canChange:()=>true,profile:{id:'admin',roleId:'admin'}};
 const mini=new TelegramMiniPos(pool,w,svc);
 mini.session=async()=>({telegramUserId:'123',user:{id:'admin',name:'Admin',branchId:'b1'},access});
 const post=async(kind,party,counterpartyKind,qty,price,paid)=>{
  const draft=crypto.randomUUID(),body={documentType:kind,date,customerId:party.id,counterpartyKind,overallDiscount:0,paymentMethod:paid?'cash':'credit',paidAmount:paid,cashPaidAmount:paid,bankPaidAmount:0,items:[{itemId:stock.id,quantity:qty,unitPrice:price,hasDimensions:false}],expenseAccountCode:'5202',expenseCategory:'maintenance'};
  const first=await mini.queuedCommit('signed',draft,'invoice',body,'123:admin');
  const before=await snapshot();
  const replay=await mini.queuedCommit('signed',draft,'invoice',body,'123:admin');
  assert.equal(replay.invoiceId,first.invoiceId);assert.equal(replay.alreadyPosted,true);
  assert.deepEqual(await snapshot(),before);return first;
 };
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[w]);
  await seed('employees',emp.id,emp);await seed('parties',customer.id,customer);await seed('inventory',stock.id,stock);
  await seed('warehouses','wh',{id:'wh',name:'main',status:'active',branchId:'b1'});
  await seed('treasuries',cash.id,{...cash,balance:100,currencyBalances:{ILS:100},transactions:[]});
  for(const [code,type,balance] of [['1104','asset',0],['1201','asset',100],['2101','liability',0],['1101','asset',100],['1102','asset',0],['4101','revenue',0],['5101','expense',0],['1301','asset',40],['5202','expense',0],['2103','asset',0]])await seed('accounts','a'+code,{...a(code,type,balance),id:'a'+code});
  const sale=await post('sale',emp,'employee',2,10,0);
  assert.equal((await get('invoices',sale.invoiceId)).remainingAmount,20);
  assert.equal((await get('accounts','a1104')).balance,20);
  assert.equal((await get('treasuries',cash.id)).balance,100);
  assert.equal((await snapshot()).filter(r=>r.entity==='vouchers').length,0);
  const purchase=await post('purchase',emp,'employee',2,5,3);
  assert.equal((await get('purchases',purchase.invoiceId)).remainingAmount,7);
  assert.equal((await get('accounts','a1104')).balance,13);
  assert.equal((await get('treasuries',cash.id)).balance,97);
  const expense=await post('expense',customer,'customer',1,50,10);
  assert.equal((await get('expenses',expense.invoiceId)).remainingAmount,40);
  assert.equal((await get('parties',customer.id)).balance,60);
  assert.equal((await get('accounts','a1201')).balance,60);
  assert.equal((await get('treasuries',cash.id)).balance,87);
  assert.equal((await snapshot()).filter(r=>r.entity==='vouchers').length,2);
  assert.equal((await get('inventory',stock.id)).stockQuantity,20);
  // Activate a second existing stock partition, then exercise the version-2
  // Mini API with native USD and a real ILS settlement in the same workspace.
  await seed('warehouses','wh2',{id:'wh2',name:'second',status:'active',branchId:'b1'});
  await seed('settings','global',{currencies:[{code:'USD',name:'Dollar',symbol:'$',rateAgainstBase:4}],vatRate:0});
  const currentStock=await get('inventory',stock.id);
  await pool.query("UPDATE sync_records SET value=$4 WHERE workspace=$1 AND entity=$2 AND record_id=$3",[w,'inventory',stock.id,{...currentStock,warehouseStock:{wh:12,wh2:8},warehouseStocks:{main:12,second:8}}]);
  const fxPost=async(kind,party,type,price,cashAmount,quantity=1)=>{
   const draft=crypto.randomUUID(),body={documentType:kind,date,customerId:party.id,counterpartyKind:type,financialContract:2,currency:'USD',exchangeRate:4,cashCurrency:'USD',cashExchangeRate:4,bankCurrency:'ILS',bankExchangeRate:1,warehouseId:'wh2',cashPaidAmount:cashAmount,bankPaidAmount:0,expenseAccountCode:'5202',expenseCategory:'maintenance',items:[{itemId:stock.id,quantity,unitPrice:price,hasDimensions:false}]};
   const first=await mini.queuedCommit('signed',draft,'invoice',body,'123:admin');
   const before=await snapshot(),again=await mini.queuedCommit('signed',draft,'invoice',body,'123:admin');
   assert.equal(again.alreadyPosted,true);assert.equal(again.invoiceId,first.invoiceId);assert.deepEqual(await snapshot(),before);
   return first;
  };
  const fxSale=await fxPost('sale',customer,'customer',10,3);
  assert.equal((await get('invoices',fxSale.invoiceId)).basePaidAmount,12);
  assert.equal((await get('treasuries',cash.id)).currencyBalances.USD,3);
  assert.deepEqual((await get('inventory',stock.id)).warehouseStock,{wh:12,wh2:7});
  assert.equal((await get('parties',customer.id)).balance,88);
  const fxPurchase=await fxPost('purchase',emp,'employee',5,1,2);
  assert.equal((await get('purchases',fxPurchase.invoiceId)).baseTotalAmount,40);
  assert.equal((await get('treasuries',cash.id)).currencyBalances.USD,2);
  assert.deepEqual((await get('inventory',stock.id)).warehouseStock,{wh:12,wh2:9});
  assert.equal((await get('accounts','a1104')).balance,-23);
  const voucherDraft=crypto.randomUUID(),vbody={type:'receipt',partyId:customer.id,date,amount:2,discount:1,method:'cash',financialContract:2,currency:'USD',exchangeRate:4};
  const v=await mini.queuedCommit('signed',voucherDraft,'voucher',vbody,'123:admin');
  assert.equal((await get('vouchers',v.voucherId)).baseAmount,8);
  assert.equal((await get('treasuries',cash.id)).currencyBalances.USD,4);
  assert.equal((await get('parties',customer.id)).balance,76);
  const snap=await snapshot();
  assert.equal((await mini.queuedCommit('signed',voucherDraft,'voucher',vbody,'123:admin')).alreadyPosted,true);
  assert.deepEqual(await snapshot(),snap);
 }finally{await pool.query('DELETE FROM sync_workspaces WHERE id=$1',[w]).catch(()=>{});await pool.end();}
});

test('PostgreSQL custom expense types are versioned, reject missing accounts and preserve the historical mapping', {skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url}),w='ci-expense-types-'+crypto.randomUUID(),svc=new SyncService(pool);
 const snapshot=async()=>(await svc.bootstrap(w)).records;
 const get=async(entity,id)=>(await snapshot()).find(r=>r.entity===entity&&r.id===id)?.value;
 const type={id:'expense-type-custom',label:'Custom operating cost',code:'5203',active:true};
 const patch=async(registry,old,version)=>{
  const command={id:crypto.randomUUID(),workspaceId:w,changes:[{entity:'settings',id:'global',expectedVersion:version,value:{
    id:'global',_settingsPatchV1:true,before:{expenseCategoryRegistry:createHash('sha256').update(stableJson(old)).digest('hex')},changes:{expenseCategoryRegistry:registry}
  }}]};
  return svc.push(w,command);
 };
 const post=async(op)=>{const grouped={};for(const r of await snapshot())(grouped[r.entity]??=[]).push(r);
  const cmd={id:expenseCommandId(op),workspaceId:w,changes:buildExpensePosting(grouped,op,at).map(c=>({...c,expectedVersion:grouped[c.entity]?.find(r=>r.id===c.id)?.version??0}))};
  const result=await svc.push(w,cmd);assert.deepEqual(await svc.push(w,cmd),result);return result;
 };
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  await pool.query(await fs.readFile(new URL('../catalog-registry-v2.sql',import.meta.url),'utf8'));
  await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[w]);
  for(const [entity,rs] of Object.entries(rows))for(const r of rs)await pool.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',[w,entity,r.id,r.value]);
  await pool.query("INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,'settings','global',1,$2)",[w,{id:'global',phone:'123'}]);
  await assert.rejects(patch([{...type,code:'5207'}],undefined,1),/EXPENSE_CATEGORY_ACCOUNT_INVALID/);
  assert.equal((await get('settings','global')).expenseCategoryRegistry,undefined);
  await patch([type],undefined,1);
  assert.deepEqual((await get('settings','global')).expenseCategoryRegistry,[type]);
  assert.equal((await get('settings','global')).phone,'123');
  const op={kind:'create',id:'exp-custom-type',data:{...create.data,date,currency:'ILS',exchangeRate:1,currencySymbol:'₪',amount:20,expenseFormVersion:2,
   expenseDetails:[{description:'Permanent line',quantity:2,unitPrice:10,total:20}],subtotal:20,overallDiscountAmount:0,category:type.id,categoryName:type.label,
   expenseAccountCode:type.code,expenseAccountName:type.code,paymentMethod:'credit',treasuryAccountCode:'',treasuryName:''}};
  await post(op);
  assert.equal((await get('expenses',op.id)).categoryName,type.label);
  assert.equal((await get('accounts','a5203')).balance,20);
  await patch([{...type,active:false,label:'Archived',code:'5202'}],[type],2);
  await post({kind:'revise',id:op.id,requestId:'custom-note',date,data:{category:type.id,beneficiary:'New description',notes:'updated',expenseDetails:op.data.expenseDetails,overallDiscountAmount:0}});
  assert.equal((await get('expenses',op.id)).categoryName,type.label);
  assert.equal((await get('expenses',op.id)).expenseAccountCode,type.code);
  assert.equal((await get('accounts','a5203')).balance,20);
  await assert.rejects(post({...op,id:'exp-inactive-custom'}),/EXPENSE_FIELDS_INVALID/);
 }finally{await pool.end()}
});
