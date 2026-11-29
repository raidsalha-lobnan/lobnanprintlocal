import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../src/components/TaxInvoicePrintView.tsx',import.meta.url),'utf8');
test('new tax invoice reads next number from persistent archive',()=>{
 assert.match(s,/const reset=async\(\)=>[\s\S]*?await getNextTaxSerial\(\);setNextSerial\(next\);setSequenceReady\(true\);clearForm\(next\)/);
});
test('archive button toggles back to entry without discarding draft',()=>{
 assert.match(s,/if\(tab==='archive'\)\{setTab\('edit'\);\}else\{setTab\('archive'\);void refreshArchive\(\);\}/);
});
test('PDF action persists the record before exporting its committed image',()=>{
 assert.match(s,/const exportPdf=\(\)=>void saveInvoice\('pdf'\)/);
 const save=s.slice(s.indexOf('const saveInvoice='),s.indexOf('const openInvoice='));
 assert.ok(save.indexOf('await saveTaxPrintRecord(record')>=0);
 assert.ok(save.indexOf('await downloadTaxPdf(record)')>save.indexOf('await saveTaxPrintRecord(record'));
 assert.match(s,/readSavedImage\(record.renderedPng\)/);
 assert.match(save,/لكن تعذر إنشاء PDF/);
});
