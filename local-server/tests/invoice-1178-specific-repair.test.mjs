import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareInvoice1178Repair,INVOICE_1178_CASE as c}
  from '../invoice-1178-specific-repair.mjs';

function fixture(){
  const at='2026-12-14T10:40:00.000Z';
  const items=[
    {itemId:'inv-1790637265942',category:'print_raw',quantity:28,unitPrice:1,total:28,discount:0,tax:0,hasDimensions:false},
    {itemId:c.posterId,category:'print_raw',quantity:7000,unitPrice:30,total:210000,discount:0,tax:0,
      hasDimensions:true,length:100,width:70,count:1},
    {itemId:'inv-1791059489235',category:'print_raw',quantity:2,unitPrice:31,total:62,discount:0,tax:0,hasDimensions:false}
  ];
  const invoice={id:c.invoiceId,invoiceNumber:c.invoiceNumber,customerId:c.customerId,
    date:'2026-12-09',warehouse:'MAIN',type:'pos',isOfficial:true,isAccountingPosted:true,
    paymentMethod:'credit',currency:'ILS',exchangeRate:1,workflowStatus:'new',
    items,subtotal:210090,discountTotal:0,taxAmount:0,additionalCharges:0,
    totalAmount:210090,baseTotalAmount:210090,paidAmount:0,basePaidAmount:0,
    remainingAmount:210090,baseRemainingAmount:210090};
  const journal=(id,referenceType,from,to,amount)=>({record_id:id,version:1,value:{
    id,referenceId:c.invoiceId,referenceType,date:invoice.date,
    lines:[{accountCode:from,debit:amount,credit:0},
      {accountCode:to,debit:0,credit:amount}]
  }});
  const movement=(itemId,quantity,totalValue)=>({record_id:'sm-'+itemId,version:1,value:{
    id:'sm-'+itemId,referenceType:'pos_invoice',referenceNumber:c.invoiceNumber,
    sourceInvoiceId:c.invoiceId,itemId,type:'out_sale',date:invoice.date,
    quantity,totalValue,unitPrice:totalValue/quantity
  }});
  return {
    invoiceRow:{record_id:c.invoiceId,version:1,value:invoice},
    journalRows:[journal('sale','pos_invoice','1201','4101',210090),
      journal('cost','cogs','5101','1301',105028.8)],
    movementRows:[movement('inv-1790637265942',28,28),
      movement(c.posterId,15,225),
      movement('inv-1791059489235',2,0.8)],
    partyRow:{record_id:c.customerId,version:62,value:{
      id:c.customerId,type:'customer',balance:1718,openingBalance:342}},
    linkedDocuments:0,priorRevisions:0,now:at
  };
}
test('one-case plan reduces invoice + GL while preserving stock and party records',()=>{
  const input=fixture();
  const snapshot=structuredClone(input);
  const result=prepareInvoice1178Repair(input);
  assert.deepEqual(input,snapshot);
  assert.equal(result.command.changes.length,3);
  assert.deepEqual(result.command.changes.map(x=>x.entity),
    ['invoices','journalEntries','journalEntries']);
  const amended=result.command.changes[0].value;
  assert.equal(amended.totalAmount,540);
  assert.equal(amended.remainingAmount,540);
  assert.equal(amended.items[1].quantity,15);
  assert.equal(amended.items[1].total,450);
  assert.equal(amended.items[1].hasDimensions,false);
  assert.equal(result.command.changes[0].expectedVersion,1);
  const entries=result.command.changes.slice(1).map(x=>x.value);
  assert.equal(entries[0].lines[0].debit,209550);
  assert.equal(entries[0].lines[1].credit,209550);
  assert.equal(entries[1].lines[0].debit,104775);
  assert.equal(entries[1].lines[1].credit,104775);
  assert.ok(result.command.changes.every(x=>!['parties','inventory','stockMovements','vouchers'].includes(x.entity)));
});
test('no repair when invoice version, cost, stock, customer or linked documents change',()=>{
  const cases=[
    p=>{p.invoiceRow.version=2;},
    p=>{p.invoiceRow.value.items[1].quantity=15;},
    p=>{p.journalRows[1].value.lines[0].debit=253.8;},
    p=>{p.movementRows[1].value.quantity=16;},
    p=>{p.movementRows[1].value.sourceInvoiceId='another';},
    p=>{p.partyRow=null;},
    p=>{p.linkedDocuments=1;},
    p=>{p.priorRevisions=1;},
    p=>{p.invoiceRow.value.paidAmount=1;},
    p=>{p.invoiceRow.value.customerId='different';}
  ];
  for(const change of cases){
    const p=fixture();change(p);
    assert.throws(()=>prepareInvoice1178Repair(p),/INVOICE_1178_REPAIR_STOP|REVISION_|UNBALANCED_JOURNAL/);
  }
});
