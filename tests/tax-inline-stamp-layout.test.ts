import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../src/components/TaxInvoicePrintView.tsx',import.meta.url),'utf8');
test('new tax invoice defaults to local calendar date and independent tax-only stamp',()=>{
 assert.match(s,/useState\(todayTaxDate\)/);assert.match(s,/setDate\(today\)/);
 assert.match(s,/const applyStamp=stampChoice\?\?!!stampUrl/);
 assert.match(s,/setWords\(''\);setApplyStamp\(null\)/);
 assert.match(s,/await updateSettings\(\{taxStampUrl:url\}\)/);
 assert.match(s,/const stampUrl = savedStamp \?\? \(settings\.taxStampUrl/);
 assert.doesNotMatch(s,/settings\.stampUrl|updateSettings\(\{stampUrl:/);
 assert.match(s,/await updateSettings\(\{taxStampUrl:savedStamp\}\)/);
 assert.match(s,/setSavedStamp\(d.applyStamp\?r.stampData:null\)/);
});
test('tax invoice inline controls and independent contact placement',()=>{
 assert.match(s,/className="tax-top-fields"/);assert.match(s,/className="tax-contact-fields"/);
 assert.match(s,/className="tax-inline-style"/);assert.doesNotMatch(s,/setTab\('style'\)/);
 assert.ok(s.includes("headerControl('اسم العميل','customer',customerWanted)"));assert.ok(s.includes("headerControl('العنوان','address',addressWanted)"));
 assert.ok(s.includes("hand(address,855,361,649,true,addressWanted,34,positionOf(positions,'address'))"));
});