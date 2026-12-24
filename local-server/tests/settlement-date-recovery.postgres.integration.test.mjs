import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import {SyncService} from '../sync-service.mjs';
import {recoverSettlementDate} from '../settlement-date-recovery.mjs';

const url=process.env.TEST_DATABASE_URL;
test('rejected multi-currency receipt: real PostgreSQL rolls back, recovers exactly once and preserves all balances',{skip:!url},async()=>{
 const {default:pg}=await import('pg');
 const pool=new pg.Pool({connectionString:url});
 const w='test-date-recovery-'+crypto.randomUUID(),svc=new SyncService(pool),actor='test-cashier';
 const access={profile:{id:actor,roleId:'cashier'},canChange:()=>true,canRead:()=>true,can:()=>true};
 const customer={id:'customer',name:'Customer',code:'CUST-0002',type:'customer',balance:8479};
 const bank={id:'bank',accountCode:'CASH-1102',name:'Bank',type:'bank_account',status:'active',currency:'USD',balance:0,currencyBalances:{USD:0},transactions:[]};
 const seed=(e,v)=>pool.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',[w,e,v.id,v]);
 const command=(date,id='original')=>{
  const vid='vch-'+id;
  return {id:'receipt-post-'+id,workspaceId:w,changes:[{entity:'vouchers',id:vid,expectedVersion:0,value:{id:vid,voucherNumber:'AUTO-RECEIPT',type:'receipt',date,partyId:customer.id,partyName:customer.name,partyType:'customer',amount:2600,baseAmount:8479,discountAmount:0,baseDiscountAmount:0,currency:'USD',currencySymbol:'$',exchangeRate:8479/2600,paymentMethod:'bank_transfer',accountCode:'1201',treasuryAccountCode:'CASH-1102',description:'Settlement'}}]};
 };
 const recover=(cmd)=>recoverSettlementDate(svc,w,{originalDate:'',command:cmd},actor,access);
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[w]);
  await seed('parties',customer);
  await seed('treasuries',bank);
  await seed('accounts',{id:'ar',code:'1201',name:'AR',type:'asset',balance:8479});
  await seed('accounts',{id:'bank-gl',code:'1102',name:'Bank GL',type:'asset',balance:0});
  const before=await svc.bootstrap(w);
  await assert.rejects(svc.push(w,command(''),actor),/RECEIPT_DATE_OR_SERIAL_INVALID/);
  assert.deepEqual(await svc.bootstrap(w),before);
  const corrected=command('2026-12-22');
  const [r,replayed]=await Promise.all([recover(corrected),recover(corrected)]);
  assert.deepEqual(replayed,r);
  assert.deepEqual(await recover(corrected),r);
  const records=(await svc.bootstrap(w)).records;
  const get=(entity,id)=>records.find(x=>x.entity===entity&&x.id===id).value;
  const receipt=get('vouchers','vch-original');
  assert.equal(receipt.date,'2026-12-22');
  assert.equal(receipt.voucherNumber,'RCT-00000001');
  assert.equal(receipt.amount,2600);
  assert.equal(receipt.baseAmount,8479);
  assert.equal(receipt.exchangeRate,8479/2600);
  assert.equal(get('parties','customer').balance,0);
  assert.equal(get('accounts','ar').balance,0);
  assert.equal(get('accounts','bank-gl').balance,8479);
  assert.equal(get('treasuries','bank').balance,8479);
  assert.equal(get('treasuries','bank').currencyBalances.USD,2600);
  assert.equal(get('treasuries','bank').transactions.length,1);
  const journal=get('journalEntries','je-receipt-vch-original');
  assert.deepEqual(journal.lines.map(x=>[x.accountCode,x.debit,x.credit]),[['1102',8479,0],['1201',0,8479]]);
  assert.equal(records.filter(x=>x.entity==='journalEntries').length,1);
  assert.equal(records.filter(x=>x.entity==='vouchers').length,1);
  const rows=await pool.query('SELECT command_id FROM sync_commands WHERE workspace=$1',[w]);
  assert.deepEqual(rows.rows,[{command_id:corrected.id}]);
  await assert.rejects(recover(command('2026-12-23')),/IDEMPOTENCY_KEY_REUSED/);
  await assert.rejects(recover(command('2026-12-22','another-id')),/SETTLEMENT_DATE_CORRECTION_PRIOR_EFFECT_POSSIBLE_DUPLICATE/);
  await assert.rejects(recoverSettlementDate(svc,w,{originalDate:'',command:corrected},'another-user',{...access,profile:{id:'another-user'}}),/COMMAND_OWNER_MISMATCH/);
  assert.deepEqual((await svc.bootstrap(w)).records,records);
  await seed('journalEntries',{id:'orphan-journal',referenceId:'vch-orphan',referenceType:'receipt',date:'2026-12-23',lines:[]});
  const withOrphan=await svc.bootstrap(w);
  await assert.rejects(recover(command('2026-12-23','orphan')),/SETTLEMENT_DATE_CORRECTION_PRIOR_EFFECT_REVIEW_REQUIRED/);
  assert.deepEqual(await svc.bootstrap(w),withOrphan);
 }finally{await pool.end();}
});

