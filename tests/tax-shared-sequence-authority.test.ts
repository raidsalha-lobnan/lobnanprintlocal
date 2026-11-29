import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const ui=readFileSync(new URL('../src/components/TaxInvoicePrintView.tsx',import.meta.url),'utf8');
const svc=readFileSync(new URL('../src/services/sharedTaxArchive.ts',import.meta.url),'utf8');
test('shared sequence is fetched before final render, not inferred from local archive',()=>{
 const save=ui.slice(ui.indexOf('const saveInvoice='),ui.indexOf('const loadFields='));
 assert.ok(save.indexOf('await refreshArchive()')<save.indexOf('renderInvoice(output,documentSerial)'));
 assert.match(save,/data:\{\.\.\.data,serial:documentSerial\}/);
 assert.match(save,/serial:documentSerial\}/);
 assert.match(ui,/ctx.fillText\(documentSerial,454,289,210\)/);
 assert.match(ui,/resolveTaxDraftSerial\(current,nextSerial,centralCount,sharedOnline\)/);
 assert.doesNotMatch(svc,/nextTaxSerial\(local/);
 assert.match(ui,/readOnly=\{!!saved\|\|!!nextSerial\|\|!sequenceReady\|\|!sharedOnline\|\|centralCount>0\}/);
});
test('offline read uses the authenticated actor snapshot and matching document revision',()=>{
 assert.match(svc,/snapshot:\x27\+actor/);
 assert.match(svc,/cached.updatedAt===summary.updatedAt/);
 assert.match(svc,/accessFailure\(e\)/);
 assert.match(ui,/سجل الفواتير \(\{centralCount\}\)/);
});