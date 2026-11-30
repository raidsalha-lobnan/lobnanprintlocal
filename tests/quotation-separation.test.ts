import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import type {Invoice} from '../src/types';
import {isConfirmedSalesInvoice,separateInvoiceConfirmation,separateQuotationConfirmation} from '../src/utils/invoiceConfirmation';
test('numbered quotations and offline quotations never enter sales or awaiting sales',()=>{
 const sale={id:'sale',invoiceNumber:'INV-001',workflowStatus:'new',totalAmount:60} as Invoice;
 const quote={...sale,id:'quote',invoiceNumber:'INV-002',workflowStatus:'quotation'} as Invoice;
 const pending={...quote,id:'pending',invoiceNumber:'TEMP-1'};
 assert.equal(isConfirmedSalesInvoice(quote),false);
 assert.deepEqual(separateInvoiceConfirmation([sale,quote,pending]),{confirmed:[sale],awaitingConfirmation:[]});
});
test('quotation list and financial reports use disjoint sources',()=>{
 const src=(p:string)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
 assert.match(src('src/components/pos/PosQuotationsSidebar.tsx'),/inv.workflowStatus==='quotation'/);
 for(const p of ['src/components/pos/PosDailyInvoicesSidebar.tsx','src/components/ReportsView.tsx','src/components/SalesReturnsView.tsx','src/context/AccountingContext.tsx','local-server/official-report-renderer.mjs'])assert.match(src(p),/workflowStatus!=='quotation'/);
 assert.match(src('local-server/report-ssr.compiled.mjs'),/invoice.workflowStatus === "quotation"\) return false/);
});

test('full quotation register includes confirmed quotations only, keeps local quotations separate',()=>{
 const sale={id:'sale',invoiceNumber:'INV-1',workflowStatus:'new',isOfficial:true} as Invoice;
 const quote={...sale,id:'quote',invoiceNumber:'INV-2',workflowStatus:'quotation',isAccountingPosted:false} as Invoice;
 const pending={...quote,id:'pending',invoiceNumber:'TEMP-3',isOfficial:false};
 assert.deepEqual(separateQuotationConfirmation([sale,quote,pending]),{confirmed:[quote],awaitingConfirmation:[pending]});
 assert.deepEqual(separateInvoiceConfirmation([sale,quote,pending]),{confirmed:[sale],awaitingConfirmation:[]});
});

test('new QUO numbers and historic INV quotations remain visible only in quotation register',()=>{
 const current={id:'new-quote',invoiceNumber:'QUO-0001',workflowStatus:'quotation',isOfficial:true} as Invoice;
 const historic={...current,id:'old-quote',invoiceNumber:'INV-0042'};
 const sale={...current,id:'sale',invoiceNumber:'INV-0043',workflowStatus:'new'} as Invoice;
 assert.deepEqual(separateQuotationConfirmation([current,historic,sale]),{confirmed:[current,historic],awaitingConfirmation:[]});
 assert.deepEqual(separateInvoiceConfirmation([current,historic,sale]),{confirmed:[sale],awaitingConfirmation:[]});
});
