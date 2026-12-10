import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const page=readFileSync(new URL('../src/components/SalesInvoicePrintPage.tsx',import.meta.url),'utf8');
const css=readFileSync(new URL('../src/index.css',import.meta.url),'utf8');
const modal=readFileSync(new URL('../src/components/InvoicePrintModal.tsx',import.meta.url),'utf8');

test('sales invoice print template uses the exact agreed column percentages (100%)',()=>{
  const match=page.match(/<colgroup>([\s\S]*?)<\/colgroup>/);
  assert.ok(match,'sales invoice must define its own colgroup');
  const widths=[...match[1].matchAll(/width: '(\d+)%'/g)].map(m=>Number(m[1]));
  assert.deepEqual(widths,[4,54,6,6,6,7,7,10]);
  assert.equal(widths.reduce((a,b)=>a+b,0),100);
});

test('only real invoice items render: no invented empty rows',()=>{
  const table=page.match(/<table className="sales-invoice-items">([\s\S]*?)<\/table>/);
  assert.ok(table);
  const tbody=table[1].match(/<tbody>([\s\S]*?)<\/tbody>/);
  assert.ok(tbody);
  assert.match(tbody[1],/items\.map\(/);
  assert.doesNotMatch(tbody[1],/fill\(|Array\.from|empty[-Rr]ow|ITEMS_PER_PAGE/);
});

test('sales item table uses natural row heights and can no longer absorb remaining page height',()=>{
  const match=css.match(/\/\* Sales invoice template only:[\s\S]*?\.sales-invoice-page \.sales-invoice-items\s*\{([^}]+)\}/);
  assert.ok(match);
  assert.match(match[1],/flex:\s*0 0 auto/);
  assert.match(match[1],/height:\s*auto/);
  assert.doesNotMatch(match[1],/flex:\s*1 1 auto/);
  assert.match(css,/\.sales-invoice-page \.sales-invoice-items tbody tr\s*\{\s*height:\s*auto/);
});

test('existing print preview and PDF use the same sales invoice component',()=>{
  assert.match(modal,/<SalesInvoicePrintPage/);
  assert.match(modal,/data-invoice-pdf/);
  assert.match(modal,/renderReportSurfacePdf/);
  // This visual change is isolated to the sales type; alternate 3 formats
  // retain their own independent markup.
  assert.match(modal,/printFormat === 'a4'/);
  assert.match(modal,/printFormat === 'a4-custom'/);
  assert.match(modal,/printFormat === 'thermal'/);
});