import {recoverDocument,inspectDocumentRecovery} from '../document-recovery.mjs';
test('unified recovery: real PostgreSQL corrected amount/date, concurrent retry and original evidence prevent duplicate journal',{skip:!url},async()=>{
 const {default:pg}=await import('pg');
 const pool=new pg.Pool({connectionString:url});
 const w='test-unified-recovery-'+crypto.randomUUID(),svc=new SyncService(pool),actor='test-cashier';
 const access={profile:{id:actor,roleId:'cashier'},canChange:()=>true,canRead:()=>true,can:()=>true};
 const seed=(e,v)=>pool.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4)',[w,e,v.id,v]);
 const id='vch-recovery',original={entity:'vouchers',id,expectedVersion:0,value:{id,voucherNumber:'AUTO-RECEIPT',type:'receipt',date:'',
  partyId:'customer',partyName:'Customer',partyType:'customer',amount:2600,baseAmount:8479,discountAmount:0,baseDiscountAmount:0,
  currency:'USD',currencySymbol:'$',exchangeRate:8479/2600,paymentMethod:'bank_transfer',accountCode:'1201',treasuryAccountCode:'CASH-1102'}};
 const corrected={id:'receipt-post-recovery',workspaceId:w,changes:[{...original,value:{...original.value,date:'2026-12-24',amount:2500,baseAmount:8000,exchangeRate:3.2}}]};
 const body={original,command:corrected};
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[w]);
  await seed('parties',{id:'customer',name:'Customer',code:'CUST-0002',type:'customer',balance:8479});
  await seed('treasuries',{id:'bank',accountCode:'CASH-1102',name:'Bank',type:'bank_account',status:'active',currency:'USD',balance:0,currencyBalances:{USD:0},transactions:[]});
  await seed('accounts',{id:'ar',code:'1201',name:'AR',type:'asset',balance:8479});
  await seed('accounts',{id:'bank-gl',code:'1102',name:'Bank GL',type:'asset',balance:0});
  assert.deepEqual(await inspectDocumentRecovery(svc,w,{original,commandId:corrected.id},actor,access),{record:null,committed:false});
  const [a,b]=await Promise.all([recoverDocument(svc,w,body,actor,access),recoverDocument(svc,w,body,actor,access)]);
  assert.deepEqual(a,b);
  const snap=await svc.bootstrap(w),get=(e,i)=>snap.records.find(x=>x.entity===e&&x.id===i).value;
  assert.equal(snap.records.filter(x=>x.entity==='vouchers').length,1);
  assert.equal(snap.records.filter(x=>x.entity==='journalEntries').length,1);
  assert.equal(get('vouchers',id).amount,2500);
  assert.equal(get('parties','customer').balance,479);
  assert.equal(get('treasuries','bank').currencyBalances.USD,2500);
  assert.equal(get('treasuries','bank').transactions.length,1);
  assert.equal((await inspectDocumentRecovery(svc,w,{original,commandId:corrected.id},actor,access)).committed,true);
  await assert.rejects(recoverDocument(svc,w,{original,command:{...corrected,changes:[{...corrected.changes[0],value:{...corrected.changes[0].value,date:'2026-12-25'}}]}},actor,access),/IDEMPOTENCY_KEY_REUSED|ALREADY_COMMITTED/);
  assert.deepEqual(await svc.bootstrap(w),snap);
 }finally{await pool.end();}
});
