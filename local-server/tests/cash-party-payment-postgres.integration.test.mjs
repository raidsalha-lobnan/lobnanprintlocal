import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import pg from 'pg';
import {SyncService} from '../sync-service.mjs';

const url=process.env.TEST_DATABASE_URL;
const cents=n=>Math.round(Number(n)*100);
test('isolated PostgreSQL: cash supplier payable, supplier child and cash customer credit refund are atomic and idempotent',
 {skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url,max:5});
 const service=new SyncService(pool);
 const workspace='cash-disbursements-'+crypto.randomUUID();
 const refundWorkspace='cash-credit-refund-'+crypto.randomUUID();
 const seed=(w,entity,value)=>pool.query(
  'INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,1,$4::jsonb)',
  [w,entity,value.id,JSON.stringify(value)]);
 const val=async(w,entity,id)=>(await pool.query(
  'SELECT value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3',
  [w,entity,id])).rows[0]?.value;
 const cmd=(w,id,v)=>({id:'cmd-'+id,workspaceId:w,changes:[
  {entity:'vouchers',id:v.id,expectedVersion:0,value:v}]});
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  await pool.query('INSERT INTO sync_workspaces(id) VALUES($1),($2)',[workspace,refundWorkspace]);
  await seed(workspace,'parties',{id:'pt-cash-supplier',code:'SUPP-0001',name:'مورد نقدي',type:'supplier',
   balance:-60,openingBalance:0});
  await seed(workspace,'parties',{id:'child-1',code:'SUB-0001',name:'فرع المورد النقدي',type:'supplier',
   isSubCustomer:true,parentPartyId:'pt-cash-supplier',balance:-25});
  await seed(workspace,'treasuries',{id:'bank-sup',accountCode:'CASH-1102',name:'Bank',
   type:'bank_account',status:'active',balance:500,currencyBalances:{ILS:500},transactions:[]});
  await seed(workspace,'accounts',{id:'bank-account',code:'1102',name:'Bank',type:'asset',balance:500});
  await seed(workspace,'accounts',{id:'payable-account',code:'2101',name:'AP',type:'liability',balance:85});
  const sup=(id,partyId,partyName,amount,paymentPurpose)=>({
   id,voucherNumber:'AUTO-PAYMENT',type:'payment',partyType:'supplier',
   date:'2026-12-05',partyId,partyName,accountCode:'2101',treasuryAccountCode:'CASH-1102',
   paymentMethod:'bank_transfer',currency:'ILS',currencySymbol:'₪',exchangeRate:1,
   amount,baseAmount:amount,discountAmount:0,baseDiscountAmount:0,
   ...(paymentPurpose?{paymentPurpose}:{}),description:'تسوية موثقة'
  });
  const unauthorized=cmd(workspace,'cash-without-proof',
   sup('cash-without-proof','pt-cash-supplier','مورد نقدي',10));
  await assert.rejects(service.push(workspace,unauthorized),
   /CASH_SUPPLIER_ONLY_EXISTING_PAYABLE|CASH_SUPPLIER_PAYABLE_NOT_PROVEN/);
  const tooMuch=cmd(workspace,'cash-overdue',
   sup('cash-overdue','pt-cash-supplier','مورد نقدي',61,'settle_existing_payable'));
  await assert.rejects(service.push(workspace,tooMuch),/CASH_SUPPLIER_PAYABLE_NOT_PROVEN/);
  const first=cmd(workspace,'cash-settlement',
   sup('cash-settlement','pt-cash-supplier','مورد نقدي',40,'settle_existing_payable'));
  const done=await service.push(workspace,first);
  assert.deepEqual(await service.push(workspace,first),done);
  assert.match((await val(workspace,'vouchers','cash-settlement')).voucherNumber,/^PAY-/);
  assert.equal(cents((await val(workspace,'parties','pt-cash-supplier')).balance),-2000);
  const child=cmd(workspace,'child-payment',sup('child-payment','child-1','فرع المورد النقدي',10));
  await service.push(workspace,child);
  assert.equal(cents((await val(workspace,'parties','child-1')).balance),-1500);
  assert.equal((await val(workspace,'journalEntries','je-payment-child-payment')).lines[0].counterpartyId,'child-1');
  assert.equal(cents((await val(workspace,'parties','pt-cash-supplier')).balance),-2000);
  assert.equal(cents((await val(workspace,'accounts','payable-account')).balance),3500);
  assert.equal(cents((await val(workspace,'treasuries','bank-sup')).balance),45000);
  assert.equal((await pool.query(
    "SELECT count(*)::int AS c FROM sync_records WHERE workspace=$1 AND entity='vouchers'",
    [workspace])).rows[0].c,2);

  await seed(refundWorkspace,'parties',{id:'pt-cust-1',code:'CUST-0001',name:'زبون نقدي',
   type:'customer',balance:-30,openingBalance:0});
  await seed(refundWorkspace,'treasuries',{id:'bank-cust',accountCode:'CASH-1102',name:'Bank',
   type:'bank_account',status:'active',balance:300,currencyBalances:{ILS:300},transactions:[]});
  await seed(refundWorkspace,'accounts',{id:'bank-cust-account',code:'1102',name:'Bank',
   type:'asset',balance:300});
  await seed(refundWorkspace,'accounts',{id:'ar-account',code:'1201',name:'AR',
   type:'asset',balance:-30});
  const refund=(id,amount,paymentPurpose)=>({
   id,voucherNumber:'AUTO-PAYMENT',type:'payment',partyType:'customer',date:'2026-12-05',
   partyId:'pt-cust-1',partyName:'زبون نقدي',accountCode:'1201',
   treasuryAccountCode:'CASH-1102',paymentMethod:'bank_transfer',
   currency:'ILS',currencySymbol:'₪',exchangeRate:1,
   amount,baseAmount:amount,discountAmount:0,baseDiscountAmount:0,
   ...(paymentPurpose?{paymentPurpose}:{}),description:'رد رصيد دائن مثبت'
  });
  await assert.rejects(service.push(refundWorkspace,cmd(refundWorkspace,'missing-credit',
   refund('missing-credit',10))),/CASH_CUSTOMER_CREDIT_NOT_PROVEN/);
  await assert.rejects(service.push(refundWorkspace,cmd(refundWorkspace,'over-credit',
   refund('over-credit',31,'refund_existing_credit'))),/CASH_CUSTOMER_CREDIT_NOT_PROVEN/);
  const ref=cmd(refundWorkspace,'refund-approved',refund('refund-approved',20,'refund_existing_credit'));
  const res=await service.push(refundWorkspace,ref);
  assert.deepEqual(await service.push(refundWorkspace,ref),res);
  assert.equal(cents((await val(refundWorkspace,'parties','pt-cust-1')).balance),-1000);
  assert.equal(cents((await val(refundWorkspace,'accounts','ar-account')).balance),-1000);
  assert.equal(cents((await val(refundWorkspace,'accounts','bank-cust-account')).balance),28000);
  assert.equal(cents((await val(refundWorkspace,'treasuries','bank-cust')).balance),28000);
  assert.equal((await pool.query("SELECT count(*)::int AS c FROM sync_records WHERE workspace=$1 AND entity='vouchers'",
    [refundWorkspace])).rows[0].c,1);
 }finally{await pool.end()}
});
