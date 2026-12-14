import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {prepareLinkedPrintOrderCashReceipt} from '../src/business/linkedPrintOrderReceipt';
const job:any={id:'job1',orderNumber:'JOB-2026-0057',
 associatedInvoiceId:'inv-pos-1',customerId:'c1',customerName:'Buyer',
 totalPrice:0,depositPaid:0,remainingBalance:0,unitCost:0};
const invoice:any={id:'inv-pos-1',invoiceNumber:'INV-00005555',
 customerId:'c1',customerName:'Buyer',isOfficial:true,isAccountingPosted:true,
 postedAt:'2026-12-13T07:00:00Z',currency:'ILS',exchangeRate:1,
 totalAmount:100,paidAmount:20,remainingAmount:80};
test('zero-money workshop link collects cash only via an existing official invoice, never a workshop journal',()=>{
 const receipt=prepareLinkedPrintOrderCashReceipt(job,invoice,30,'cash','2026-12-13');
 assert.equal(receipt.referenceInvoiceId,invoice.id);
 assert.equal(receipt.partyId,'c1');
 assert.equal(receipt.paymentMethod,'cash');
 assert.equal(receipt.treasuryAccountCode,'CASH-1101');
 assert.equal(receipt.accountCode,'1201');
 assert.equal(receipt.amount,30);
 assert.equal(receipt.baseAmount,30);
 assert.equal(receipt.relatedDocId,undefined,'SQL receipt service owns invoice settlement evidence');
});
test('all missing invoice, unposted, historical money, forex and unselected bank cases are blocked',()=>{
 for(const o of [
   {...job,associatedInvoiceId:undefined},
   {...job,customerId:'other'},
   {...job,depositPaid:20},
   {...job,remainingBalance:80},
   {...job,totalPrice:100}
 ])assert.throws(()=>prepareLinkedPrintOrderCashReceipt(o,invoice,20,'cash','2026-12-13'),
   /PRINT_ORDER_/);
 for(const i of [
   {...invoice,isAccountingPosted:false},
   {...invoice,isOfficial:false},
   {...invoice,postedAt:undefined},
   {...invoice,subCustomerId:'sub-1'},
   {...invoice,currency:'USD',exchangeRate:3.4},
   {...invoice,paidAmount:30,remainingAmount:80}
 ])assert.throws(()=>prepareLinkedPrintOrderCashReceipt(job,i,20,'cash','2026-12-13'),
   /PRINT_ORDER_/);
 for(const [amount,method] of [
   [90,'cash'],[0,'cash'],[-1,'cash'],[20,'bank_transfer'],[20,'card']
 ] as const)assert.throws(()=>prepareLinkedPrintOrderCashReceipt(job,invoice,amount,method,'2026-12-13'),/PRINT_ORDER_/);
});
test('secure print-order collection returns after the shared server-atomic receipt; legacy UI journal is unreachable',()=>{
 const context=readFileSync(new URL('../src/context/AccountingContext.tsx',import.meta.url),'utf8');
 const block=context.slice(context.indexOf('  const collectPrintOrderPayment = '),
   context.indexOf('  const deletePrintOrder = '));
 const secured=block.slice(block.indexOf('if(secureLoginEnabled())'),block.indexOf('setPrintOrders(prev'));
 assert.match(secured,/prepareLinkedPrintOrderCashReceipt/);
 assert.match(secured,/postSettlementVoucherAtomic/);
 assert.match(secured,/return;/);
 assert.doesNotMatch(secured,/addJournalEntry|setParties\(/);
});
