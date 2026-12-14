import test from 'node:test';
import assert from 'node:assert/strict';
import {planConfirmedQuantityRepair,validateConfirmedQuantityProposal,
  confirmInvoiceQuantities} from '../invoice-quantity-confirmation.mjs';

function fixture(){
 const id='inv-quantity-test';
 const items=[
  {itemId:'paper',itemName:'مقوى',category:'print_raw',quantity:28,unitPrice:1,total:28,
    discount:0,tax:0,hasDimensions:false,notes:''},
  {itemId:'poster',itemName:'بوستر',category:'print_raw',quantity:7000,unitPrice:30,total:210000,
    discount:0,tax:0,hasDimensions:true,length:100,width:70,count:1,notes:'15 بوستر 100*70'},
  {itemId:'sticker',itemName:'ملصق',category:'print_raw',quantity:2,unitPrice:31,total:62,
    discount:0,tax:0,hasDimensions:false,notes:''}
 ];
 const original={id,invoiceNumber:'INV-00001178',customerId:'customer-1',
  date:'2026-12-09',warehouse:'MAIN',branch:'الفرع الرئيسي',type:'pos',isOfficial:true,
  isAccountingPosted:true,workflowStatus:'new',paymentMethod:'credit',
  currency:'ILS',exchangeRate:1,items,subtotal:210090,discountTotal:0,
  taxRate:0,taxAmount:0,additionalCharges:0,totalAmount:210090,
  baseTotalAmount:210090,paidAmount:0,basePaidAmount:0,
  remainingAmount:210090,baseRemainingAmount:210090};
 const proposed={...original,branchId:'br-1',items:items.map(x=>x.itemId==='poster'
   ?{...x,quantity:15,total:450,hasDimensions:false,length:0,width:0}:x),
  subtotal:540,totalAmount:540,baseTotalAmount:540,
  remainingAmount:540,baseRemainingAmount:540};
 const journal=(key,kind,from,to,amount)=>({record_id:key,version:1,value:{
  id:key,referenceId:id,referenceType:kind,date:original.date,
  lines:[{accountCode:from,debit:amount,credit:0},
         {accountCode:to,debit:0,credit:amount}]
 }});
 const movement=(key,itemId,quantity,cost)=>({record_id:key,version:1,value:{
   id:key,referenceNumber:original.invoiceNumber,sourceInvoiceId:id,
   itemId,type:'out_sale',date:original.date,quantity,totalValue:cost,
   unitPrice:cost/quantity}});
 return {workspace:'lobnan_main',commandId:'quantity-repair-test-1178',
   actorId:'user-1',invoiceRow:{record_id:id,version:1,value:original},
   journalRows:[journal('sale','pos_invoice','1201','4101',210090),
     journal('cost','cogs','5101','1301',105028.8)],
   movementRows:[movement('sm-paper','paper',28,28),
     movement('sm-poster','poster',15,225),movement('sm-sticker','sticker',2,0.8)],
   partyRow:{record_id:'customer-1',version:62,value:{
     id:'customer-1',type:'customer',balance:1718,openingBalance:342}},
   relatedDocuments:0,priorRevisions:0,proposed,
   now:'2026-12-14T11:20:00.000Z'};
}
test('confirmed 28/15/2 generates balanced, immutable GL corrections and no stock writes',()=>{
 const f=fixture(); const before=structuredClone(f);
 const p=planConfirmedQuantityRepair(f);
 assert.deepEqual(f,before);
 assert.deepEqual(p.command.changes.map(x=>x.entity),
   ['invoices','journalEntries','journalEntries']);
 const invoice=p.command.changes[0].value;
 assert.equal(invoice.totalAmount,540);
 assert.equal(invoice.items[1].quantity,15);
 assert.equal(invoice.items[1].hasDimensions,false);
 assert.equal(p.audit.postedCOGS,105028.8);
 assert.equal(p.audit.physicalCOGS,253.8);
 assert.equal(p.command.changes[1].value.lines[0].debit,209550);
 assert.equal(p.command.changes[2].value.lines[0].debit,104775);
 assert.ok(p.command.changes.every(x=>!['stockMovements','inventory','parties','vouchers'].includes(x.entity)));
});
test('one user confirmation cannot authorize prices, other documents, speculative movement or account changes',()=>{
 const mutations=[
  f=>{f.proposed.items[1].quantity=16;f.proposed.items[1].total=480;f.proposed.totalAmount=570;f.proposed.subtotal=570;f.proposed.baseTotalAmount=570;f.proposed.remainingAmount=570;f.proposed.baseRemainingAmount=570;},
  f=>{f.proposed.items[1].unitPrice=31;},
  f=>{f.proposed.customerId='different';},
  f=>{f.proposed.items[1].notes='different';},
  f=>{f.proposed.paidAmount=1;},
  f=>{f.invoiceRow.value.paidAmount=1;},
  f=>{f.invoiceRow.value.items[1].total=1;},
  f=>{f.journalRows[0].value.lines[0].debit=500;},
  f=>{f.journalRows.push(structuredClone(f.journalRows[0]));},
  f=>{f.movementRows[1].value.quantity=16;},
  f=>{f.movementRows[1].value.sourceInvoiceId='other';},
  f=>{f.movementRows.push(structuredClone(f.movementRows[1]));},
  f=>{f.relatedDocuments=1;},
  f=>{f.priorRevisions=1;},
  f=>{f.partyRow=null;},
  f=>{f.invoiceRow.value.costPostingEvidence={source:'legacy'};},
  f=>{f.invoiceRow.value.isOfficial=false;}
 ];
 for(const mut of mutations){
   const f=fixture();mut(f);
   assert.throws(()=>planConfirmedQuantityRepair(f),
     /CONFIRMED_QUANTITY_STOP_|REVISION_|INVALID_|UNBALANCED/,
     'Failed to reject '+mut.toString());
 }
});
test('strict unchanged-item proposal cannot be submitted as a new correction',()=>{
 const f=fixture();
 assert.throws(()=>validateConfirmedQuantityProposal(
   f.invoiceRow.value,f.invoiceRow.value),/NO_QUANTITY_CHANGE/);
});
test('server does not repeat a previously applied correction with the same authenticated request',async()=>{
 const f=fixture();let pushes=0;
 const revisions=new Map();let approvedInvoice=f.invoiceRow;
 let journals=f.journalRows;
 const client={async query(sql,params=[]){
   if(sql.startsWith('SELECT request_id,request_fingerprint,actor_id,receipt')){
     const found=revisions.get(params[1]);return {rows:found?[found]:[]};}
   if(sql.startsWith('SELECT request_id,receipt FROM sync_invoice_revision_requests')){
     return {rows:[...revisions.values()].map(x=>({request_id:x.request_id,receipt:x.receipt}))};}
   if(sql.startsWith('INSERT INTO sync_invoice_revision_requests')){
     revisions.set(params[1],{request_id:params[1],request_fingerprint:params[3],
       actor_id:params[4],receipt:JSON.parse(params[5])});return {rows:[]};}
   if(sql.includes("entity='invoices'"))return {rows:[approvedInvoice]};
   if(sql.includes("entity='journalEntries'"))return {rows:journals};
   if(sql.includes("entity='stockMovements'"))return {rows:f.movementRows};
   if(sql.includes("entity='parties'"))return {rows:[f.partyRow]};
   if(sql.includes("entity IN ('vouchers'"))return {rows:[]};
   if(sql.startsWith('INSERT INTO sync_workspaces')||
      sql.startsWith('SELECT next_sequence FROM sync_workspaces'))return {rows:[]};
   throw Error('Unrecognized SQL '+sql.slice(0,90));
 }};
 const svc={withTx:fn=>fn(client),async pushInTx(_ws,command,actor,_client,approved){
   pushes++;assert.equal(approved,f.invoiceRow.record_id);
   assert.equal(actor,'user-1');
   approvedInvoice={...approvedInvoice,version:2,value:command.changes[0].value};
   journals=[...journals,...command.changes.filter(c=>c.entity==='journalEntries')
     .map(c=>({record_id:c.id,version:1,value:c.value}))];
   return {commandId:command.id,changes:command.changes.map(c=>({...c,version:1}))};
 }};
 const request={pendingCommandId:'original-rejected-1178',invoiceId:f.invoiceRow.record_id,
  expectedVersion:1,proposed:f.proposed,confirmed:true};
 const access={canReviseInvoice:()=>true};
 const first=await confirmInvoiceQuantities(svc,f.workspace,request,'user-1',access);
 assert.equal(first.status,'applied');
 assert.equal(first.totalAmount,540);
 assert.equal(first.record.version,2);
 const replay=await confirmInvoiceQuantities(svc,f.workspace,request,'user-1',access);
 assert.deepEqual(replay,first);
 assert.equal(pushes,1);
 assert.equal(journals.length,4);
 assert.equal(f.movementRows.length,3);
 assert.equal(f.partyRow.value.balance,1718);
});
