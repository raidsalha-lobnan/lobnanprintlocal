import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import pg from 'pg';
import {SyncService} from '../sync-service.mjs';
import {confirmInvoiceQuantities} from '../invoice-quantity-confirmation.mjs';

const url=process.env.TEST_DATABASE_URL;
const id='invoice-quantity-integration',partyId='party-quantity-integration';
const original={id,invoiceNumber:'INV-00001178',date:'2026-12-09',
 customerId:partyId,counterpartyId:partyId,counterpartyType:'customer',
 warehouse:'main',branch:'الفرع الرئيسي',type:'pos',isOfficial:true,isAccountingPosted:true,
 paymentMethod:'credit',currency:'ILS',exchangeRate:1,workflowStatus:'new',
 items:[
  {itemId:'paper',itemName:'مقوى',category:'print_raw',quantity:28,unitPrice:1,total:28,discount:0,tax:0},
  {itemId:'poster',itemName:'بوستر',category:'print_raw',quantity:7000,unitPrice:30,total:210000,discount:0,tax:0,hasDimensions:true,length:100,width:70,count:1},
  {itemId:'sticker',itemName:'ملصق',category:'print_raw',quantity:2,unitPrice:31,total:62,discount:0,tax:0}
 ],subtotal:210090,discountTotal:0,taxAmount:0,taxRate:0,
 additionalCharges:0,totalAmount:210090,baseTotalAmount:210090,
 paidAmount:0,basePaidAmount:0,remainingAmount:210090,baseRemainingAmount:210090};
const proposed={...original,branchId:'br-1',items:original.items.map(l=>l.itemId==='poster'
 ?{...l,quantity:15,total:450,hasDimensions:false,length:0,width:0}:l),
 subtotal:540,totalAmount:540,baseTotalAmount:540,remainingAmount:540,
 baseRemainingAmount:540};
const journal=(code,type,debit,credit,amount)=>({id:code,date:original.date,
 referenceId:id,referenceType:type,
 lines:[{accountCode:debit,debit:amount,credit:0},
        {accountCode:credit,debit:0,credit:amount}]});
const stock=(itemId,quantity,totalValue)=>({id:'stock-'+itemId,date:original.date,
 sourceInvoiceId:id,referenceNumber:'TEMP-'+id,
 type:'out_sale',referenceType:'pos_invoice',itemId,quantity,totalValue,
 unitPrice:totalValue/quantity});

test('real isolated PostgreSQL: one user click posts GL deltas exactly once; replay and already-corrected path only read', {
 skip:!url
},async()=>{
 const schema='ci_quantity_'+crypto.randomUUID().replaceAll('-','');
 const root=new pg.Pool({connectionString:url,max:1});
 const pool=new pg.Pool({connectionString:url,max:1,options:'-c search_path='+schema});
 const ws='lobnan_main';
 try{
  await root.query('CREATE SCHEMA "'+schema+'"');
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  await pool.query('INSERT INTO sync_workspaces(id) VALUES($1)',[ws]);
  const seed=async(entity,key,value,version=1)=>pool.query(
    'INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,$4,$5)',
    [ws,entity,key,version,JSON.stringify(value)]);
  await seed('invoices',id,original);
  await seed('parties',partyId,{id:partyId,name:'Private test account',
    type:'customer',balance:1718,openingBalance:342},62);
  await seed('journalEntries','sale',journal('sale','pos_invoice','1201','4101',210090));
  await seed('journalEntries','cogs',journal('cogs','cogs','5101','1301',105028.8));
  for(const [key,qty,cost] of [['paper',28,28],['poster',15,225],['sticker',2,0.8]])
    await seed('stockMovements','stock-'+key,stock(key,qty,cost));
  for(const [code,type,balance] of [
    ['1201','asset',210090],['4101','revenue',210090],
    ['5101','expense',105028.8],['1301','asset',-105028.8]
  ])await seed('accounts','acc-'+code,{
    id:'acc-'+code,code,name:code,type,balance});
  const svc=new SyncService(pool);
  const access={canReviseInvoice:()=>true};
  const req={pendingCommandId:'old-rejected-command',invoiceId:id,
    expectedVersion:1,proposed,confirmed:true};
  const beforeStock=(await pool.query(
    "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='stockMovements' ORDER BY record_id",
    [ws])).rows;
  const beforeParty=(await pool.query(
    "SELECT version,value FROM sync_records WHERE workspace=$1 AND entity='parties' AND record_id=$2",
    [ws,partyId])).rows[0];
  await assert.rejects(()=>confirmInvoiceQuantities(svc,ws,{...req,confirmed:false},'user-1',access),
    /CONFIRMED_QUANTITY_INVALID_REQUEST/);
  const result=await confirmInvoiceQuantities(svc,ws,req,'user-1',access);
  assert.equal(result.status,'applied');
  assert.equal(result.invoiceVersion,2);
  assert.equal(result.totalAmount,540);
  assert.equal(result.postedCorrectionCount,2);
  const journals=(await pool.query(
    "SELECT value FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=$2",
    [ws,id])).rows.map(x=>x.value);
  assert.equal(journals.length,4);
  const amount=account=>Number(journals.reduce((t,j)=>t+j.lines.reduce((a,l)=>
    a+(l.accountCode===account?(l.debit||0)-(l.credit||0):0),0),0).toFixed(2));
  assert.equal(amount('1201'),540);
  assert.equal(amount('4101'),-540);
  assert.equal(amount('5101'),253.8);
  assert.equal(amount('1301'),-253.8);
  const afterStock=(await pool.query(
    "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='stockMovements' ORDER BY record_id",
    [ws])).rows;
  const afterParty=(await pool.query(
    "SELECT version,value FROM sync_records WHERE workspace=$1 AND entity='parties' AND record_id=$2",
    [ws,partyId])).rows[0];
  assert.deepEqual(afterStock,beforeStock);
  assert.deepEqual(afterParty,beforeParty);
  const replay=await confirmInvoiceQuantities(svc,ws,req,'user-1',access);
  assert.deepEqual(replay,result);
  const already=await confirmInvoiceQuantities(svc,ws,{
    ...req,pendingCommandId:'other-local-rejected-command'},'user-1',access);
  assert.equal(already.status,'already-corrected');
  assert.equal(already.invoiceVersion,2);
  await assert.rejects(()=>confirmInvoiceQuantities(svc,ws,{...req,
     pendingCommandId:'wrong-confirmation',proposed:{
      ...proposed,totalAmount:570}},'user-1',access),
    /CONFIRMED_QUANTITY_VERSION_CHANGED_NEEDS_REVIEW/);
  await assert.rejects(()=>confirmInvoiceQuantities(svc,ws,req,'other-user',access),
    /CONFIRMED_QUANTITY_REPLAY_MISMATCH/);
  assert.equal((await pool.query(
    "SELECT count(*)::integer AS n FROM sync_records WHERE workspace=$1 AND entity='journalEntries'",
    [ws])).rows[0].n,4);
  assert.equal((await pool.query('SELECT count(*)::integer AS n FROM sync_events WHERE workspace=$1',
    [ws])).rows[0].n,1);
 }finally{
  await pool.end();
  await root.query('DROP SCHEMA IF EXISTS "'+schema+'" CASCADE');
  await root.end();
 }
});
