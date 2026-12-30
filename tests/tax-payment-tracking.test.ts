import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {retainNewerTaxPayments} from '../src/services/sharedTaxArchive';
import type {TaxPrintSummary,TaxPaymentTracking} from '../src/services/taxPrintArchive';
const row:TaxPrintSummary={id:'tax-invoice-123',serial:'000561',createdAt:'2026-12-30',updatedAt:'2026-12-30',customer:'عميل',date:'2026-12-30',totalCents:50000,shared:true};
const payment:TaxPaymentTracking={status:'paid',date:'2026-12-30',method:'bank',place:'البنك',reference:'123',notes:'سداد',revision:1,updatedBy:'actor',updatedAt:'2026-12-30'};
test('archive snapshot cannot erase newer payment tracking on refresh or invoice edit',()=>{
 const prior={...row,payment};
 assert.deepEqual(retainNewerTaxPayments([{...row,customer:'تعديل'}],[prior]),[{...row,customer:'تعديل',payment}]);
 assert.deepEqual(retainNewerTaxPayments([{...row,payment:null}],[prior]),[prior]);
 const cleared={...payment,revision:2,status:'unpaid' as const,date:'',method:'' as const,place:'',reference:'',notes:''};
 assert.deepEqual(retainNewerTaxPayments([{...row,payment:cleared}],[prior]),[{...row,payment:cleared}]);
 assert.deepEqual(retainNewerTaxPayments([{...row,id:'another-id'}],[prior]),[{...row,id:'another-id'}]);
});
test('payment dialog does not add fields to the printed payload or invoice save path',()=>{
 const ui=readFileSync(new URL('../src/components/TaxInvoicePrintView.tsx',import.meta.url),'utf8');
 const types=readFileSync(new URL('../src/services/taxPrintArchive.ts',import.meta.url),'utf8');
 assert.doesNotMatch(types.match(/export type TaxPrintData=.*?;/)?.[0]||'',/payment/);
 assert.doesNotMatch(types.match(/export type TaxPrintRecord=.*?;/)?.[0]||'',/payment/);
 assert.match(ui,/حالة السداد/);
 assert.match(ui,/saveTaxPayment\(row.id,payment,row.payment\?\.revision\?\?0/);
 assert.match(ui,/لا قيد محاسبي ولا تظهر في الفاتورة أو PDF/);
});
