import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {generateAccountStatement} from '../src/utils/statementGenerator';
import {
  formatReceiptStatementNotes,formatClearanceStatementNotes,
  splitReceiptStatementDisplay
} from '../src/utils/statementPrintLayout';
import {StatementSingleLineDetails} from '../src/components/common/StatementSingleLineDetails';
import type {Party,PaymentVoucher,DebtClearingRecord} from '../src/types';

const source=(name:string)=>readFileSync(new URL('../'+name,import.meta.url),'utf8');

test('receipt uses the two saved notes in ONE white full-width line without repeating its amount',()=>{
  const result=formatReceiptStatementNotes('تسديد الحساب على دفعتين','الصندوق الرئيسي','حوالة مالية مباشرة');
  assert.equal(result,'ملاحظة: تسديد الحساب على دفعتين   |   الصندوق: الصندوق الرئيسي   |   ملاحظة: حوالة مالية مباشرة');
  assert.equal(formatReceiptStatementNotes('سند قبض وتحصيل دفعة من العميل','',''),'');
  assert.equal(formatReceiptStatementNotes('','','تحويل مباشر'),'ملاحظة: تحويل مباشر');
  assert.equal(formatReceiptStatementNotes('','المحفظة الإلكترونية',''),'الصندوق: المحفظة الإلكترونية');
  const layout=source('src/components/UnifiedPartyStatementDocument.tsx');
  assert.match(layout,/data-statement-receipt-notes/);
  assert.match(layout,/receiptNoteText/);
  assert.match(layout,/<td colSpan=\{6\} className="p-0 bg-white">/);
  assert.doesNotMatch(layout,/المبلغ المقبوض:/);
  assert.doesNotMatch(layout,/إجمالي الدائن:/);
  assert.doesNotMatch(layout,/طريقة الدفع: <bdi/);
});

test('clearing header shows reference then (other party); white line contains only memo and note',()=>{
  assert.equal(formatClearanceStatementNotes('مقاصة تسوية','تحويل مباشر'),'مقاصة تسوية - تحويل مباشر');
  assert.equal(formatClearanceStatementNotes('مقاصة تسوية',''),'مقاصة تسوية');
  assert.equal(formatClearanceStatementNotes('مقاصة تسوية','مقاصة تسوية'),'مقاصة تسوية');
  const doc=source('src/components/UnifiedPartyStatementDocument.tsx');
  assert.match(doc,/row\.type==='clearance' && row\.counterPartyName\?\.trim\(\)/);
  assert.match(doc,/row\.type==='clearance' \? 'مقاصة' : row\.typeLabel/);
  assert.match(doc,/row\.counterPartyName\.trim\(\)/);
  assert.match(doc,/data-statement-clearance-note/);
  assert.doesNotMatch(doc,/الطرف المقابل:/);
  assert.doesNotMatch(doc,/السبب: /);
  assert.doesNotMatch(doc,/بيان التحويل:/);
  assert.doesNotMatch(doc,/ملاحظة التحويل:/);
});

test('receipt discount prints as a separate shaded visual row but leaves totals unchanged',()=>{
  const split=splitReceiptStatementDisplay(1505,50,-1505);
  assert.deepEqual(split,{cashCredit:1455,discount:50,interimBalance:-1455});
  assert.equal(split.cashCredit+split.discount,1505);
  assert.equal(split.interimBalance-split.discount,-1505);
  const cents=splitReceiptStatementDisplay(100.03,0.02,900.08);
  assert.equal(Math.round((cents.cashCredit+cents.discount)*100),10003);
  assert.equal(splitReceiptStatementDisplay(20,0,5).discount,0);
  const doc=source('src/components/UnifiedPartyStatementDocument.tsx');
  assert.match(doc,/data-statement-receipt-discount/);
  assert.match(doc,/receiptRebate > 0/);
  assert.match(doc,/خصم سند القبض/);
  assert.match(doc,/row\.runningBalance\.toFixed\(2\)/);
});

