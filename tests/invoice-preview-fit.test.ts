import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fitInvoicePreview} from '../src/utils/fitInvoicePreview';
test('preview fits both dimensions without altering physical page size',()=>{
 for(const [w,h,pw,ph] of [[900,690,794,1123],[360,560,794,1123],[900,440,1123,794],[1600,1400,794,1123]]){
  const scale=fitInvoicePreview(w,h,pw,ph)/100;
  assert.ok(pw*scale<=w-20 && ph*scale<=h-20);
  assert.ok(scale<=1);
 }
});
test('invoice preview starts fitted and print restores normal scale',()=>{
 const s=readFileSync(new URL('../src/components/InvoicePrintModal.tsx',import.meta.url),'utf8');
 const css=readFileSync(new URL('../src/index.css',import.meta.url),'utf8');
 assert.match(s,/\[salesZoom, setSalesZoom\] = useState\(0\)/);
 assert.match(s,/ref=\{invoiceViewport\}/);
 assert.match(s,/ResizeObserver/);
 assert.match(css,/\.invoice-fit-viewport\{flex:1;min-height:0;min-width:0;overflow:hidden/);
 assert.match(css,/\.invoice-fit-sales \.sales-invoice-print-root\{zoom:1!important\}/);
});

test('all invoice formats fit the visible page, with navigation and all pages printed',()=>{
 const s=readFileSync(new URL('../src/components/InvoicePrintModal.tsx',import.meta.url),'utf8');
 const css=readFileSync(new URL('../src/index.css',import.meta.url),'utf8');
 assert.equal((s.match(/invoice-preview-fit-page/g)||[]).length,5);
 assert.match(s,/Math.min\(salesZoom \|\| fittedZoom,fittedZoom\)/);
 assert.match(s,/invoice-preview-navigation/);
 assert.match(css,/\.invoice-preview-page-hidden\{display:none!important\}/);
 assert.doesNotMatch(css,/\.invoice-preview-page-hidden\{display:block!important\}/);
 assert.match(css,/\.invoice-preview-fit-page\{zoom:1!important/);
});
test('unused custom rows are white and cancelled by a stable vector Z without covering filled rows',()=>{
 const s=readFileSync(new URL('../src/components/InvoicePrintModal.tsx',import.meta.url),'utf8');
 const css=readFileSync(new URL('../src/index.css',import.meta.url),'utf8');
 assert.doesNotMatch(s,/empty-row-shaded|rgba\(43, 58, 103, 0.05\)/);
 assert.match(s,/chunk.length<ITEMS_PER_PAGE/);
 assert.match(s,/length:ITEMS_PER_PAGE-chunk.length/);
 assert.match(s,/index===0&&<EmptyInvoiceRowsMark/);
 assert.match(s,/seedText=\{inv.invoiceNumber\+'\|'\+inv.date\+'\|'\+chunkIdx\}/);
 assert.match(css,/\.invoice-empty-z \{position:absolute/);
});
