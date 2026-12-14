import test from 'node:test';
import assert from 'node:assert/strict';
import {assertPrintOrderAccountingIsolation} from '../print-order-accounting-guard.mjs';
const order={id:'job-uuid-1',orderNumber:'JOB-2026-0001',
 createdAt:'2026-12-13',customerId:'party-1',customerName:'Customer',
 items:[{itemId:'sku1',itemName:'Poster'}],
 totalPrice:0,depositPaid:0,remainingBalance:0,unitCost:0,status:'design'};
test('zero-financial workshop ticket is allowed to persist alone',()=>{
 assert.doesNotThrow(()=>assertPrintOrderAccountingIsolation(null,order,order.id));
 assert.doesNotThrow(()=>assertPrintOrderAccountingIsolation(order,
  {...order,status:'printing',notes:'working'},order.id));
});
test('generic server push cannot create or alter unposted print-order money',()=>{
 for(const field of ['depositPaid','remainingBalance','totalPrice','unitCost']){
  const changed={...order,[field]:50};
  assert.throws(()=>assertPrintOrderAccountingIsolation(null,changed,order.id),
    /PRINT_ORDER_FINANCIAL_POSTING_REQUIRES_ATOMIC_SERVER/);
  assert.throws(()=>assertPrintOrderAccountingIsolation(order,changed,order.id),
    /PRINT_ORDER_FINANCIAL_UPDATE_REQUIRES_ATOMIC_SERVER/);
 }
 assert.throws(()=>assertPrintOrderAccountingIsolation(null,
  {...order,associatedInvoiceId:'inv-pos-1'},order.id),
  /PRINT_ORDER_FINANCIAL_POSTING_REQUIRES_ATOMIC_SERVER/);
 assert.throws(()=>assertPrintOrderAccountingIsolation(order,
  {...order,orderNumber:'JOB-2026-0009'},order.id),/PRINT_ORDER_IDENTITY_IMMUTABLE/);
 assert.throws(()=>assertPrintOrderAccountingIsolation(order,
  {...order,customerId:'other-customer'},order.id),/PRINT_ORDER_IDENTITY_IMMUTABLE/);
 assert.throws(()=>assertPrintOrderAccountingIsolation(
  {...order,associatedInvoiceId:'inv-pos-1'},
  {...order,associatedInvoiceId:'inv-pos-1',status:'ready'},order.id),
  /PRINT_ORDER_LINKED_STATUS_REQUIRES_INVOICE_WORKFLOW/);
});
test('deleting a historical financially-linked workshop order is never a generic tombstone',()=>{
 assert.doesNotThrow(()=>assertPrintOrderAccountingIsolation(order,null,order.id));
 for(const legacy of [
  {...order,totalPrice:100},{...order,depositPaid:20},
  {...order,associatedInvoiceId:'inv-pos-1'}
 ])assert.throws(()=>assertPrintOrderAccountingIsolation(legacy,null,order.id),
   /PRINT_ORDER_FINANCIAL_DELETE_REQUIRES_LEDGER_REVERSAL/);
});

test('new offline workshop IDs may propose only their OWN server-reserved temporary serial',()=>{
 const temporary={...order,orderNumber:'TEMP-JOB-'+order.id};
 assert.doesNotThrow(()=>assertPrintOrderAccountingIsolation(null,temporary,order.id));
 assert.throws(()=>assertPrintOrderAccountingIsolation(null,{
   ...temporary,orderNumber:'TEMP-JOB-job-forged'
 },order.id),/PRINT_ORDER_NEW_METADATA_INVALID/);
 assert.throws(()=>assertPrintOrderAccountingIsolation(temporary,{
   ...temporary,orderNumber:'JOB-2026-0001'
 },order.id),/PRINT_ORDER_IDENTITY_IMMUTABLE/);
});

test('server-issued temporary and official JOB serial provenance cannot be rewritten by older clients',()=>{
 const confirmed={...order,isOfficial:true,tempOrderNumber:'TEMP-JOB-'+order.id};
 assert.doesNotThrow(()=>assertPrintOrderAccountingIsolation(confirmed,
  {...confirmed,status:'printing'},order.id));
 assert.throws(()=>assertPrintOrderAccountingIsolation(confirmed,
  {...confirmed,isOfficial:false},order.id),
  /PRINT_ORDER_SERVER_SERIAL_FIELDS_IMMUTABLE/);
 assert.throws(()=>assertPrintOrderAccountingIsolation(confirmed,
  {...confirmed,tempOrderNumber:'TEMP-JOB-forged'},order.id),
  /PRINT_ORDER_SERVER_SERIAL_FIELDS_IMMUTABLE/);
});


test('server rejects malformed standalone workshop item identities and blank customer IDs',()=>{
 for(const invalid of [
  {...order,customerId:'   '},
  {...order,items:[{}]},
  {...order,items:[{itemId:'',itemName:'Poster'}]},
  {...order,items:[{itemId:'sku1',itemName:'   '}]},
  {...order,items:[{itemId:42,itemName:'Poster'}]},
  {...order,items:[{itemId:'sku1',itemName:null}]},
  {...order,items:[{itemId:'sku1',itemName:'Poster'},null]}
 ])assert.throws(()=>assertPrintOrderAccountingIsolation(null,invalid,order.id),
  /PRINT_ORDER_NEW_METADATA_INVALID/);
 assert.doesNotThrow(()=>assertPrintOrderAccountingIsolation(null,order,order.id));
});
