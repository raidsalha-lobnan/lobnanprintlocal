import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {calculateInvoicePrintPageAmounts,printedInvoicePartNumber,printedInvoicePageLabel} from '../src/utils/invoicePrintParts';

const fixture=Array.from({length:40},(_,index)=>({
 itemId:'line-'+(index+1),
 itemName:'بند تجريبي '+(index+1),
 total:(index+1)*1.25
}));
const pages=[fixture.slice(0,15),fixture.slice(15,30),fixture.slice(30,40)];
const invoice={subtotal:1025,discountTotal:17.13,taxAmount:14.37,totalAmount:1022.24};
const toCents=(num:number)=>Math.round(num*100);

test('40 invoice lines print as 15,15,10 without changing the original accounting invoice',()=>{
 assert.deepEqual(pages.map(p=>p.length),[15,15,10]);
 assert.equal(printedInvoicePartNumber('INV-000000103',0,3),'INV-000000103-01');
 assert.equal(printedInvoicePartNumber('INV-000000103',1,3),'INV-000000103-02');
 assert.equal(printedInvoicePartNumber('INV-000000103',2,3),'INV-000000103-03');
 assert.equal(printedInvoicePartNumber('INV-000000103',0,1),'INV-000000103');
 assert.deepEqual([0,1,2].map(i=>printedInvoicePageLabel(i,3)),['1 من 3','2 من 3','3 من 3']);
});
test('printed part totals, discounts, taxes, and grand totals reconcile cent-for-cent',()=>{
 const summary=calculateInvoicePrintPageAmounts(invoice,pages);
 assert.equal(summary.length,3);
 for(const [invoiceKey,pageKey] of [['subtotal','subtotal'],['discountTotal','discount'],['taxAmount','tax'],['totalAmount','total']] as const){
  const allocated=summary.reduce((sum,p)=>sum+toCents(p[pageKey]),0);
  assert.equal(allocated,toCents(invoice[invoiceKey]),invoiceKey);
 }
 assert.equal(summary.reduce((sum,p)=>sum+toCents(p.itemTotal),0),
  fixture.reduce((sum,item)=>sum+toCents(item.total),0));
 assert.equal(invoice.totalAmount,1022.24,'the saved invoice total must not change');
});
test('zero and fractional rows do not introduce pagination or rounding errors',()=>{
 const noItems=calculateInvoicePrintPageAmounts({...invoice,totalAmount:0},[[]]);
 assert.equal(noItems[0].total,0);
 const sparse=calculateInvoicePrintPageAmounts({subtotal:1,discountTotal:0,taxAmount:0,totalAmount:1},[[{total:0}],[{total:0}],[{total:0}]]);
 assert.equal(sparse.reduce((sum,p)=>sum+toCents(p.total),0),100);
});
test('the EXISTING unused-row Z and 15 blank-row markup remain unchanged',()=>{
 const source=readFileSync(new URL('../src/components/InvoicePrintModal.tsx',import.meta.url),'utf8');
 assert.match(source,/function EmptyInvoiceRowsMark\(\{seedText\}/);
 assert.match(source,/invoice-empty-z/);
 assert.match(source,/Array\.from\(\{length:ITEMS_PER_PAGE-chunk\.length\}/);
 assert.match(source,/index===0&&<EmptyInvoiceRowsMark seedText=\{inv\.invoiceNumber\+'\|'\+inv\.date\+'\|'\+chunkIdx\}\/>/);
 assert.match(source,/const ITEMS_PER_PAGE = 15/);
});
test('each printed A5/A4 part includes QR/stamp and page numbering at the bottom, not beside customer',()=>{
 const modal=readFileSync(new URL('../src/components/InvoicePrintModal.tsx',import.meta.url),'utf8');
 const sales=readFileSync(new URL('../src/components/SalesInvoicePrintPage.tsx',import.meta.url),'utf8');
 assert.match(modal,/invoice-a5-signatures" data-invoice-footer><ReportSignatures centerContent=\{<InvoiceQrPaperCenter/);
 assert.match(modal,/invoice-a4-end/);
 assert.match(modal,/invoice-print-page-sequence/);
 assert.doesNotMatch(modal,/badge=\{isMultiPage \?/);
 assert.doesNotMatch(modal,/يتبع باقي البنود في الصفحة التالية/);
 assert.match(sales,/printedInvoicePartNumber\(invoice\.invoiceNumber,pageIndex,pageCount\)/);
 assert.match(sales,/printedInvoicePageLabel\(pageIndex,pageCount\)/);
});
