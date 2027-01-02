import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {SyncService} from '../sync-service.mjs';
import {authorizeCommand} from '../access-policy.mjs';

const database=process.env.TEST_DATABASE_URL;
const id=(n)=>'cheque-'+n;
const day='2026-12-05',due='2027-01-05',cleared='2027-01-06';
test('REAL isolated PostgreSQL cheque lifecycle, cross-device version guards, no bank movement before clearance and idempotency',
 {skip:!database},async()=>{
 const pool=new pg.Pool({connectionString:database,max:5});
 const service=new SyncService(pool),workspace='cheque-test-one';
 try{
  await pool.query(await readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[workspace]);
  const seed=(entity,value)=>pool.query(
   'INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4::jsonb)',
   [workspace,entity,value.id,JSON.stringify(value)]);
  await seed('parties',{id:'customer-one',code:'CUST-0099',name:'عميل تجريبي',type:'customer',balance:8000});
  await seed('parties',{id:'supplier-one',code:'SUPP-0099',name:'مورد تجريبي',type:'supplier',balance:-7000});
  for(const [code,balance,type] of [['1201',8000,'asset'],['2101',7000,'liability'],['1102',5000,'asset']])
   await seed('accounts',{id:'account-'+code,code,name:'موجود',type,balance});
  await seed('treasuries',{id:'bank-one',accountCode:'CASH-1102',name:'البنك الإسلامي التجريبي',
   type:'bank_app',status:'active',balance:5000,currency:'ILS',currencyBalances:{ILS:5000},transactions:[]});
  const record=async(entity,key)=>(
   await pool.query('SELECT version,value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3',
    [workspace,entity,key])).rows[0]||null;
  let commandN=0;
  const push=async(kind,chequeId,expectedVersion,extra={},commandId)=>{
   const n=++commandN,aid=commandId||'cheque-action-test-'+n;
   const action={id:aid,kind,chequeId,expectedChequeVersion:expectedVersion,branchId:'br-1',
    date:['clear_incoming','clear_outgoing','clear_endorsed','return_incoming','return_outgoing'].includes(kind)?cleared:day,
    ...extra};
   const command={id:'test-cheque-command-'+aid,workspaceId:workspace,
    changes:[{entity:'chequeActions',id:aid,expectedVersion:0,value:action}]};
   const receipt=await service.push(workspace,command,'accountant-one');
   return {receipt,command,action};
  };
  const receive=async(key,amount,number)=>push('receive',key,0,{
   amount,chequeNumber:number,bankName:'البنك الإسلامي',drawerName:'ساحب أصلي',date:day,
   dueDate:due,currency:'ILS',customerId:'customer-one',branchId:'br-1'});
  const bank=async()=> (await record('treasuries','bank-one')).value.balance;
  const acc=async(code)=> (await record('accounts','account-'+code)||
   await record('accounts','system-cheque-account-'+code))?.value.balance;
  const pt=async(id)=> (await record('parties',id)).value.balance;
  const wrongBranchAction={id:'bad-scope-action',chequeId:'bad-scope-cheque',
   kind:'receive',date:day,branchId:'br-other',expectedChequeVersion:0,
   amount:10,chequeNumber:'BANK-X',bankName:'اختبار',drawerName:'عميل',
   dueDate:due,currency:'ILS',customerId:'customer-one'};
  const wrongBranchCommand={id:'bad-scope-command',workspaceId:workspace,
   changes:[{entity:'chequeActions',id:wrongBranchAction.id,expectedVersion:0,value:wrongBranchAction}]};
  const access={admin:false,profile:{id:'operator',allowedBranchIds:['br-1'],roleId:'accountant'},
   can:()=>true,canRead:()=>true,canChange:()=>true};
  await assert.rejects(authorizeCommand(pool,workspace,access,wrongBranchCommand),
    /CHEQUE_BRANCH_SCOPE_DENIED/);
  const inbox=await receive('in-1',3000,'BANK-IN-111');
  assert.match((await record('cheques','in-1')).value.serial,/^CHQ-IN-00000001$/);
  assert.equal(await bank(),5000,'receiving a cheque is not a cash deposit');
  assert.equal(await acc('1135'),3000);
  assert.equal(await pt('customer-one'),5000);
  const deposit=await push('deposit','in-1',1,{bankTreasuryCode:'CASH-1102'});
  assert.equal(await bank(),5000,'depositing for clearance is not bank settlement');
  assert.equal(await acc('1135'),0);
  assert.equal(await acc('1136'),3000);
  await assert.rejects(push('endorse','in-1',2,{supplierId:'supplier-one',notes:'مستند تسليم موقع'}),/CHEQUE_ENDORSE_INVALID_STATE/);
  await assert.rejects(push('clear_incoming','in-1',2,{date:day,bankReference:'early'}),/CHEQUE_NOT_DUE_YET/);
  const clearedIn=await push('clear_incoming','in-1',2,{bankReference:'bank-deposit-cleared'});
  assert.equal((await record('cheques','in-1')).value.status,'collected');
  assert.equal(await bank(),8000);
  assert.equal(await acc('1136'),0);
  assert.equal(await acc('1102'),8000);
  assert.deepEqual(await service.push(workspace,clearedIn.command,'accountant-one'),clearedIn.receipt,
   'replayed command returns original receipt and cannot transfer money twice');
  await assert.rejects(push('reverse_clearance','in-1',3,{date:cleared,bankReference:'bank-deposit-cleared',notes:'actual reversal'}),/CHEQUE_CLEARANCE_REVERSAL_NEW_PROOF_REQUIRED/);
  const undone=await push('reverse_clearance','in-1',3,{date:cleared,bankReference:'bank-reversal-41',notes:'bank statement proves actual reversal'});
  assert.equal((await record('cheques','in-1')).value.status,'deposited');
  assert.equal(await bank(),5000);assert.equal(await acc('1136'),3000);
  assert.equal(await pt('customer-one'),5000);
  assert.equal((await record('journalEntries','je-cheque-'+undone.action.id)).value.reversesJournalId,'je-cheque-'+clearedIn.action.id);
  assert.deepEqual(await service.push(workspace,undone.command,'accountant-one'),undone.receipt);
  await push('clear_incoming','in-1',4,{bankReference:'new-cleared-42'});
  assert.equal(await bank(),8000);assert.equal(await acc('1136'),0);

  await assert.rejects(push('clear_incoming','in-1',2,{bankReference:'another'}),/CHEQUE_VERSION_CONFLICT/);
  assert.equal(await bank(),8000);

  await push('issue','out-1',0,{
   amount:2000,currency:'ILS',chequeNumber:'OUR-999',bankName:'البنك الإسلامي',
   drawerName:'مطبعة ومكتبة لبنان',supplierId:'supplier-one',
   bankTreasuryCode:'CASH-1102',dueDate:due
  });
  assert.equal(await bank(),8000);
  await push('deliver','out-1',1,{notes:'توقيع المورد على استلام أصل الشيك'});
  assert.equal(await pt('supplier-one'),-5000);
  assert.equal(await acc('2185'),2000);
  assert.equal(await bank(),8000);
  await assert.rejects(push('clear_outgoing','out-1',2),/CHEQUE_BANK_PROOF_REQUIRED/);
  await push('clear_outgoing','out-1',2,{bankReference:'bank-debit-123'});
  assert.equal(await acc('2185'),0);
  assert.equal(await bank(),6000);
  assert.equal(await acc('1102'),6000);
  assert.equal((await record('cheques','out-1')).value.status,'paid');
  await push('reverse_clearance','out-1',3,{date:cleared,bankReference:'bank-debit-reversal-124',notes:'actual bank refund'});
  assert.equal(await bank(),8000);assert.equal(await acc('2185'),2000);
  assert.equal(await pt('supplier-one'),-5000);
  await push('clear_outgoing','out-1',4,{bankReference:'bank-debit-125'});
  assert.equal(await bank(),6000);assert.equal(await acc('2185'),0);


  await receive('in-2',2000,'BANK-IN-222');
  const endorsed=await push('endorse','in-2',1,{supplierId:'supplier-one',notes:'مستند تسليم موقع'});
  const note=(await record('cheques','in-2')).value;
  assert.equal(note.sourceCustomerName,'عميل تجريبي');
  assert.equal(note.holderName,'مورد تجريبي');
  assert.equal(note.status,'endorsed');
  assert.equal(note.serial,'CHQ-IN-00000002');
  assert.equal(await pt('supplier-one'),-3000);
  assert.equal(await acc('1137'),2000);
  assert.equal(await acc('2186'),2000);
  assert.equal(await bank(),6000,'endorsed cheque never affects our bank');
  await push('clear_endorsed','in-2',2,{bankReference:'supplier-collection-proof'});
  assert.equal(await acc('1137'),0);
  assert.equal(await acc('2186'),0);
  assert.equal(await bank(),6000);
  await assert.rejects(push('endorse','in-2',3,{date:cleared,supplierId:'supplier-one'}),/CHEQUE_ENDORSE_INVALID_STATE/);
  await push('reverse_clearance','in-2',3,{date:cleared,bankReference:'supplier-clearing-reversed',notes:'verified supplier bank return'});
  assert.equal(await acc('1137'),2000);assert.equal(await acc('2186'),2000);assert.equal(await bank(),6000);
  await push('clear_endorsed','in-2',4,{bankReference:'supplier-collection-proof-new'});
  assert.equal(await acc('1137'),0);assert.equal(await acc('2186'),0);assert.equal(await bank(),6000);


  await receive('in-3',500,'BANK-IN-333');
  await push('endorse','in-3',1,{supplierId:'supplier-one',notes:'مستند تسليم موقع'});
  const supplierBefore=await pt('supplier-one'),customerBefore=await pt('customer-one');
  await push('return_incoming','in-3',2,{bankReference:'bank-return-444'});
  assert.equal(await pt('supplier-one'),supplierBefore-500);
  assert.equal(await pt('customer-one'),customerBefore+500);
  assert.equal(await acc('1137'),0);
  assert.equal(await acc('2186'),0);
  assert.equal(await bank(),6000);
  const returnedBefore=(await record('cheques','in-3')).value;
  assert.equal(returnedBefore.status,'returned');
  await push('reaccept','in-3',3,{date:'2027-01-07',notes:'أصل الشيك مستلم بتوقيع أمين الخزنة'});
  const reaccepted=(await record('cheques','in-3')).value;
  assert.equal(reaccepted.status,'held');
  assert.equal(reaccepted.serial,returnedBefore.serial);
  assert.equal(await pt('customer-one'),customerBefore);
  assert.equal(await acc('1135'),500);
  assert.equal(await bank(),6000);
  await assert.rejects(receive('in-duplicate',100,'BANK-IN-333'),/CHEQUE_DUPLICATE_BANK_DRAWER_NUMBER/);
  const rows=(await pool.query("SELECT value FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceType'='cheque'",
   [workspace])).rows;
  assert.equal(rows.length,18,'each financial lifecycle event has one independently linked journal');
  for(const {value:j} of rows){
   assert.equal(j.lines.reduce((s,l)=>s+Math.round(l.debit*100)-Math.round(l.credit*100),0),0);
   assert.match(j.referenceId,/^(in-|out-)/);
  }
  const settledJournal=await record('journalEntries','je-cheque-'+clearedIn.action.id);
  await assert.rejects(service.push(workspace,{id:'tamper-posted-cheque-journal',
   workspaceId:workspace,changes:[{
    entity:'journalEntries',id:'je-cheque-'+clearedIn.action.id,
    expectedVersion:Number(settledJournal.version),
    value:{...settledJournal.value,referenceType:'manual'}
   }]},'accountant-one'),/CHEQUE_JOURNAL_SERVER_ONLY/);
  const suspense=await record('accounts','system-cheque-account-1135');
  await assert.rejects(service.push(workspace,{id:'tamper-cheque-suspense-account',
   workspaceId:workspace,changes:[{entity:'accounts',id:'system-cheque-account-1135',
    expectedVersion:Number(suspense.version),value:{...suspense.value,balance:1000000}}]},'accountant-one'),
   /CHEQUE_SUSPENSE_ACCOUNT_SERVER_ONLY/);
  const bankBefore=await record('treasuries','bank-one');
  await assert.rejects(service.push(workspace,{id:'tamper-cheque-bank-event',
   workspaceId:workspace,changes:[{entity:'treasuries',id:'bank-one',
    expectedVersion:Number(bankBefore.version),value:{
     ...bankBefore.value,transactions:bankBefore.value.transactions.filter(t=>t.referenceType!=='cheque')
    }}]},'accountant-one'),/CHEQUE_BANK_EVIDENCE_SERVER_ONLY/);
  const directCheat={id:'cheat',workspaceId:workspace,changes:[
   {entity:'cheques',id:'in-1',expectedVersion:5,value:{id:'in-1',status:'paid'}}]};
  await assert.rejects(service.push(workspace,directCheat,'accountant-one'),/CHEQUE_SNAPSHOT_SERVER_ONLY/);
  assert.ok((await pool.query(
   "SELECT count(*)::int AS n FROM sync_events WHERE workspace=$1",[workspace])).rows[0].n>10);
  assert.ok(endorsed.receipt.changes.some(c=>c.entity==='cheques'&&c.id==='in-2'));
 }finally{await pool.end()}
});

