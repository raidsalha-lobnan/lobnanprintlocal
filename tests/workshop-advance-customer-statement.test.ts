import test from 'node:test';
import assert from 'node:assert/strict';
import {calculatePartyTrueBalance,generateAccountStatement} from '../src/utils/statementGenerator';
import {workshopAdvanceStatementInfo} from '../src/utils/workshopAdvanceStatement';
import {getInvoiceTreasuryDisplay} from '../src/utils/invoiceStatusUtils';
import type {Invoice,Party,PaymentVoucher,PrintJobOrder} from '../src/types';

const customer={
 id:'cust-advance',name:'عميل الورشة',code:'CUST-0077',type:'customer',
 balance:0,openingBalance:0
} as Party;
const allocationId='workshop-allocate-'+'a'.repeat(40);
const job={
 id:'job-advance',orderNumber:'JOB-2026-0007',
 customerId:customer.id,customerName:customer.name,
 status:'ready',createdAt:'2026-12-12',deliveryDate:'2026-12-14',
 totalPrice:0,depositPaid:0,remainingBalance:0,unitCost:0,
 items:[{itemId:'i1',itemName:'Poster'}]
} as PrintJobOrder;
const receipt={
 id:'vch-advance',voucherNumber:'RCT-00000091',
 type:'receipt',partyType:'customer',
 partyId:customer.id,partyName:customer.name,
 date:'2026-12-13',amount:30,baseAmount:30,
 currency:'ILS',exchangeRate:1,paymentMethod:'cash',
 accountCode:'1201',treasuryAccountCode:'CASH-1101',
 workshopOrderId:job.id,workshopAdvanceVersion:1,
 description:'عربون نقدي لأمر الورشة'
} as PaymentVoucher;
const invoice={
 id:'inv-workshop',invoiceNumber:'INV-00000073',
 type:'pos',date:'2026-12-14',customerId:customer.id,
 customerName:customer.name,workflowStatus:'ready',
 isOfficial:true,isAccountingPosted:true,postedAt:'2026-12-14T09:00:00Z',
 items:[{itemId:'i1',itemName:'Poster',quantity:2,unitPrice:50,
 discount:0,tax:0,total:100}],
 subtotal:100,discountTotal:0,taxRate:0,taxAmount:0,
 totalAmount:100,baseTotalAmount:100,
 paidAmount:30,basePaidAmount:30,remainingAmount:70,
 baseRemainingAmount:70,receiptVoucherTotalBase:30,
 cashPaidAmount:0,bankPaidAmount:0,paymentMethod:'credit',
 status:'partial',paymentStatus:'partially_paid_cash',
 currency:'ILS',exchangeRate:1,
 workshopAdvanceVoucherId:receipt.id,
 workshopAdvanceAllocationId:allocationId
} as Invoice;
const allocatedJob={...job,associatedInvoiceId:invoice.id,
 workshopAdvanceAllocationId:allocationId};
const allocatedReceipt={...receipt,referenceInvoiceId:invoice.id,
 workshopAdvanceAllocationId:allocationId,
 workshopAdvanceAllocationProof:'b'.repeat(64),
 workshopAdvanceAppliedAt:'2026-12-14T10:00:00Z'};
const statement=(invoices:Invoice[],vouchers:PaymentVoucher[],jobs:PrintJobOrder[])=>
 generateAccountStatement({party:customer,invoices,vouchers,
  printOrders:jobs,purchases:[],fromDate:'2026-12-01',toDate:'2026-12-31'});

test('unallocated workshop advance appears ONCE as a customer credit and is identified on A4 notes',()=>{
 const s=statement([],[receipt],[job]);
 assert.equal(s.openingBalance,0);
 assert.equal(s.rows.length,1);
 assert.equal(s.rows[0].type,'receipt');
 assert.equal(s.rows[0].typeLabel,'عربون أمر ورشة');
 assert.match(s.rows[0].voucherNotes||'',/JOB-2026-0007/);
 assert.match(s.rows[0].voucherNotes||'',/لم يُخصص لفاتورة/);
 assert.equal(s.totalDebit,0);assert.equal(s.totalCredit,30);
 assert.equal(s.closingBalance,-30,'negative = customer has a credit balance');
 assert.equal(calculatePartyTrueBalance(customer,[],[receipt],[],[],[],[job]),-30);
});

