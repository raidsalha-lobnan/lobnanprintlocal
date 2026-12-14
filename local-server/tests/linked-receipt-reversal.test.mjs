import test from 'node:test';
import assert from 'node:assert/strict';
import {planLinkedCustomerReceiptReversal} from '../linked-receipt-reversal.mjs';
const v={id:'vch-r1',type:'receipt',referenceInvoiceId:'inv-pos-1',
  partyId:'party-1',partyType:'customer',amount:30,baseAmount:30,
  currency:'ILS',exchangeRate:1,paymentMethod:'cash'};
const invoice={id:'inv-pos-1',customerId:'party-1',
  isAccountingPosted:true,isOfficial:true,postedAt:'2026-12-13T00:00:00Z',
  workflowStatus:'ready',currency:'ILS',exchangeRate:1,
  totalAmount:100,baseTotalAmount:100,paidAmount:60,basePaidAmount:60,
  cashPaidAmount:20,bankPaidAmount:0,receiptVoucherTotalBase:40,
  remainingAmount:40,baseRemainingAmount:40,paymentMethod:'credit',status:'partial'};
const row=(value)=>({record_id:value.id,value,version:4});
const extra={...v,id:'vch-r2',amount:10,baseAmount:10,paymentMethod:'bank_transfer'};
const plan=(original=invoice,linked=[row(v),row(extra)],voucher=v)=>
 planLinkedCustomerReceiptReversal(voucher,row(original),linked);
test('reverses exactly one linked receipt, not the sale, restoring invoice outstanding balance',()=>{
 const input=structuredClone(invoice);
 const p=plan();
 assert.equal(p.entity,'invoices');
 assert.equal(p.id,invoice.id);
 assert.equal(p.expectedVersion,4);
 assert.equal(p.value.totalAmount,100);
 assert.equal(p.value.paidAmount,30);
 assert.equal(p.value.receiptVoucherTotalBase,10);
 assert.equal(p.value.remainingAmount,70);
 assert.equal(p.value.status,'partial');
 assert.equal(p.value.paymentStatus,'paid_cash_bank');
 assert.deepEqual(invoice,input,'historical invoice is immutable input');
});
test('final receipt reversal makes original invoice unpaid without creating new identity',()=>{
 const i={...invoice,paidAmount:30,basePaidAmount:30,cashPaidAmount:0,
  receiptVoucherTotalBase:30,remainingAmount:70,baseRemainingAmount:70};
 const p=plan(i,[row(v)]);
 assert.equal(p.value.paidAmount,0);
 assert.equal(p.value.status,'unpaid');
 assert.equal(p.value.paymentStatus,'credit');
 assert.equal(p.value.remainingAmount,100);
});
test('any broken linked receipt history, rates or account baselines are review-only',()=>{
 for(const i of [
  {...invoice,receiptVoucherTotalBase:30},
  {...invoice,paidAmount:30},
  {...invoice,remainingAmount:39},
  {...invoice,currency:'USD'},
  {...invoice,isAccountingPosted:false},
  {...invoice,subCustomerId:'sub'}
 ])assert.throws(()=>plan(i),/LINKED_RECEIPT_/);
 for(const history of [
  [],[row({...v,id:'other'})],
  [row({...v,baseAmount:20}),row(extra)],
  [row(v),row({...extra,currency:'USD'})]
 ])assert.throws(()=>plan(invoice,history),/LINKED_RECEIPT_/);
 assert.throws(()=>plan(invoice,[row(v),row(extra)],{...v,subCustomerId:'sub'}),
  /LINKED_RECEIPT_/);
});
