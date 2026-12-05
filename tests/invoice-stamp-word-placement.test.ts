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

test('stamp label stays centered below the ink while the bottom rim overlaps its upper edge',()=>{
  assert.match(shared,/report-stamp-column/);
  assert.match(shared,/report-stamp-label/);
  assert.match(shared,/report-stamp-art/);
  assert.match(css,/\.report-stamp-column > \.report-stamp-label \{[\s\S]*?position: absolute;[\s\S]*?bottom: \.22cm;[\s\S]*?z-index: 0/);
  assert.match(css,/\.report-stamp-column > \.report-stamp-art \{[\s\S]*?z-index: 1;[\s\S]*?transform: translateY\(-\.02cm\)/);
  assert.match(css,/\.invoice-a5-template \.report-stamp-column > \.report-stamp-art \{[\s\S]*?transform: translateY\(-\.12cm\)/);
  assert.match(css,/\.sales-invoice-page \.sales-invoice-stamp > span \{[\s\S]*?bottom: \.12cm;[\s\S]*?font-size: 14px;[\s\S]*?line-height: 1\.1;[\s\S]*?z-index: 0;[\s\S]*?text-align: center/);
  assert.match(css,/\.sales-invoice-page \.sales-invoice-stamp \{ justify-content: flex-start; \}/);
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

test('real Chromium invoice geometry enforces readable, centered seal word instead of 1px peeking',()=>{
  assert.match(smoke,/const salesStamp=stamp\.replaceAll\('3\.2cm','3\.5cm'\)/);
  assert.match(smoke,/labelVisibleUnderStamp/);
  assert.match(smoke,/centerError/);
  assert.match(smoke,/labelVisibleUnderStamp>=measurements\.labelHeight\*\.50/);
  assert.match(smoke,/measurements\.centerError<6/);
  for(const form of ['sales-A4','invoice-A4','purchase-A4','invoice-A5']){
    assert.ok(smoke.includes("name:'"+form+"'"),'smoke must render '+form);
  }
});
