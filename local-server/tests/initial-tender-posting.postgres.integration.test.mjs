import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import pg from 'pg';
import {SyncService} from '../sync-service.mjs';
import {revisePostedInvoice} from '../invoice-revision-service.mjs';
import {resolveAccess} from '../access-policy.mjs';
const url=process.env.TEST_DATABASE_URL;
const record=(entity,id,value,expectedVersion=0)=>({entity,id,value,expectedVersion});
const first=(records,entity,id)=>records.find(r=>r.entity===entity&&r.id===id);
async function withWorkspace(run){
 const pool=new pg.Pool({connectionString:url,max:4});
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  const workspace='ci-initial-tender-'+crypto.randomUUID(),service=new SyncService(pool);
  const push=(id,changes,extra={})=>service.push(workspace,
    {id,workspaceId:workspace,changes,...extra});
  const id='inv-pos-existing-tender',roleId='role1',partyId='party1';
  await push('seed',[
   record('parties',partyId,{id:partyId,code:'CUST-0002',name:'Buyer',
     type:'customer',balance:0}),
   record('inventory','sku1',{id:'sku1',name:'Paper',code:'PRI-0002',
     category:'print_raw',stockQuantity:8,purchasePrice:25,sellingPrice:50}),
   record('warehouses','wh1',{id:'wh1',name:'Main',status:'active',branchId:'b1'}),
   record('treasuries','treasury-cash-main',{id:'treasury-cash-main',
     name:'Cash',type:'cash_box',status:'active',isDefault:true,
     currency:'ILS',accountCode:'CASH-1101',balance:0,
     currencyBalances:{ILS:0},transactions:[]}),
   record('treasuries','treasury-bank-1',{id:'treasury-bank-1',
     name:'Bank',type:'bank_account',status:'active',isDefault:false,
     currency:'ILS',accountCode:'CASH-1102',balance:0,
     currencyBalances:{ILS:0},transactions:[]}),
   record('roles',roleId,{id:roleId,code:'SYS_ADMIN',permissions:{
     view:true,view_pos:true,view_invoices:true,
     add:true,edit:true,view_inventory:true,view_accounting:true}}),
   ...[['1101','asset'],['1102','asset'],['1201','asset'],['4101','revenue'],
      ['5101','expense'],['1301','asset']].map(([code,type])=>
      record('accounts','acc-'+code,{id:'acc-'+code,code,name:'Account '+code,type,balance:0}))
  ]);
  const access=await resolveAccess(pool,workspace,{
    id:'u1',status:'active',roleId,allowedBranchIds:['b1']});
  const draft={id,invoiceNumber:'TEMP-'+id,date:'2026-12-13',
   customerId:partyId,counterpartyId:partyId,counterpartyType:'customer',
   customerName:'Buyer',branchId:'b1',warehouse:'Main',
   items:[{itemId:'sku1',itemName:'Paper',category:'print_raw',
     quantity:2,unitPrice:50,discount:0,tax:0,total:100}],
   subtotal:100,discountTotal:0,taxRate:0,taxAmount:0,
   totalAmount:100,baseTotalAmount:100,paidAmount:60,basePaidAmount:60,
   cashPaidAmount:40,bankPaidAmount:20,
   remainingAmount:40,baseRemainingAmount:40,
   cashTreasuryCode:'CASH-1101',bankTreasuryCode:'CASH-1102',
   currency:'ILS',exchangeRate:1,paymentMethod:'credit',
   paymentStatus:'partial',status:'partial',
   workflowStatus:'print_internal',isAccountingPosted:false,
   createdAt:'2026-12-13T09:00:00.000Z',statusHistory:[]};
  const created=await push('draft',[record('invoices',id,draft)],{atomicInvoiceId:id});
  const baseline=first(created.changes,'invoices',id);
  const proposed={...baseline.value,workflowStatus:'ready',
    statusHistory:[{id:'h1',previousStatus:'print_internal',
      newStatus:'ready',date:'2026-12-13'}]};
  const makeReq=(commandId,proposedValue=proposed)=>({
    commandId,invoiceId:id,expectedVersion:baseline.version,proposed:proposedValue
  });
  await run({pool,workspace,service,push,id,baseline,proposed,makeReq,access});
 }finally{await pool.end();}
}
test('REAL PostgreSQL: initially unpaid-ledger but previously tendered ILS invoice posts EXACTLY one original sale, one pair of cash deposits and conserved debtor balance',{skip:!url},async()=>{
 await withWorkspace(async({pool,workspace,service,id,baseline,makeReq,access})=>{
  const head=await service.head(workspace);
  const request=makeReq('post-initial-with-original-tender');
  const receipt=await revisePostedInvoice(service,workspace,request,'u1',access);
  assert.deepEqual(await revisePostedInvoice(service,workspace,request,'u1',access),
    JSON.parse(JSON.stringify(receipt)),'retry never posts another deposit');
  assert.equal(await service.head(workspace),head+1);
  const rows=(await service.bootstrap(workspace)).records;
  assert.equal(rows.filter(r=>r.entity==='invoices').length,1);
  const invoice=first(rows,'invoices',id).value;
  assert.equal(invoice.invoiceNumber,baseline.value.invoiceNumber);
  assert.equal(invoice.id,baseline.value.id);
  assert.equal(invoice.createdAt,baseline.value.createdAt);
  assert.equal(invoice.isAccountingPosted,true);
  assert.equal(invoice.paidAmount,60);
  assert.equal(invoice.remainingAmount,40);
  assert.equal(invoice.cashPaidAmount,40);
  assert.equal(invoice.bankPaidAmount,20);
  assert.equal(invoice.cashBaseAmount,40);
  assert.equal(invoice.bankBaseAmount,20);
  assert.equal(rows.filter(r=>r.entity==='journalEntries'&&r.value.referenceType==='pos_invoice').length,1);
  assert.equal(rows.filter(r=>r.entity==='journalEntries'&&r.value.referenceType==='cogs').length,1);
  const lines=rows.find(r=>r.entity==='journalEntries'&&r.value.referenceType==='pos_invoice').value.lines;
  for(const [code,expected] of [['1101',40],['1102',20],['1201',40]])
    assert.equal(lines.filter(x=>x.accountCode===code).reduce((s,l)=>s+l.debit-l.credit,0),expected);
  const cash=first(rows,'treasuries','treasury-cash-main').value,
    bank=first(rows,'treasuries','treasury-bank-1').value;
  assert.equal(cash.balance,40);
  assert.equal(bank.balance,20);
  assert.equal(cash.transactions.length,1);
  assert.equal(bank.transactions.length,1);
  assert.equal(cash.transactions[0].referenceId,id);
  assert.equal(bank.transactions[0].referenceId,id);
  assert.equal(first(rows,'parties','party1').value.balance,40);
  assert.equal(first(rows,'inventory','sku1').value.stockQuantity,6);
  assert.equal(first(rows,'accounts','acc-1101').value.balance,40);
  assert.equal(first(rows,'accounts','acc-1102').value.balance,20);
  assert.equal(first(rows,'accounts','acc-1201').value.balance,40);
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM invoice_claims WHERE workspace=$1',
    [workspace])).rows[0].n,1);
 });
});
test('REAL PostgreSQL: old unposted payments lacking evidence remain blocked and all SQL balances unchanged',{skip:!url},async()=>{
 await withWorkspace(async({pool,workspace,service,id,baseline,proposed,makeReq,access})=>{
  // Tamper isolated fixture: stored money remains unchanged but its tender
  // destination is no longer proven. This represents an older client record.
  const invalid={...baseline.value,cashPaidAmount:0,bankPaidAmount:0};
  await pool.query("UPDATE sync_records SET value=$3 WHERE workspace=$1 AND entity='invoices' AND record_id=$2",
    [workspace,id,invalid]);
  const head=await service.head(workspace);
  await assert.rejects(revisePostedInvoice(service,workspace,
    makeReq('unproven-invoice-tender',{
      ...invalid,workflowStatus:'ready',statusHistory:proposed.statusHistory
    }),'u1',access),
    /INITIAL_POSTING_PAID_WITHOUT_PROVEN_TENDER_SPLIT/);
  assert.equal(await service.head(workspace),head);
  const rows=(await service.bootstrap(workspace)).records;
  assert.equal(rows.filter(r=>r.entity==='journalEntries').length,0);
  assert.equal(rows.filter(r=>r.entity==='stockMovements').length,0);
  assert.equal(first(rows,'inventory','sku1').value.stockQuantity,8);
  assert.equal(first(rows,'treasuries','treasury-cash-main').value.balance,0);
  assert.equal(first(rows,'parties','party1').value.balance,0);
 });
});
test('REAL PostgreSQL: cash history already references this invoice, so initial transition refuses to deposit again',{skip:!url},async()=>{
 await withWorkspace(async({pool,workspace,service,id,makeReq,access})=>{
  const row=await pool.query("SELECT value FROM sync_records WHERE workspace=$1 AND entity='treasuries' AND record_id='treasury-cash-main'",[workspace]);
  const cash={...row.rows[0].value,transactions:[{
    id:'historic-tx',referenceId:id,type:'deposit',amount:40,
    baseAmount:40,date:'2026-12-13'}]};
  await pool.query("UPDATE sync_records SET value=$3 WHERE workspace=$1 AND entity='treasuries' AND record_id=$2",
    [workspace,'treasury-cash-main',cash]);
  const head=await service.head(workspace);
  await assert.rejects(revisePostedInvoice(service,workspace,
    makeReq('existing-cash-receipt-rejected'),'u1',access),
    /INITIAL_POSTING_PREEXISTING_TREASURY_PAYMENT_REQUIRES_REVIEW/);
  assert.equal(await service.head(workspace),head);
  const rows=(await service.bootstrap(workspace)).records;
  assert.equal(rows.filter(r=>r.entity==='journalEntries').length,0);
  assert.equal(rows.filter(r=>r.entity==='stockMovements').length,0);
  assert.equal(first(rows,'inventory','sku1').value.stockQuantity,8);
 });
});
