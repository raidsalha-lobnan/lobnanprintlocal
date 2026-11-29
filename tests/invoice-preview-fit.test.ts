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
 assert.match(css,/\.invoice-fit-viewport\{flex:1;min-height:0;min-width:0;overflow:auto/);
 assert.match(css,/\.invoice-fit-sales \.sales-invoice-print-root\{zoom:1!important\}/);
});
