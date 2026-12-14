import test from 'node:test';
import assert from 'node:assert/strict';
import {verifiedInitialInvoiceTender} from '../initial-invoice-tender.mjs';
const base={id:'inv-pos-s1',totalAmount:100,baseTotalAmount:100,
 paidAmount:0,basePaidAmount:0,remainingAmount:100,baseRemainingAmount:100,
 paymentMethod:'credit',status:'unpaid',currency:'ILS',exchangeRate:1};
test('untendered initial invoice posts unchanged',()=>{
 assert.deepEqual(verifiedInitialInvoiceTender(base),
  {paidAmount:0,cashPaidAmount:0,bankPaidAmount:0});
});
test('ILS invoice with source-proven cash, bank and mixed tenders keeps original amounts',()=>{
 assert.deepEqual(verifiedInitialInvoiceTender({...base,paidAmount:40,basePaidAmount:40,
  cashPaidAmount:40,remainingAmount:60,baseRemainingAmount:60,status:'partial'}),
  {paidAmount:40,cashPaidAmount:40,bankPaidAmount:0,
   cashCurrency:'ILS',bankCurrency:'ILS',cashExchangeRate:1,bankExchangeRate:1,
   cashTreasuryCode:'CASH-1101'});
 assert.equal(verifiedInitialInvoiceTender({...base,paidAmount:100,basePaidAmount:100,
   cashPaidAmount:30,bankPaidAmount:70,bankTreasuryCode:'CASH-1102',
   remainingAmount:0,baseRemainingAmount:0,status:'paid'}).bankTreasuryCode,'CASH-1102');
});
test('historical tender without independently verifiable destination is review-only',()=>{
 for(const x of [
  {paidAmount:40,basePaidAmount:40,remainingAmount:60,baseRemainingAmount:60},
  {paidAmount:40,basePaidAmount:40,cashPaidAmount:30,remainingAmount:60,baseRemainingAmount:60},
  {paidAmount:40,basePaidAmount:40,bankPaidAmount:40,remainingAmount:60,baseRemainingAmount:60},
  {paidAmount:40,basePaidAmount:40,cashPaidAmount:40,currency:'USD',exchangeRate:3.5,remainingAmount:60,baseRemainingAmount:60},
  {paidAmount:40,basePaidAmount:40,cashPaidAmount:40,status:'paid',remainingAmount:60,baseRemainingAmount:60},
  {paidAmount:100,basePaidAmount:100,cashPaidAmount:100,status:'unpaid',remainingAmount:0,baseRemainingAmount:0},
  {paidAmount:40,basePaidAmount:40,bankPaidAmount:40,bankTreasuryCode:'CASH-1101',remainingAmount:60,baseRemainingAmount:60},
  {paidAmount:40,basePaidAmount:40,cashPaidAmount:40,cashBaseAmount:45,remainingAmount:60,baseRemainingAmount:60}
 ])assert.throws(()=>verifiedInitialInvoiceTender({...base,status:'partial',...x}),/INITIAL_POSTING_/);
});
