import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import pg from 'pg';
import {SyncService} from '../sync-service.mjs';
import {revisePostedInvoice} from '../invoice-revision-service.mjs';
import {applyWorkshopAdvanceToInvoice} from '../workshop-advance-application-service.mjs';
import {reverseStandaloneVoucher} from '../standalone-voucher-reversal.mjs';
import {resolveAccess} from '../access-policy.mjs';

const url=process.env.TEST_DATABASE_URL;
const rec=(entity,id,value,expectedVersion=0)=>({entity,id,value,expectedVersion});
const only=(rows,entity,id)=>rows.find(x=>x.entity===entity&&x.id===id);

test('REAL PostgreSQL: apply one prior workshop cash receipt to original posted invoice with ZERO new cash or journal',{skip:!url},async()=>{
 const pool=new pg.Pool({connectionString:url,max:4});
 try{
  await pool.query(await fs.readFile(new URL('../schema.sql',import.meta.url),'utf8'));
  const workspace='ci-workshop-allocate-'+crypto.randomUUID();
  const service=new SyncService(pool);
  const push=(id,changes,extra={})=>service.push(workspace,{
    id,workspaceId:workspace,changes,...extra});
  const jobId='job-advance-apply-ci-'+crypto.randomUUID();
  const invoiceId='inv-pos-workshop-apply',voucherId='vch-advance-apply';
  const order={id:jobId,orderNumber:'JOB-2026-9061',
   createdAt:'2026-12-13',customerId:'party1',customerName:'Customer',
   totalPrice:0,depositPaid:0,remainingBalance:0,unitCost:0,
   status:'design',items:[{itemId:'sku1',itemName:'Paper'}]};
  await push('seed-workshop-allocation',[
   rec('parties','party1',{id:'party1',name:'Customer',
     code:'CUST-0002',type:'customer',balance:0}),
   rec('inventory','sku1',{id:'sku1',name:'Paper',code:'PRI-0002',
     category:'print_raw',stockQuantity:6,purchasePrice:10,sellingPrice:50}),
   rec('warehouses','wh1',{id:'wh1',name:'Main',status:'active',branchId:'b1'}),
   rec('treasuries','treasury-cash-main',{id:'treasury-cash-main',
     accountCode:'CASH-1101',name:'Main cash',type:'cash_box',
     isDefault:true,status:'active',currency:'ILS',
     balance:0,currencyBalances:{ILS:0},transactions:[]}),
   ...[['1101','asset'],['1201','asset'],['4101','revenue'],
      ['5101','expense'],['1301','asset']].map(([code,type])=>
      rec('accounts','acc-'+code,{id:'acc-'+code,code,type,
        name:'Account '+code,balance:0})),
   rec('roles','role1',{id:'role1',code:'SYS_ADMIN',permissions:{
     view:true,view_pos:true,view_invoices:true,view_print_orders:true,
     view_accounting:true,view_inventory:true,
     add:true,edit:true,soft_delete:true,create_receipt:true}}),
   rec('printOrders',jobId,order)
  ]);
  const advance={id:voucherId,voucherNumber:'AUTO-RECEIPT',
   type:'receipt',date:'2026-12-13',partyId:'party1',
   partyName:'Customer',partyType:'customer',amount:30,baseAmount:30,
   currency:'ILS',exchangeRate:1,paymentMethod:'cash',
   treasuryAccountCode:'CASH-1101',accountCode:'1201',
   workshopOrderId:jobId,workshopAdvanceVersion:1,
   description:'Original standalone workshop cash deposit'};
  await push('save-original-workshop-advance',[rec('vouchers',voucherId,advance)]);
  const draft={id:invoiceId,invoiceNumber:'TEMP-'+invoiceId,type:'pos',
   date:'2026-12-13',branchId:'b1',warehouse:'Main',
   customerId:'party1',counterpartyType:'customer',
   counterpartyId:'party1',customerName:'Customer',
   items:[{itemId:'sku1',itemName:'Paper',category:'print_raw',
     quantity:2,unitPrice:50,discount:0,tax:0,total:100}],
   subtotal:100,discountTotal:0,taxRate:0,taxAmount:0,
   totalAmount:100,baseTotalAmount:100,
   paidAmount:0,basePaidAmount:0,remainingAmount:100,
   baseRemainingAmount:100,currency:'ILS',exchangeRate:1,
   paymentMethod:'credit',status:'unpaid',
   workflowStatus:'print_internal',isAccountingPosted:false,
   createdAt:'2026-12-13T08:00:00.000Z',statusHistory:[]};
  const initial=await push('new-invoice-workshop',[
   rec('invoices',invoiceId,draft)],{atomicInvoiceId:invoiceId});
  const savedDraft=only(initial.changes,'invoices',invoiceId);
  const access=await resolveAccess(pool,workspace,{id:'u1',
   status:'active',roleId:'role1',allowedBranchIds:['b1']});
  assert.equal(access.admin,true);
  await revisePostedInvoice(service,workspace,{
   commandId:'post-original-workshop-invoice',
   invoiceId,expectedVersion:savedDraft.version,
   proposed:{...savedDraft.value,workflowStatus:'ready',
     statusHistory:[{id:'h-workshop',previousStatus:'print_internal',newStatus:'ready'}]}
  },'u1',access);
  const before=(await service.bootstrap(workspace)).records;
  const inv=only(before,'invoices',invoiceId),
    job=only(before,'printOrders',jobId),
    voucher=only(before,'vouchers',voucherId);
  assert.equal(inv.value.isAccountingPosted,true);
  assert.equal(inv.value.remainingAmount,100);
  assert.equal(only(before,'parties','party1').value.balance,70);
  const beforeJournalIds=before.filter(x=>x.entity==='journalEntries').map(x=>x.id).sort();
  const beforeCash=only(before,'treasuries','treasury-cash-main').value;
  const beforeCursor=await service.head(workspace);
  const request={confirmed:true,orderId:jobId,
   voucherId,invoiceId,reason:'Apply confirmed workshop deposit once',
   expectedOrderVersion:job.version,
   expectedVoucherVersion:voucher.version,
   expectedInvoiceVersion:inv.version};
  const receipt=await applyWorkshopAdvanceToInvoice(
   service,workspace,request,'u1',access);
  assert.deepEqual(await applyWorkshopAdvanceToInvoice(
   service,workspace,request,'u1',access),
   JSON.parse(JSON.stringify(receipt)),'same request is idempotent');
  assert.equal(await service.head(workspace),beforeCursor+1,
   'one allocation event, never repeated');
  assert.deepEqual(receipt.changes.map(x=>x.entity),
   ['vouchers','printOrders','invoices']);
  const after=(await service.bootstrap(workspace)).records;
  const allocated=only(after,'invoices',invoiceId).value;
  assert.equal(allocated.invoiceNumber,inv.value.invoiceNumber);
  assert.equal(allocated.isAccountingPosted,true);
  assert.equal(allocated.paidAmount,30);
  assert.equal(allocated.basePaidAmount,30);
  assert.equal(allocated.receiptVoucherTotalBase,30);
  assert.equal(allocated.remainingAmount,70);
  assert.equal(allocated.baseRemainingAmount,70);
  assert.equal(allocated.paymentStatus,'partially_paid_cash');
  assert.equal(only(after,'vouchers',voucherId).value.referenceInvoiceId,invoiceId);
  assert.equal(only(after,'printOrders',jobId).value.associatedInvoiceId,invoiceId);
  assert.deepEqual(after.filter(x=>x.entity==='journalEntries').map(x=>x.id).sort(),beforeJournalIds,
   'no new journal or sale was posted');
  const cash=only(after,'treasuries','treasury-cash-main').value;
  assert.deepEqual(cash,beforeCash,'no second receipt or treasury write');
  assert.equal(only(after,'parties','party1').value.balance,70,
    'existing GL settlement must be reclassified only');
  assert.equal(only(after,'accounts','acc-1201').value.balance,70);
  assert.equal(only(after,'accounts','acc-1101').value.balance,30);
  assert.equal(only(after,'inventory','sku1').value.stockQuantity,4);
  await assert.rejects(applyWorkshopAdvanceToInvoice(service,workspace,
    {...request,reason:'A different allocation attempt'},'u1',access),
    /WORKSHOP_ALLOCATION_RETRY_ID_OR_OWNER_MISMATCH/);
  await assert.rejects(push('forged-client-advance-relink',[
   rec('vouchers',voucherId,{...only(after,'vouchers',voucherId).value,
     referenceInvoiceId:'another-invoice'},
    only(after,'vouchers',voucherId).version)
  ]),/WORKSHOP_ADVANCE_VOUCHER_IMMUTABLE/);
  assert.equal(await service.head(workspace),beforeCursor+1);

  const afterVoucher=only(after,'vouchers',voucherId);
  const reversalRequest={confirmed:true,voucherId,workshopOrderId:jobId,
   expectedVersion:afterVoucher.version,
   reason:'Refund original workshop advance to customer'};
  await assert.rejects(reverseStandaloneVoucher(service,workspace,
    reversalRequest,'u1',access),
    /VOUCHER_REVERSAL_SPECIAL_SETTLEMENT_REVIEW_REQUIRED/,
    'generic voucher reversal must never bypass workshop proof');
  await assert.rejects(reverseStandaloneVoucher(service,workspace,
    {...reversalRequest,workshopOrderId:'wrong-job'},'u1',access,
    {allowWorkshopAdvance:true}),/WORKSHOP_ADVANCE_REVERSAL_ORDER_MISMATCH/);
  const reversed=await reverseStandaloneVoucher(service,workspace,
    reversalRequest,'u1',access,{allowWorkshopAdvance:true});
  assert.deepEqual(await reverseStandaloneVoucher(service,workspace,
    reversalRequest,'u1',access,{allowWorkshopAdvance:true}),
    JSON.parse(JSON.stringify(reversed)));
  assert.equal(await service.head(workspace),beforeCursor+2,
    'one idempotent reversal event only');
  const refunded=(await service.bootstrap(workspace)).records;
  assert.equal(only(refunded,'invoices',invoiceId).value.paidAmount,0);
  assert.equal(only(refunded,'invoices',invoiceId).value.remainingAmount,100);
  assert.equal(only(refunded,'invoices',invoiceId).value.receiptVoucherTotalBase,0);
  assert.equal(only(refunded,'vouchers',voucherId).value.status,'reversed');
  assert.equal(refunded.filter(r=>r.entity==='vouchers').length,1,
    'original voucher retained as permanent evidence');
  assert.equal(refunded.filter(r=>r.entity==='journalEntries').length,
    beforeJournalIds.length+1,'one counter-journal, no new sale');
  assert.equal(refunded.filter(r=>r.entity==='journalEntries'&&
    r.value.referenceType==='voucher_reversal').length,1);
  assert.equal(only(refunded,'treasuries','treasury-cash-main').value.balance,0);
  assert.equal(only(refunded,'treasuries','treasury-cash-main').value.transactions.length,2);
  assert.equal(only(refunded,'parties','party1').value.balance,100);
  assert.equal(only(refunded,'accounts','acc-1201').value.balance,100);
  assert.equal(only(refunded,'accounts','acc-1101').value.balance,0);
  assert.equal(only(refunded,'inventory','sku1').value.stockQuantity,4);
 }finally{await pool.end();}
});
