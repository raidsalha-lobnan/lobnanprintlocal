import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../src/components/TaxInvoicePrintView.tsx',import.meta.url),'utf8');
const css=readFileSync(new URL('../src/components/TaxInvoicePrintView.css',import.meta.url),'utf8');
test('new tax entry removes notes input without deleting archived note data',()=>{
 assert.doesNotMatch(s,/الملاحظات<input/);
 assert.match(s,/setNote\(d.note\)/);
 assert.match(s,/if \(note.trim\(\) && active.length < MAX\)/);
 assert.match(s,/setNote\(''\)/);
});
test('advanced font controls share one compact row and retain adjustable field sizes',()=>{
 assert.match(s,/className="tax-compact-font-settings"/);
 assert.doesNotMatch(s,/<details className="tax-advanced-style"/);
 for(const name of ['setPlaypenWeight','setContextual','setAlternate','setFontSizeTarget','setHeaderSizes'])assert.ok(s.slice(s.indexOf('<div className="tax-compact-font-settings"')).includes(name));
 assert.match(css,/\.tax-compact-font-settings\{display:flex;align-items:center/);
});
