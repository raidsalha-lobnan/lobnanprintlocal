import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../src/components/TaxInvoicePrintView.tsx',import.meta.url),'utf8');
const css=readFileSync(new URL('../src/components/TaxInvoicePrintView.css',import.meta.url),'utf8');
test('notes keep their own adjacent control and archived note data',()=>{
 assert.ok(s.includes("headerControl('الملاحظات','note'"));
 assert.match(s,/setNote\(d.note\)/);
 assert.match(s,/if \(note.trim\(\) && active.length < MAX\)/);
 assert.match(s,/setNote\(''\)/);
});
test('advanced font controls share one compact row and retain adjustable field sizes',()=>{
 assert.match(s,/className="tax-compact-font-settings"/);
 assert.doesNotMatch(s,/<details className="tax-advanced-style"/);
 for(const name of ['setPlaypenWeight','setContextual','setAlternate','setHeaderSizes'])assert.ok(s.slice(s.indexOf('<div className="tax-compact-font-settings"')).includes(name));
 assert.match(css,/\.tax-compact-font-settings\{display:flex;align-items:center/);
});

test('independent placement controls replace the dropdown and persist in preview and archive',()=>{
 assert.doesNotMatch(s,/fontSizeTarget/);
 for(const key of ['serial','customer','address','note','words','vatRate'])assert.ok(s.includes("headerControl('" )&&s.includes("'"+key+"'"));
 for(const key of ['item','qty','price','amount'])assert.ok(s.includes("rowControl(i,")&&s.includes("'"+key+"'"));
 assert.ok(s.includes('setPositions(d.positions??{})'));assert.ok(s.includes('positions:Object.keys(positions).length?positions:undefined'));
 assert.ok(s.includes('ctx.rotate(bounded(p.angle,15)*Math.PI/180)'));assert.ok(s.includes('positionOf(l.positions'));
});