test('statement model carries the independent saved voucher and payment notes and clearance fields',()=>{
  const party={id:'rami',name:'رامي غبون',type:'customer',openingBalance:0,openingBalanceType:'debit'} as Party;
  const vouchers=[{
    id:'vch001',voucherNumber:'RCT-00000007',type:'receipt',date:'2026-11-15',
    partyId:'rami',partyName:'رامي غبون',paymentMethod:'e_wallet',accountCode:'1101',
    amount:1455,baseAmount:1455,discountAmount:50,baseDiscountAmount:50,
    receivableReliefBase:1455,description:'تسديد الحساب على دفعتين',
    paymentNotes:'حوالة مالية مباشرة'
  }] as PaymentVoucher[];
  const clearings=[{
    id:'clear001',clearingNumber:'CLR-2026-00000001',date:'2026-11-28',
    customerId:'rami',customerName:'رامي غبون',supplierId:'other',
    supplierName:'سكاي برنت - حسن البرقوني',amount:200,
    reason:'مقاصة تسوية',notes:'تحويل مباشر',createdBy:'user',
    createdAt:'2026-11-28T12:00:00Z',customerOldBalance:100,
    customerNewBalance:-100,supplierOldBalance:200,supplierNewBalance:0
  }] as DebtClearingRecord[];
  const statement=generateAccountStatement({
    party,fromDate:'2026-11-01',toDate:'2026-12-06',
    invoices:[],purchases:[],vouchers,debtClearings:clearings
  });
  const receipt=statement.rows.find(r=>r.id==='vch001');
  assert.ok(receipt);
  assert.equal(receipt.type,'receipt');
  assert.equal(receipt.voucherNotes,'تسديد الحساب على دفعتين');
  assert.equal(receipt.paymentNotes,'حوالة مالية مباشرة');
  assert.equal(formatReceiptStatementNotes(receipt.voucherNotes,receipt.treasuryName,receipt.paymentNotes),
    'ملاحظة: تسديد الحساب على دفعتين   |   ملاحظة: حوالة مالية مباشرة');
  assert.equal(receipt.receiptDiscount,50);
  assert.equal(receipt.credit,1505);
  const clearance=statement.rows.find(r=>r.type==='clearance');
  assert.ok(clearance);
  assert.equal(clearance.counterPartyName,'سكاي برنت - حسن البرقوني');
  assert.equal(clearance.typeLabel,'مقاصة');
  assert.equal(clearance.reason,'مقاصة تسوية');
  assert.equal(clearance.voucherNotes,'تحويل مباشر');
  assert.equal(statement.totalCredit,1705);
  assert.equal(statement.closingBalance,-1705);

  // The same clearance is printed under the same short title from the
  // supplier's perspective; amounts still reverse debit/credit correctly.
  const supplier={id:'other',name:'سكاي برنت - حسن البرقوني',type:'supplier',
    openingBalance:0,openingBalanceType:'credit'} as Party;
  const supplierStatement=generateAccountStatement({
    party:supplier,fromDate:'2026-11-01',toDate:'2026-12-06',
    invoices:[],purchases:[],vouchers:[],debtClearings:clearings
  });
  const supplierClearance=supplierStatement.rows.find(r=>r.type==='clearance');
  assert.ok(supplierClearance);
  assert.equal(supplierClearance.typeLabel,'مقاصة');
  assert.equal(supplierClearance.counterPartyName,'رامي غبون');
  assert.equal(supplierClearance.debit,200);
  assert.equal(supplierClearance.credit,0);
});

test('single-line note keeps the full original text in its accessible white row',()=>{
  const note='ملاحظة الفاتورة: طباعة اختبارات وكراسات عدد الورق أسود 920 شيكل + كفرات، كراسات عدد 560 شيكل، مواصلات 25 شيكل';
  const html=renderToStaticMarkup(React.createElement(StatementSingleLineDetails,{text:note}));
  assert.match(html,/class="statement-single-line-details/);
  assert.match(html,/title=/);
  assert.match(html,/aria-label=/);
  assert.ok(html.includes(note));
  const css=source('src/index.css');
  assert.match(css,/\.report-table tbody > tr\.statement-detail-line > td/);
  assert.match(css,/background: #ffffff !important/);
  assert.match(css,/white-space: nowrap/);
  const doc=source('src/components/UnifiedPartyStatementDocument.tsx');
  assert.match(doc,/data-statement-invoice-note/);
  assert.match(doc,/invoiceDetailText/);
  assert.match(doc,/'ملاحظة: '\+trimmedNote/);
  assert.match(doc,/row\.treasuryName,row\.paymentNotes\|\|row\.transferReference/);
});
