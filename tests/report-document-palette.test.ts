import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=(file:string)=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const css=read('src/index.css');
test('document palette covers nested items, statement records, all A4 report table headers and totals',()=>{
 assert.match(css,/--report-heading-bg: #c1d1e3/);
 assert.match(css,/--report-heading-ink: #172b45/);
 assert.match(css,/--report-rule: #475569/);
 assert.ok(css.includes('.report-a4-container table:not(.report-sub-table):not(.sub-table) > thead > tr > :is(th, td)'));
 assert.match(css,/--report-table-header-bg: #dce8f2/);
 assert.ok(css.includes('.report-table td.print-allow-break .invoice-financial-strip'));
 assert.ok(css.includes('.report-table .invoice-financial-strip'));
 assert.ok(css.includes('.report-a4-container table > tfoot'));
 assert.match(css,/invoice-financial-strip,\s*\.report-table \.report-receipt-detail-row > td \{[^}]*border-top: 2px solid var\(--report-rule\)[^}]*border-bottom: 2px solid var\(--report-rule\)/);
 const party=read('src/components/UnifiedPartyStatementDocument.tsx');
 for(const type of ['invoice','receipt','purchase','payment','sales_return','purchase_return'])
  assert.ok(party.includes("'"+type+"'"));
 assert.ok(read('src/components/UnifiedEmployeeStatementDocument.tsx').includes('employee-sales-invoice-heading'));
 assert.ok(read('local-server/build-report-runtime.mjs').includes('report-styles.css'));
});