test('REAL PostgreSQL: USD cheque original units, ILS customer relief, FX income/loss, multi-currency bank and native book valuation',
 {skip:!database},async()=>{
 const pool=new pg.Pool({connectionString:database,max:4});
 const workspace='cheque-fx-postgres-test';
 const service=new SyncService(pool);
 try{
  await pool.query(await readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[workspace]);
  const seed=(entity,value)=>pool.query(
   'INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4::jsonb)',
   [workspace,entity,value.id,JSON.stringify(value)]);
  const row=async(entity,id)=>(await pool.query(
   'SELECT version,value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3',
   [workspace,entity,id])).rows[0];
  await seed('parties',{id:'fx-customer',name:'زبون دولار',type:'customer',balance:8000});
  await seed('parties',{id:'fx-supplier',name:'مورد دولار',type:'supplier',balance:-7000});
  for(const [code,balance,type] of [
    ['1201',8000,'asset'],['2101',7000,'liability'],['1102',1000,'asset']
  ])await seed('accounts',{id:'fx-account-'+code,code,type,name:'حساب اختباري',balance});
  await seed('treasuries',{id:'fx-bank',accountCode:'CASH-1104',
   name:'البنك متعدد العملات',type:'bank_account',status:'active',
   balance:1000,currencyBalances:{ILS:1000},transactions:[]});
  const book=async(code)=>(await pool.query(
   "SELECT value FROM sync_records WHERE workspace=$1 AND entity='accounts' AND value->>'code'=$2",
   [workspace,code])).rows[0]?.value;
  let num=0;
  const push=async(kind,chequeId,version,details={},date='2026-12-05')=>{
   const aid='fx-action-'+(++num);
   const action={id:aid,chequeId,kind,date,branchId:'br-1',
    expectedChequeVersion:version,...details};
   const command={id:'fx-command-'+aid,workspaceId:workspace,
    changes:[{entity:'chequeActions',id:aid,expectedVersion:0,value:action}]};
   const receipt=await service.push(workspace,command,'fx-accountant');
   return {action,command,receipt};
  };
  const baseDetails=(n,curr,rate,amount)=>({
   chequeNumber:n,bankName:'Foreign Drawer Bank',drawerName:'Foreign drawer',
   dueDate:'2027-01-05',amount,currency:curr,exchangeRate:rate
  });
  const rec=await push('receive','fx-in',0,{
   ...baseDetails('USD-IN-1','USD',3.6,100),customerId:'fx-customer'
  });
  assert.equal((await row('parties','fx-customer')).value.balance,7640,
   'USD 100 at 3.6 relieves ILS 360 from the customer, not 100');
  assert.equal((await row('cheques','fx-in')).value.baseAmount,360);
  assert.equal((await row('treasuries','fx-bank')).value.balance,1000);
  await push('deposit','fx-in',1,{bankTreasuryCode:'CASH-1104'});
  assert.equal((await row('treasuries','fx-bank')).value.balance,1000);
  const cleared=await push('clear_incoming','fx-in',2,{
   bankReference:'bank-native-usd-receipt',exchangeRate:3.8
  },'2027-01-06');
  const bankAfter=(await row('treasuries','fx-bank')).value;
  assert.equal(bankAfter.balance,1380);
  assert.equal(bankAfter.currencyBalances.ILS,1000);
  assert.equal(bankAfter.currencyBalances.USD,100);
  assert.equal(bankAfter.transactions[0].currency,'USD');
  assert.equal(bankAfter.transactions[0].amount,100);
  assert.equal(bankAfter.transactions[0].baseAmount,380);
  assert.equal((await book('4198')).balance,20);
  assert.equal((await book('1136')).balance,0);
  assert.equal((await row('parties','fx-customer')).value.balance,7640);
  assert.equal((await row('cheques','fx-in')).value.exchangeRate,3.6);
  assert.equal((await row('cheques','fx-in')).value.clearingExchangeRate,3.8);
  assert.deepEqual(await service.push(workspace,cleared.command,'fx-accountant'),cleared.receipt);
  assert.equal((await row('treasuries','fx-bank')).value.currencyBalances.USD,100);

  // Deliver a USD 50 outgoing cheque using rate 3.60, then clear at
  // rate 3.90 while foreign bank's historical units are booked at 3.80.
  await push('issue','fx-out',0,{
   ...baseDetails('USD-OUT-2','USD',3.6,50),
   supplierId:'fx-supplier',bankTreasuryCode:'CASH-1104'
  });
  assert.equal((await row('treasuries','fx-bank')).value.balance,1380);
  await push('deliver','fx-out',1,{notes:'Supplier original cheque handover'},'2026-12-10');
  assert.equal((await row('parties','fx-supplier')).value.balance,-6820);
  await assert.rejects(push('clear_outgoing','fx-out',2,{
   bankReference:'missing-rate'
  },'2027-01-06'),/CHEQUE_EXCHANGE_RATE_INVALID/);
  await push('clear_outgoing','fx-out',2,{
   bankReference:'native-usd-bank-debit',exchangeRate:3.9
  },'2027-01-06');
  const after=(await row('treasuries','fx-bank')).value;
  assert.equal(after.currencyBalances.USD,50);
  assert.equal(after.balance,1190);
  assert.equal(after.transactions[0].amount,50);
  assert.equal(after.transactions[0].baseAmount,-190,
   'bank is credited at verified historical USD carrying value');
  assert.equal(after.transactions[0].actualBaseAmount,-195,
   'bank advice spot equivalent is recorded but does not revalue the bank');
  assert.equal((await book('1102')).balance,1190);
  assert.equal((await book('5298')).balance,10);
  assert.equal((await book('2185')).balance,0);
  const paid=(await row('cheques','fx-out')).value;
  assert.equal(paid.baseAmount,180);
  assert.equal(paid.clearingBaseAmount,195);
  assert.equal(paid.bankBookAmount,190);
  assert.equal(paid.amount,50);
  assert.equal(paid.currency,'USD');
  // Distinguish a cheque return from a foreign currency price change.
  await push('receive','fx-endorse',0,{
   ...baseDetails('USD-END-3','USD',3.6,100),customerId:'fx-customer'
  },'2026-12-05');
  await push('endorse','fx-endorse',1,{
   exchangeRate:3.7,supplierId:'fx-supplier',notes:'Vendor acknowledgement'
  },'2026-12-10');
  const partyAfterEndorse=(await row('parties','fx-supplier')).value;
  assert.equal(partyAfterEndorse.balance,-6450);
  assert.equal((await row('treasuries','fx-bank')).value.balance,1190);
  await push('return_incoming','fx-endorse',2,{
   bankReference:'foreign-endorse-rejected'
  },'2027-01-06');
  assert.equal((await row('parties','fx-customer')).value.balance,7640,
   'foreign return restores customer by original ILS 360');
  assert.equal((await row('parties','fx-supplier')).value.balance,-6820,
   'foreign returned endorsement restores ILS 370');
  assert.equal((await row('treasuries','fx-bank')).value.balance,1190);
  // All FX journals balance at the cent with no extra bank entry.
  const all=(await pool.query(
   "SELECT value FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceType'='cheque'",
   [workspace])).rows.map(x=>x.value);
  assert.equal(all.length,8);
  for(const j of all)assert.equal(j.lines.reduce((sum,line)=>
   sum+Math.round(line.debit*100)-Math.round(line.credit*100),0),0);
  await assert.rejects(push('receive','fx-unknown',0,{
   ...baseDetails('USD-BAD','USD',0,1),customerId:'fx-customer'
  }),/CHEQUE_EXCHANGE_RATE_INVALID/);
 }finally{await pool.end()}
});

