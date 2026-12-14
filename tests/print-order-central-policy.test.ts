import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyNonFinancialPrintOrder,verifyPrintOrderMetadataPatch} from '../src/business/printOrderPolicy';
const sample:any={
 id:'job-0123456789',orderNumber:'JOB-2026-0001',createdAt:'2026-12-13',
 customerId:'party-1',customerName:'Customer',items:[{itemId:'print-1',itemName:'Poster'}],
 totalPrice:0,depositPaid:0,remainingBalance:0,unitCost:0,status:'design'
};
test('standalone print ticket contains NO independent financial effect',()=>{
 assert.doesNotThrow(()=>verifyNonFinancialPrintOrder(sample));
 for(const field of ['totalPrice','depositPaid','remainingBalance','unitCost']){
   assert.throws(()=>verifyNonFinancialPrintOrder({...sample,[field]:20}),
     /PRINT_ORDER_FINANCIAL_POSTING_REQUIRES_ATOMIC_SERVER/);
 }
 assert.throws(()=>verifyNonFinancialPrintOrder({...sample,associatedInvoiceId:'inv-pos-1'}),
   /PRINT_ORDER_INVOICE_LINK_REQUIRES_VERIFIED_WORKFLOW/);
});
test('workshop metadata changes preserve monetary data and invoice link',()=>{
 assert.doesNotThrow(()=>verifyPrintOrderMetadataPatch(sample,{status:'ready',notes:'Printed'}));
 assert.doesNotThrow(()=>verifyPrintOrderMetadataPatch({...sample,totalPrice:100},
   {status:'printing'}));
 for(const changes of [
  {depositPaid:10},{totalPrice:100},{remainingBalance:100},{unitCost:25},
  {associatedInvoiceId:'inv-pos-1'},{orderNumber:'JOB-2026-9999'},
  {id:'another-id'},{createdAt:'2027-12-13'},{customerId:'different-customer'}
 ])assert.throws(()=>verifyPrintOrderMetadataPatch(sample,changes),
   /PRINT_ORDER_.*(?:ATOMIC_SERVER|IMMUTABLE|VERIFIED_WORKFLOW)/);
 assert.throws(()=>verifyPrintOrderMetadataPatch(
   {...sample,associatedInvoiceId:'inv-pos-1'}, {status:'ready'}),
   /PRINT_ORDER_LINKED_INVOICE_STATUS_REQUIRES_INVOICE_WORKFLOW/);
});
