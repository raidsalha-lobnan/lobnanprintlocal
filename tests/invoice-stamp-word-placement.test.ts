import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const src=(path:string)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const css=src('src/index.css');
const shared=src('src/components/common/ReportSignatures.tsx');
const sales=src('src/components/SalesInvoicePrintPage.tsx');
const purchases=src('src/components/PurchasePrintModal.tsx');
const invoice=src('src/components/InvoicePrintModal.tsx');
const smoke=src('scripts/verify-invoice-footer-browser.mjs');

test('stamp image and label share the same horizontal and vertical center',()=>{
  assert.match(shared,/report-stamp-column/);
  assert.match(shared,/report-stamp-label/);
  assert.match(shared,/report-stamp-art/);
  assert.match(css,/\.report-stamp-column \{\s*display: flex;\s*flex-direction: column;\s*align-items: center/);
  assert.match(css,/\.report-stamp-column > \.report-stamp-label \{[\s\S]*?top: 50%;[\s\S]*?transform: translateY\(-50%\)/);
  assert.match(css,/\.report-stamp-column > \.report-stamp-label \{[\s\S]*?z-index: 2/);
  assert.match(css,/\.report-stamp-column > \.report-stamp-art \{[\s\S]*?z-index: 1/);
  assert.match(css,/\.report-stamp-column > \.report-stamp-art \{[\s\S]*?transform: none/);
  assert.match(css,/\.sales-invoice-page \.sales-invoice-stamp > span \{[\s\S]*?top: 50%;[\s\S]*?transform: translateY\(-50%\)/);
  assert.match(css,/\.sales-invoice-page \.sales-invoice-stamp > span \{[\s\S]*?z-index: 2/);
  assert.match(css,/\.sales-invoice-page \.sales-invoice-stamp-image \{[\s\S]*?z-index: 1/);
  assert.match(css,/\.sales-invoice-page \.sales-invoice-stamp-image \{[\s\S]*?position: absolute;[\s\S]*?inset: 0;[\s\S]*?align-items: center;[\s\S]*?justify-content: center/);
  assert.doesNotMatch(css,/\.invoice-a5-template \.report-stamp-column > \.report-stamp-art/);
});

test('invoice QR, customer signature, existing captions and the uploaded seal stay intact',()=>{
  assert.match(sales,/sales-invoice-signature-receiver">توقيع وختم المستلم/);
  assert.match(sales,/sales-signature-center"><InvoiceQrPaperCenter parts=\{qrParts\}/);
  assert.match(sales,/sales-invoice-stamp">[\s\S]*?<span>الختم والتوقيع<\/span>/);
  assert.match(sales,/OfficialStamp size="3\.5cm"/);
  assert.match(invoice,/ReportSignatures centerContent=\{<InvoiceQrPaperCenter parts=\{qrParts\}\/>\} columns=\{2\}/);
  assert.match(purchases,/report-stamp-column/);
  assert.match(shared,/OfficialStamp size="3\.2cm"/);
  assert.match(shared,/settings\.signatureUrl/);
});

test('Chrome checks seal circle centered on the printed word in both axes',()=>{
  assert.match(smoke,/get\("#stamp \.official-stamp"\)/);
  assert.match(smoke,/centerErrorX/);
  assert.match(smoke,/centerErrorY/);
  assert.match(smoke,/measurements\.labelZ>measurements\.imageZ/);
  assert.match(smoke,/measurements\.stampOverlap>=measurements\.labelHeight\*\.90/);
  assert.match(smoke,/measurements\.centerErrorX<1 && measurements\.centerErrorY<1/);
  for(const form of ['sales-A4','invoice-A4','purchase-A4','invoice-A5']){
    assert.ok(smoke.includes("name:'"+form+"'"),'Chrome must render '+form);
  }
});
