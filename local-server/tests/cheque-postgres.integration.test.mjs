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
   type:'bank_account',status:'active',balance:5000,currency:'ILS',currencyBalances:{ILS:5000},transactions:[]});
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
  assert.equal(rows.length,12,'each financial lifecycle event has one independently linked journal');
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
   {entity:'cheques',id:'in-1',expectedVersion:3,value:{id:'in-1',status:'paid'}}]};
  await assert.rejects(service.push(workspace,directCheat,'accountant-one'),/CHEQUE_SNAPSHOT_SERVER_ONLY/);
  assert.ok((await pool.query(
   "SELECT count(*)::int AS n FROM sync_events WHERE workspace=$1",[workspace])).rows[0].n>10);
  assert.ok(endorsed.receipt.changes.some(c=>c.entity==='cheques'&&c.id==='in-2'));
 }finally{await pool.end()}
});
