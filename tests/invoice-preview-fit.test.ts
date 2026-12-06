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

test('design 2 uses one A5 portrait geometry for preview and print/PDF',()=>{
 const s=readFileSync(new URL('../src/components/InvoicePrintModal.tsx',import.meta.url),'utf8');
 const css=readFileSync(new URL('../src/index.css',import.meta.url),'utf8');
 const custom=s.slice(s.indexOf('/* A5 portrait:'),s.indexOf('/* Thermal 80mm Receipt Format */'));
 assert.match(s,/فاتورة A5 \(تصميم 2\)/);
 assert.match(s,/paper=\{printFormat==='a4-custom'\?'a5'/);
 assert.match(custom,/invoice-a5-document/);
 assert.match(custom,/invoice-a5-paper/);
 assert.doesNotMatch(custom,/270mm|275mm|invoice-preview-a4|print:h-/);
 assert.match(css,/@page invoiceCustomA5 \{size:148mm 210mm;margin:0;\}/);
 assert.match(css,/width:148mm;height:210mm;margin:0;padding:0 4mm 8mm/);
 assert.match(css,/\.invoice-a5-paper:not\(:first-child\) \{padding:8mm 4mm 0;\}/);
 assert.match(css,/width:200mm;height:288mm;zoom:\.7/);
 assert.match(css,/\.invoice-a5-paper:not\(:last-child\)\{break-after:page/);
});
