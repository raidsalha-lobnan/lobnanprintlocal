import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../src/components/TaxInvoicePrintView.tsx',import.meta.url),'utf8');
test('blank VAT is zero, including saved data, totals and printed dash',()=>{
 assert.match(s,/useState\('0'\)/);
 assert.match(s,/const effectiveVat=vat.trim\(\)===''\?'0':vat/);
 assert.match(s,/vat:effectiveVat/);
 assert.match(s,/Number\(effectiveVat\)/);
 assert.doesNotMatch(s,/vat !== ''/);
 assert.match(s,/setVat\('0'\);setNote/);
});
test('stamp toggle is visible for every invoice, defaults to official stamp and is saved per record',()=>{
 assert.match(s,/const applyStamp=stampChoice\?\?!!stampUrl/);
 assert.match(s,/checked=\{applyStamp\} disabled=\{!stampUrl&&!applyStamp\}/);
 assert.match(s,/وضع الختم على الفاتورة/);
 assert.match(s,/if \(applyStamp && stampImage\)/);
 assert.match(s,/if\(applyStamp\)\{/);
 assert.match(s,/setApplyStamp\(null\)/);
});
test('disabled save displays the precise reason while retaining central and validation guards',()=>{
 assert.match(s,/const ready = !saveBlockReason/);
 assert.match(s,/saveBlockReason\|\|/);
 for(const guard of ['pendingReady','pending','sequenceReady','fontReady','active.every(validLine)','Number(effectiveVat)','applyStamp&&!stampImage'])assert.ok(s.slice(s.indexOf('const saveBlockReason'),s.indexOf('const ready')).includes(guard));
});
