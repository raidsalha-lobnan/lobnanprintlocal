import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=(p:string)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const css=read('src/index.css');
const invoice=read('src/components/InvoicePrintModal.tsx');
const sales=read('src/components/SalesInvoicePrintPage.tsx');
const returns=read('src/components/SalesReturnsView.tsx');
const purchase=read('src/components/PurchasePrintModal.tsx');
const receipts=read('src/components/VoucherPrintModal.tsx');
test('sales A4 invoice starts at zero top, 6mm sides, and 8mm top on subsequent pages',()=>{
 assert.match(css,/\.sales-invoice-page \{[\s\S]*?width: 210mm;[\s\S]*?padding: 0 6mm 10mm;/);
 assert.match(css,/\.sales-invoice-page:not\(\[data-sales-page="1"\]\) \{ padding-top:8mm; \}/);
 assert.match(css,/\.sales-invoice-page \{[\s\S]*?padding:0 6mm 10mm !important;/);
 assert.match(css,/\.sales-invoice-page:not\(\[data-sales-page="1"\]\) \{ padding-top:8mm !important; \}/);
 assert.match(css,/\.sales-invoice-page\.sales-invoice-compact \{ padding-inline:5mm !important; padding-bottom:6mm !important; \}/);
 assert.match(sales,/data-sales-page=\{pageIndex \+ 1\}/);
 assert.match(invoice,/pageIndex=\{index\} pageCount=\{totalPages\}/);
});
test('full uploaded header image is never clamped inside A4 sales or standard invoice preview',()=>{
 assert.match(css,/\.sales-invoice-page \[data-component="print-header"\] > div:first-child > img \{[\s\S]*?max-height:none !important/);
 assert.match(css,/\.invoice-a4-sheet \[data-component="print-header"\] > div:first-child > img \{[\s\S]*?max-height:none !important/);
 assert.match(css,/\.invoice-preview-a4 \{padding:0 !important;\}/);
 assert.match(css,/\.invoice-a4-sheet \{[\s\S]*?width:210mm;[\s\S]*?min-height:296\.6mm;[\s\S]*?padding:0 6mm 8mm/);
 assert.match(css,/\.invoice-a4-sheet:not\(:first-child\) \{padding-top:8mm;\}/);
 assert.match(invoice,/invoice-a4-sheet space-y-6/);
});
test('framed A5 invoice and purchase/return invoice retain their existing design with the complete header',()=>{
 assert.match(css,/\.invoice-a5-paper \{[\s\S]*?padding:0 4mm 8mm/);
 assert.match(css,/\.invoice-a5-paper:not\(:first-child\) \{padding:8mm 4mm 0;\}/);
 assert.match(css,/\.invoice-a5-template \.print-header > div:first-child > img \{[\s\S]*?max-height:none!important/);
 assert.match(css,/\.purchase-invoice-paper \{[\s\S]*?padding:0 6mm 8mm !important/);
 assert.match(css,/\.sales-return-print-paper \{padding:0 6mm 8mm !important;\}/);
 assert.match(returns,/sales-return-print-paper p-8/);
 assert.match(purchase,/purchase-invoice-paper p-6/);
});
test('no ledger footer, balance line or new number field is added to invoices or receipts',()=>{
 assert.doesNotMatch(invoice,/report-generic-footer|statement-page-footer/);
 assert.doesNotMatch(sales,/report-generic-footer|statement-page-footer/);
 assert.doesNotMatch(purchase,/report-generic-footer|statement-page-footer/);
 assert.doesNotMatch(receipts,/report-generic-footer|statement-page-footer/);
 assert.match(css,/@page salesInvoicePortrait \{ size: A4 portrait; margin: 0; \}/);
 assert.match(css,/@page invoiceCustomA5 \{size:148mm 210mm;margin:0;\}/);
 assert.match(css,/@page receiptVoucherTwoUp/);
});
