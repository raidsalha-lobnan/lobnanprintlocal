import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const preview=readFileSync(new URL('../src/components/InvoicePrintModal.tsx',import.meta.url),'utf8');
const css=readFileSync(new URL('../src/index.css',import.meta.url),'utf8');

test('print preview keeps zoom, fit and page navigation together',()=>{
 assert.match(preview,/className="invoice-sidebar-compact-controls"/);
 assert.match(preview,/className="invoice-sidebar-zoom-control"/);
 assert.match(preview,/className="invoice-sidebar-page-control"/);
 assert.match(preview,/setSalesZoom\(0\)/);
 assert.match(preview,/changeSalesPage\(-1\)/);
 assert.match(preview,/changeSalesPage\(1\)/);
 assert.doesNotMatch(preview,/<h3>التنقل بين الصفحات<\/h3>/);
});
test('paper and margins are side-by-side and PDF, CSV and Print stay visible',()=>{
 assert.match(preview,/className="invoice-sidebar-settings-grid"/);
 assert.match(preview,/invoice-sidebar-file-actions/);
 assert.match(preview,/invoice-sidebar-file-actions'\+\(printFormat==='sales'/);
 assert.match(preview,/invoice-sidebar-print" onClick=\{handlePrint\}/);
 assert.match(css,/\.invoice-sidebar-file-actions\.with-csv\s*\{\s*grid-template-columns:\s*repeat\(2/);
 assert.match(css,/@media screen and \(max-height:\s*510px\)/);
});
test('customer-facing sidebar QR status stays short, but retains full detail in tooltip',()=>{
 assert.match(preview,/ready:'PDF جاهز عبر QR'/);
 assert.match(preview,/aria-label=\{qrStatusDetail\}/);
 assert.match(preview,/title=\{qrStatusDetail\}/);
 assert.match(css,/text-overflow:\s*ellipsis/);
 assert.match(css,/white-space:\s*nowrap/);
});
