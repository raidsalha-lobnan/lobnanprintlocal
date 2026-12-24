import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import pg from 'pg';
import {SyncService} from '../sync-service.mjs';
import {revisePostedInvoice} from '../invoice-revision-service.mjs';
import {reviseVoucherTreasury} from '../voucher-treasury-revision.mjs';
import {reverseStandaloneVoucher} from '../standalone-voucher-reversal.mjs';
import {resolveAccess} from '../access-policy.mjs';
const url=process.env.TEST_DATABASE_URL;
const rec=(entity,id,value,expectedVersion=0)=>({entity,id,value,expectedVersion});
const only=(rows,entity,id)=>rows.find(x=>x.entity===entity&&(!id||x.id===id));
for(const correct of [false,true])test('REAL PostgreSQL: linked ILS customer receipt reversal '+(correct?'after treasury correction':'without correction')+', restores the SAME posted invoice and is idempotent',{skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url,max:4});
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  const workspace='ci-linked-reversal-'+crypto.randomUUID(),service=new SyncService(pool);
  const push=(id,changes,extra={})=>service.push(workspace,{id,workspaceId:workspace,changes,...extra});
  const invoiceId='inv-pos-linked-reversal',voucherId='vch-linked-one';
  await push('seed',[
   rec('parties','party1',{id:'party1',name:'Customer',code:'CUST-0002',
     type:'customer',balance:0}),
   rec('inventory','sku1',{id:'sku1',name:'Paper',code:'PRI-0002',
     category:'print_raw',stockQuantity:6,purchasePrice:10,sellingPrice:50}),
   rec('warehouses','wh1',{id:'wh1',name:'Main',status:'active',branchId:'b1'}),
   rec('treasuries','treasury-cash-main',{id:'treasury-cash-main',
     accountCode:'CASH-1101',name:'Main cash',type:'cash_box',isDefault:true,
     status:'active',currency:'ILS',balance:0,currencyBalances:{ILS:0},transactions:[]}),
   rec('treasuries','bank1',{id:'bank1',name:'Bank',accountCode:'CASH-1106',type:'bank_account',status:'active',currency:'ILS',balance:0,currencyBalances:{ILS:0},transactions:[]}),
   ...[['1102','asset'],['1101','asset'],['1201','asset'],['4101','revenue'],['5101','expense'],
      ['1301','asset']].map(([code,type])=>rec('accounts','acc-'+code,
      {id:'acc-'+code,code,type,name:'Account '+code,balance:0})),
   rec('roles','role1',{id:'role1',code:'SYS_ADMIN',permissions:{
     view:true,view_pos:true,view_invoices:true,view_accounting:true,view_inventory:true,
     add:true,edit:true,soft_delete:true,create_receipt:true}})
  ]);
  const draft={id:invoiceId,invoiceNumber:'TEMP-'+invoiceId,type:'pos',
   date:'2026-12-13',branchId:'b1',warehouse:'Main',customerId:'party1',
   counterpartyType:'customer',counterpartyId:'party1',customerName:'Customer',
   items:[{itemId:'sku1',itemName:'Paper',category:'print_raw',
     quantity:2,unitPrice:50,discount:0,tax:0,total:100}],
   subtotal:100,discountTotal:0,taxRate:0,taxAmount:0,
   totalAmount:100,baseTotalAmount:100,
   paidAmount:0,basePaidAmount:0,remainingAmount:100,baseRemainingAmount:100,
   currency:'ILS',exchangeRate:1,paymentMethod:'credit',status:'unpaid',
   workflowStatus:'print_internal',isAccountingPosted:false,
   createdAt:'2026-12-13T08:00:00.000Z',statusHistory:[]};
  const created=await push('create-original',[rec('invoices',invoiceId,draft)],
    {atomicInvoiceId:invoiceId});
  const original=only(created.changes,'invoices',invoiceId);
  const access=await resolveAccess(pool,workspace,{id:'u1',status:'active',
    roleId:'role1',allowedBranchIds:['b1']});
  await revisePostedInvoice(service,workspace,{
   commandId:'post-original',invoiceId,expectedVersion:original.version,
   proposed:{...original.value,workflowStatus:'ready',
     statusHistory:[{id:'h1',previousStatus:'print_internal',newStatus:'ready'}]}
  },'u1',access);
  let rows=(await service.bootstrap(workspace)).records;
  assert.equal(only(rows,'invoices',invoiceId).value.isAccountingPosted,true);
  assert.equal(only(rows,'parties','party1').value.balance,100);
  const createdVoucher=await push('customer-linked-receipt',[rec('vouchers',voucherId,{
    id:voucherId,voucherNumber:'AUTO-RECEIPT',type:'receipt',
    date:'2026-12-13',partyId:'party1',partyName:'Customer',partyType:'customer',
    amount:40,baseAmount:40,currency:'ILS',exchangeRate:1,
    paymentMethod:'cash',treasuryAccountCode:'CASH-1101',accountCode:'1201',
    referenceInvoiceId:invoiceId,description:'Linked client receipt'
  })]);
  const voucher=only(createdVoucher.changes,'vouchers',voucherId);
  assert.match(voucher.value.voucherNumber,/^RCT-/);
  rows=(await service.bootstrap(workspace)).records;
  assert.equal(only(rows,'invoices',invoiceId).value.paidAmount,40);
  assert.equal(only(rows,'invoices',invoiceId).value.receiptVoucherTotalBase,40);
  assert.equal(only(rows,'parties','party1').value.balance,60);
  assert.equal(only(rows,'treasuries','treasury-cash-main').value.balance,40);
  if(correct){
    const before=only(rows,'invoices',invoiceId);
    await reviseVoucherTreasury(service,workspace,{voucherId,expectedVersion:voucher.version,commandId:'vtr-linked-one',treasuryAccountCode:'CASH-1106',confirmed:true},'u1',access);
    rows=(await service.bootstrap(workspace)).records;
    assert.deepEqual(only(rows,'invoices',invoiceId),before);
    assert.equal(only(rows,'treasuries','bank1').value.balance,40);
    assert.equal(only(rows,'parties','party1').value.balance,60);
  }
  const head=await service.head(workspace);
  const request={voucherId,expectedVersion:voucher.version+(correct?1:0),confirmed:true,
    reason:'Customer confirmed full refund of linked receipt'};
  const reversed=await reverseStandaloneVoucher(service,workspace,request,'u1',access);
  assert.deepEqual(await reverseStandaloneVoucher(service,workspace,request,'u1',access),
    JSON.parse(JSON.stringify(reversed)));
  assert.equal(await service.head(workspace),head+1);
  rows=(await service.bootstrap(workspace)).records;
  const inv=only(rows,'invoices',invoiceId).value;
  assert.equal(inv.id,invoiceId);
  assert.equal(inv.invoiceNumber,original.value.invoiceNumber);
  assert.equal(inv.isAccountingPosted,true);
  assert.equal(inv.paidAmount,0);
  assert.equal(inv.basePaidAmount,0);
  assert.equal(inv.receiptVoucherTotalBase,0);
  assert.equal(inv.remainingAmount,100);
  assert.equal(inv.baseRemainingAmount,100);
  assert.equal(inv.status,'unpaid');
  assert.equal(inv.paymentStatus,'credit');
  assert.equal(only(rows,'vouchers',voucherId).value.status,'reversed');
  assert.equal(rows.filter(r=>r.entity==='vouchers').length,1);
  assert.equal(rows.filter(r=>r.entity==='journalEntries').length,correct?5:4);
  assert.equal(rows.filter(r=>r.entity==='journalEntries'&&r.value.referenceType==='pos_invoice').length,1);
  assert.equal(rows.filter(r=>r.entity==='journalEntries'&&r.value.referenceType==='receipt').length,1);
  assert.equal(rows.filter(r=>r.entity==='journalEntries'&&r.value.referenceType==='voucher_reversal').length,1);
  assert.equal(only(rows,'treasuries','treasury-cash-main').value.balance,0);
  assert.equal(only(rows,'treasuries','treasury-cash-main').value.transactions.length,2);
  assert.equal(only(rows,'parties','party1').value.balance,100);
  assert.equal(only(rows,'treasuries','bank1').value.balance,0);
  assert.equal(only(rows,'accounts','acc-1102').value.balance,0);
  assert.equal(only(rows,'accounts','acc-1101').value.balance,0);
  assert.equal(only(rows,'accounts','acc-1201').value.balance,100);
  assert.equal(only(rows,'inventory','sku1').value.stockQuantity,4);
  await assert.rejects(reverseStandaloneVoucher(service,workspace,
    {...request,reason:'different refund request'},'u1',access),
    /VOUCHER_REVERSAL_RETRY_ID_OR_OWNER_MISMATCH/);
  assert.equal(await service.head(workspace),head+1);
 }finally{await pool.end();}
});