test('REAL isolated PostgreSQL direct cheque transfer between parties, reverse direction, unpaid expense, employee expense, atomic rollback and FX',
 {skip:!database},async()=>{
 const pool=new pg.Pool({connectionString:database,max:4});
 const workspace='cheque-direct-atomic-test';
 const service=new SyncService(pool);
 try{
  await pool.query(await readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[workspace]);
  const seed=(entity,value)=>pool.query(
   'INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4::jsonb)',
   [workspace,entity,value.id,JSON.stringify(value)]);
  await seed('parties',{id:'c-rec',name:'عميل عليه دين',code:'CUST-0009',type:'customer',balance:5500});
  await seed('parties',{id:'s-payee',name:'مورد له علينا مستحق',code:'SUPP-0009',type:'supplier',balance:-5000});
  await seed('parties',{id:'s-rec',name:'مورد مدين لنا',code:'SUPP-0010',type:'supplier',balance:1900});
  await seed('parties',{id:'c-payee',name:'عميل له علينا مستحق',code:'CUST-0010',type:'customer',balance:-1200});
  await seed('parties',{id:'cash-default',name:'العميل النقدي الافتراضي',code:'CUST-0001',type:'customer',balance:1000});
  await seed('employees',{id:'emp-payee',name:'موظف مستفيد من مصروف معتمد',code:'EMP-100',status:'active'});
  for(const [code,balance,type] of [['1201',5500,'asset'],['2101',5000,'liability'],
    ['1102',6000,'asset'],['2190',1700,'liability']])
   await seed('accounts',{id:'acc-'+code,code,name:'حساب مختبر',type,balance});
  await seed('treasuries',{id:'test-bank',accountCode:'CASH-1102',name:'بنك المطبعة',
   type:'bank_app',status:'active',currency:'ILS',balance:6000,
   currencyBalances:{ILS:6000},transactions:[]});
  const expense=(id,employeeId,amount)=>({
   id,expensePostingVersion:1,expenseFormVersion:2,invoiceNumber:'EXP-'+id,
   date:day,categoryName:'صيانة',category:'maintenance',beneficiary:'مستحق مؤكد',
   employeeId,amount,baseAmount:amount,paidAmount:0,basePaidAmount:0,
   remainingAmount:amount,baseRemainingAmount:amount,
   status:'unpaid',currency:'ILS',exchangeRate:1,settlements:[],expenseClearings:[]
  });
  await seed('expenses',expense('exp-normal',undefined,1000));
  await seed('expenses',expense('exp-employee','emp-payee',700));
  const row=async(entity,key)=>(await pool.query(
    'SELECT version,value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3',
    [workspace,entity,key])).rows[0]||null;
  const balance=async id=>(await row('parties',id)).value.balance;
  let n=0;
  const push=async(kind,chequeId,version,details={},date=day)=>{
   const serial=++n,aid='direct-action-'+serial;
   const action={id:aid,kind,chequeId,expectedChequeVersion:version,branchId:'br-1',
    date,...details};
   const command={id:'direct-command-'+aid,workspaceId:workspace,
    changes:[{entity:'chequeActions',id:aid,expectedVersion:0,value:action}]};
   return {action,command,receipt:await service.push(workspace,command,'direct-operator')};
  };
  const draft=(number,amount=100,from='c-rec',to='s-payee',sourceType='customer',targetType='supplier')=>({
   chequeNumber:number,bankName:'البنك الإسلامي',drawerName:'الساحب الأصلي',
   dueDate:due,currency:'ILS',exchangeRate:1,endorsementExchangeRate:1,
   amount,sourceType,sourceId:from,targetType,targetId:to,
   handOverProof:'سند استلام أصل الشيك موقع'
  });
  const main=await push('receive_transfer','direct-1',0,draft('DIR-1',2000));
  const record=(await row('cheques','direct-1'));
  assert.equal(Number(record.version),1);
  assert.equal(record.value.history.length,2);
  assert.equal(record.value.history[0].kind,'receive');
  assert.equal(record.value.history[1].kind,'endorse');
  assert.equal(record.value.status,'endorsed');
  assert.equal(record.value.sourceName,'عميل عليه دين');
  assert.equal(record.value.holderName,'مورد له علينا مستحق');
  assert.equal(record.value.serial,'CHQ-IN-00000001');
  assert.equal(await balance('c-rec'),3500);
  assert.equal(await balance('s-payee'),-3000);
  assert.equal((await row('treasuries','test-bank')).value.balance,6000);
  assert.equal((await row('accounts','system-cheque-account-1135')).value.balance,0);
  assert.equal((await row('accounts','system-cheque-account-1137')).value.balance,2000);
  assert.equal((await row('accounts','system-cheque-account-2186')).value.balance,2000);
  assert.deepEqual(await service.push(workspace,main.command,'direct-operator'),main.receipt);
  assert.equal(await balance('c-rec'),3500,'replay must not double deduct');
  // Reject the entire command if any party balance is insufficient; no partial
  // received cheque, no partial ledger, no supplier/customer debt change.
  const supplierBefore=await balance('s-payee');
  await assert.rejects(push('receive_transfer','direct-rejected',0,draft('DIR-REJECT',9999)),
   /CHEQUE_SOURCE_RECEIVABLE_INSUFFICIENT/);
  assert.equal(await row('cheques','direct-rejected'),null);
  assert.equal(await balance('s-payee'),supplierBefore);
  assert.equal((await row('accounts','system-cheque-account-1137')).value.balance,2000);
  await assert.rejects(push('receive_transfer','direct-no-payable',0,
    draft('DIR-NOPAY',500,'c-rec','s-rec','customer','supplier')),
   /CHEQUE_TARGET_PAYABLE_INSUFFICIENT/);
  assert.equal(await row('cheques','direct-no-payable'),null);
  await assert.rejects(push('receive_transfer','direct-cash-invalid',0,
    draft('DIR-CASH-DEFAULT',200,'cash-default','s-payee','customer','supplier')),
    /CHEQUE_DIRECT_CASH_PARTY_NOT_A_RECEIVABLE_OR_PAYABLE/);
  assert.equal(await row('cheques','direct-cash-invalid'),null);
  const back=await push('return_incoming','direct-1',1,{bankReference:'مذكرة رجوع أصل الشيك'},cleared);
  assert.equal((await row('cheques','direct-1')).value.status,'returned');
  assert.equal(await balance('c-rec'),5500);
  assert.equal(await balance('s-payee'),-5000);
  assert.equal((await row('accounts','system-cheque-account-1137')).value.balance,0);
  assert.equal((await row('accounts','system-cheque-account-2186')).value.balance,0);
  assert.equal((await row('treasuries','test-bank')).value.balance,6000);
  await assert.rejects(push('return_incoming','direct-1',1,{bankReference:'duplicate'},cleared),
   /CHEQUE_VERSION_CONFLICT/);

  // The same instrument can move from a supplier who owes us to a customer
  // to whom the company owes a documented credit.
  const reverse=await push('receive_transfer','direct-reverse',0,
   draft('DIR-REVERSE',500,'s-rec','c-payee','supplier','customer'));
  assert.equal((await row('cheques','direct-reverse')).value.sourceType,'supplier');
  assert.equal((await row('cheques','direct-reverse')).value.holderType,'customer');
  assert.equal(await balance('s-rec'),1400);
  assert.equal(await balance('c-payee'),-700);
  assert.equal((await row('treasuries','test-bank')).value.balance,6000);

  // Expense payable settlement (not creation of a second expense).
  const ex=await push('receive_transfer','direct-expense',0,{
   ...draft('DIR-EXP',400,'c-rec','exp-normal','customer','expense'),
   expenseId:'exp-normal'
  });
  const changedExpense=(await row('expenses','exp-normal')).value;
  assert.equal(changedExpense.remainingAmount,600);
  assert.equal(changedExpense.baseRemainingAmount,600);
  assert.equal(changedExpense.status,'partial');
  assert.equal(changedExpense.expenseClearings.length,1);
  assert.equal(changedExpense.expenseClearings[0].id,ex.action.id);
  const expJournal=(await row('journalEntries','je-cheque-'+ex.action.id)).value;
  assert.equal(expJournal.lines.find(l=>l.accountCode==='2190').accountName,'مصروفات مستحقة');
  assert.equal(expJournal.lines.filter(l=>l.accountCode==='1135')
    .reduce((s,l)=>s+l.debit-l.credit,0),0);
  assert.equal((await row('accounts','acc-2190')).value.balance,1300);
  assert.equal((await row('treasuries','test-bank')).value.balance,6000);
  await assert.rejects(push('receive_transfer','direct-expense-double',0,{
   ...draft('DIR-EXP-DOUBLE',800,'c-rec','exp-normal','customer','expense'),
   expenseId:'exp-normal'
  }),/EXPENSE_CLEARING_EXCEEDS_DUE/);
  assert.equal(await row('cheques','direct-expense-double'),null);
  await push('return_incoming','direct-expense',1,{bankReference:'مرجع إرجاع مصروف'},cleared);
  const restored=(await row('expenses','exp-normal')).value;
  assert.equal(restored.remainingAmount,1000);
  assert.equal(restored.status,'unpaid');
  assert.equal(restored.expenseClearings.length,2);
  assert.equal(restored.expenseClearings[1].reversesId,ex.action.id);
  assert.equal((await row('accounts','acc-2190')).value.balance,1700);
  // Employee is payable through a verified expense record rather than an
  // invented payroll entitlement or spurious advance.
  const employee=await push('receive_transfer','direct-employee',0,{
   ...draft('DIR-EMP',300,'c-rec','emp-payee','customer','employee'),
   expenseId:'exp-employee'
  });
  assert.equal((await row('cheques','direct-employee')).value.holderType,'employee');
  assert.equal((await row('cheques','direct-employee')).value.holderName,'موظف مستفيد من مصروف معتمد');
  assert.equal((await row('expenses','exp-employee')).value.remainingAmount,400);
  await assert.rejects(push('receive_transfer','direct-employee-no-exp',0,{
   ...draft('DIR-EMP-NOEXP',50,'c-rec','emp-payee','customer','employee'),
   expenseId:'exp-normal'
  }),/CHEQUE_EMPLOYEE_REQUIRES_OWN_POSTED_EXPENSE/);
  assert.equal(await row('cheques','direct-employee-no-exp'),null);
  assert.equal((await row('treasuries','test-bank')).value.balance,6000);

  // Authorize both receipt and payment privileges, and check visibility of
  // both parties and a linked employee expense before claiming success.
  const access={
   admin:false,profile:{id:'direct-operator',roleId:'accountant',allowedBranchIds:['br-1']},
   can:()=>true,canRead:()=>true,canChange:()=>true
  };
  const directAuthorizationAction={id:'direct-auth-1',kind:'receive_transfer',
   chequeId:'authorized-pending-cheque',expectedChequeVersion:0,branchId:'br-1',
   date:day,...draft('DIR-AUTH',50)};
  const directAuthorizationCommand={id:'direct-auth-command-1',workspaceId:workspace,
   changes:[{entity:'chequeActions',id:directAuthorizationAction.id,expectedVersion:0,
    value:directAuthorizationAction}]};
  await assert.rejects(
   authorizeCommand(pool,workspace,{...access,can:key=>key!=='create_receipt'},directAuthorizationCommand),
   /CHEQUE_TRANSFER_BOTH_PERMISSIONS_REQUIRED/);
  await assert.rejects(
   authorizeCommand(pool,workspace,{...access,can:key=>key!=='create_payment'},directAuthorizationCommand),
   /CHEQUE_TRANSFER_BOTH_PERMISSIONS_REQUIRED/);
  await assert.rejects(
   authorizeCommand(pool,workspace,{...access,canRead:(entity)=>entity!=='parties'},directAuthorizationCommand),
   /CHEQUE_TRANSFER_PARTY_NOT_VISIBLE/);
  await authorizeCommand(pool,workspace,access,{
   id:'direct-auth-return-employee',workspaceId:workspace,
   changes:[{entity:'chequeActions',id:'direct-auth-return-employee-event',
    expectedVersion:0,value:{
     kind:'return_incoming',id:'direct-auth-return-employee-event',
     chequeId:'direct-employee',expectedChequeVersion:1,
     branchId:'br-1',date:cleared,bankReference:'إثبات ارتجاع'
    }}]
  });

  await push('return_incoming','direct-employee',1,{
   bankReference:'محضر إرجاع شيك الموظف'
  },cleared);
  assert.equal((await row('expenses','exp-employee')).value.remainingAmount,700);
  assert.equal((await row('expenses','exp-employee')).value.status,'unpaid');
  assert.equal((await row('treasuries','test-bank')).value.balance,6000);
  // Currency rates from both stages remain separate. Confirming a
  // supplier-endorsed cheque does NOT credit the company's own bank.
  const fx=await push('receive_transfer','direct-foreign',0,{
   ...draft('DIR-USD',100,'c-rec','s-payee','customer','supplier'),
   currency:'USD',exchangeRate:3.6,endorsementExchangeRate:3.7
  });
  const foreign=(await row('cheques','direct-foreign')).value;
  assert.equal(foreign.amount,100);
  assert.equal(foreign.baseAmount,360);
  assert.equal(foreign.endorsementBaseAmount,370);
  assert.equal((await row('treasuries','test-bank')).value.balance,6000);
  await push('clear_endorsed','direct-foreign',1,{bankReference:'إشعار صرف المورد'},cleared);
  assert.equal((await row('cheques','direct-foreign')).value.status,'endorsed_collected');
  assert.equal((await row('treasuries','test-bank')).value.balance,6000);
  assert.equal((await row('accounts','account-fx-4198')).value.balance,10);
  assert.equal(await balance('s-payee'),-4630);
  const all=(await pool.query(
   "SELECT value FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceType'='cheque'",
   [workspace])).rows.map(r=>r.value);
  for(const j of all){
   assert.equal(j.lines.reduce((sum,line)=>sum+Math.round(line.debit*100)-Math.round(line.credit*100),0),0);
  }
  // A direct transfer is one posting, even though its custody history has
  // two stages. Neither the source nor destination can receive a duplicate.
  assert.ok(all.some(j=>j.chequeActionId===main.action.id&&j.lines.length===6));
  assert.equal((await row('chequeActions',main.action.id)).value.kind,'receive_transfer');
 }finally{await pool.end()}
});
