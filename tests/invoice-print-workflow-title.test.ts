import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {getInvoicePrintTitle,WORKFLOW_STATUS_OPTIONS} from '../src/utils/invoiceStatusUtils';
test('print title follows each workflow status including legacy aliases',()=>{
 assert.equal(getInvoicePrintTitle(undefined),'فاتورة مبيعات');
 assert.equal(getInvoicePrintTitle('new'),'فاتورة مبيعات');
 for(const option of WORKFLOW_STATUS_OPTIONS){
  if(option.id!=='new')assert.equal(getInvoicePrintTitle(option.id),option.label);
 }
 assert.equal(getInvoicePrintTitle('quotation',false,'فاتورة ضريبية مبسطة'),'عرض سعر');
 assert.equal(getInvoicePrintTitle('quotation',true),'عرض سعر');
 assert.equal(getInvoicePrintTitle('new',true),'فاتورة مبيعات (مسودة)');
 assert.equal(getInvoicePrintTitle('designing'),'تصميم');
 assert.equal(getInvoicePrintTitle('in_progress_external'),'طباعة خارجي');
 assert.equal(getInvoicePrintTitle('in_progress_internal'),'طباعة داخلي');
});
test('all four invoice print layouts use the stored workflow title',()=>{
 const page=readFileSync(new URL('../src/components/SalesInvoicePrintPage.tsx',import.meta.url),'utf8');
 const modal=readFileSync(new URL('../src/components/InvoicePrintModal.tsx',import.meta.url),'utf8');
 const pos=readFileSync(new URL('../src/components/PosView.tsx',import.meta.url),'utf8');
 assert.match(page,/getInvoicePrintTitle\(invoice.workflowStatus,isDraft\)/);
 assert.match(modal,/getInvoicePrintTitle\(inv.workflowStatus/);
 assert.match(modal,/title=\{taxStyleTitle\}/);
 assert.match(modal,/title=\{documentTitle\}/);
 assert.match(modal,/receiptTitle=\{hasWorkflowTitle \? documentTitle/);
 assert.match(pos,/setInvoiceWorkflowStatus\(inv.workflowStatus \|\| 'new'\)/);
});