test('applying original workshop receipt to a posted invoice DOES NOT add a second payment',()=>{
 const s=statement([invoice],[allocatedReceipt],[allocatedJob]);
 assert.equal(s.rows.length,2,'one original sale and one original cash receipt');
 assert.equal(s.rows.filter(r=>r.type==='receipt').length,1);
 assert.equal(s.rows.filter(r=>r.type==='invoice').length,1);
 assert.equal(s.rows.find(r=>r.type==='invoice')?.paidAmount,30);
 assert.equal(s.rows.find(r=>r.type==='invoice')?.remainingAmount,70);
 assert.equal(s.rows.find(r=>r.type==='receipt')?.credit,30);
 assert.match(s.rows.find(r=>r.type==='receipt')?.voucherNotes||'',/INV-00000073/);
 assert.equal(s.totalDebit,100);assert.equal(s.totalCredit,30);
 assert.equal(s.closingBalance,70);
 assert.equal(calculatePartyTrueBalance(customer,[invoice],
  [allocatedReceipt],[],[],[],[allocatedJob]),70);
});

test('reversed workshop deposit disappears from business totals and restores invoice receivable',()=>{
 const reversedInvoice={...invoice,paidAmount:0,basePaidAmount:0,
  remainingAmount:100,baseRemainingAmount:100,
  receiptVoucherTotalBase:0,status:'unpaid' as const,paymentStatus:'credit' as const};
 const reversedReceipt={...allocatedReceipt,status:'reversed' as const,
  reversalCommandId:'reverse-advance',reversalReason:'Refunded'};
 const s=statement([reversedInvoice],[reversedReceipt],[allocatedJob]);
 assert.equal(s.rows.length,1);
 assert.equal(s.rows[0].type,'invoice');
 assert.equal(s.totalDebit,100);assert.equal(s.totalCredit,0);
 assert.equal(s.closingBalance,100);
 assert.equal(calculatePartyTrueBalance(customer,[reversedInvoice],
  [reversedReceipt],[],[],[],[allocatedJob]),100);
});

test('never show an unverified invoice allocation as settled merely from referenceInvoiceId',()=>{
 const mismatched={...allocatedReceipt,referenceInvoiceId:'inv-unrelated'};
 const s=statement([invoice],[mismatched],[allocatedJob]);
 assert.equal(s.rows.filter(r=>r.type==='receipt').length,1);
 assert.match(s.rows.find(r=>r.type==='receipt')?.voucherNotes||'',/يحتاج مراجعة/);
 assert.doesNotMatch(s.rows.find(r=>r.type==='receipt')?.voucherNotes||'',/خُصص للفاتورة/);
 assert.equal(s.closingBalance,70,'display warning is not an unapproved balance adjustment');
});

test('ordinary customer receipt keeps the historical label and amount unchanged',()=>{
 const normal={...receipt,id:'vch-other',workshopOrderId:undefined,
  workshopAdvanceVersion:undefined,description:'سند قبض عادي'};
 assert.equal(workshopAdvanceStatementInfo(normal,[job],[invoice]),null);
 const s=statement([],[normal],[job]);
 assert.equal(s.rows.length,1);
 assert.equal(s.rows[0].typeLabel,'سند قبض');
 assert.equal(s.rows[0].voucherNotes,'سند قبض عادي');
 assert.equal(s.totalCredit,30);assert.equal(s.closingBalance,-30);
});

test('an invoice that began as credit shows a linked receipt, never falsely claims completely unpaid',()=>{
 const linked=getInvoiceTreasuryDisplay(invoice,[]);
 assert.match(linked.label,/سندات قبض مرتبطة/);
 assert.match(linked.label,/مدفوع 30\.00/);
 assert.match(linked.label,/متبقٍ 70\.00/);
 assert.doesNotMatch(linked.label,/آجل/);
 assert.equal(linked.accountCode,'credit',
   'invoice-only display cannot guess the actual receipt treasury');
 const reversed={...invoice,paidAmount:0,basePaidAmount:0,
  remainingAmount:100,baseRemainingAmount:100,receiptVoucherTotalBase:0};
 assert.match(getInvoiceTreasuryDisplay(reversed,[]).label,/آجل/);
});
