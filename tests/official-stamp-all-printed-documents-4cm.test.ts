import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {taxTwoUpLayout,taxStampTemplateSize,TAX_STAMP_MM} from '../src/utils/taxInvoiceTwoUpPdf';
const src=(file:string)=>readFileSync(new URL('../'+file,import.meta.url),'utf8');

test('shared official stamp is 4cm square in preview and all native print styles',()=>{
 const component=src('src/components/common/OfficialStamp.tsx');
 const css=src('src/index.css');
 assert.match(component,/size = '4cm'/);
 assert.match(component,/w-\[4cm\] h-\[4cm\] min-w-\[4cm\] min-h-\[4cm\]/);
 assert.match(component,/data-stamp-cm="true"/);
 assert.match(component,/data-official-stamp-image="true"/);
 const print=css.slice(css.indexOf('/* 6. Official stamp:'),css.indexOf('/* 7. Professional Print Pagination'));
 assert.match(print,/\.official-stamp,[\s\S]*?width: 4cm !important;[\s\S]*?height: 4cm !important;[\s\S]*?min-width: 4cm !important;[\s\S]*?max-width: 4cm !important;/);
 assert.match(print,/\.official-stamp img,[\s\S]*?width: 4cm !important;[\s\S]*?height: 4cm !important;/);
 assert.doesNotMatch(print,/3\.5cm/);
});

test('A5 70-percent zoom is compensated: printed stamp remains 4cm',()=>{
 const css=src('src/index.css');
 assert.match(css,/\.invoice-a5-template\s*\{[\s\S]*?zoom:\.7;/);
 const declaration=css.match(/\.invoice-a5-template \.official-stamp,\s*\.invoice-a5-template \.official-stamp img\s*\{([^}]+)\}/);
 assert.ok(declaration);
 const width=declaration[1].match(/width:\s*([\d.]+)cm!important/)?.[1];
 assert.ok(width);
 assert.ok(Math.abs(Number(width)*0.7-4)<0.00001);
 assert.match(declaration[1],/min-height:\s*5\.7142857cm!important/);
 assert.match(declaration[1],/max-width:\s*5\.7142857cm!important/);
});

test('all mounted invoice, report, voucher, statement and clearance stamps have same dimensions',()=>{
 const files=[
  'src/components/common/ReportSignatures.tsx',
  'src/components/SalesInvoicePrintPage.tsx',
  'src/components/InvoicePrintModal.tsx',
  'src/components/PurchasePrintModal.tsx',
  'src/components/UnifiedPartyStatementDocument.tsx',
  'src/components/UnifiedEmployeeStatementDocument.tsx',
  'src/components/VoucherPrintModal.tsx',
  'src/components/DebtClearingView.tsx',
  'src/components/ManualInvoiceView.tsx',
  'src/components/SpecialInvoiceView.tsx'
 ];
 for(const file of files){
  const text=src(file);
  if(text.includes('<OfficialStamp')){
    assert.doesNotMatch(text,/<OfficialStamp[^>]*size="(?:3\.2cm|3\.5cm)"/,file);
  }else {
    assert.match(text,/<ReportSignatures/,file);
  }
 }
 const clearance=src('src/utils/clearingPrintDocument.ts');
 assert.match(clearance,/\.clr-stamp\{[^}]*width:4cm;height:4cm/);
 assert.match(clearance,/\.clr-sign\{[^}]*min-height:48mm/);
});

test('2-up tax invoice stamp renders as 40mm within physical A5 copies',()=>{
 assert.equal(TAX_STAMP_MM,40);
 const {original,copy}=taxTwoUpLayout(1024,1455);
 for(const sheet of [original,copy]){
  assert.ok(Math.abs(taxStampTemplateSize()*sheet.width/1024-40)<1e-8);
 }
 const view=src('src/components/TaxInvoicePrintView.tsx');
 assert.match(view,/const maxSize=taxStampTemplateSize\(\)/);
 assert.match(view,/ختم الفاتورة الضريبية — 4 سم/);
 assert.match(view,/ctx\.drawImage\(stampImage,-sw\/2,-sh\/2,sw,sh\)/);
});

test('receipt A5, sales and reports reserve sufficient space for 4cm stamp',()=>{
 const css=src('src/index.css');
 assert.match(css,/\.receipt-a5-copy \.receipt-a5-signature-grid\s*\{[^}]*min-height: 42mm !important;[^}]*height: 42mm !important;/);
 assert.match(css,/\.receipt-a5-copy \.receipt-a5-hand-stamp\s*\{[^}]*height: 42mm !important;/);
 assert.match(css,/\.sales-invoice-page \.sales-invoice-stamp\s*\{[^}]*min-height: 4cm;/);
 const report=src('src/components/common/ReportSignatures.tsx');
 assert.match(report,/min-h-\[4cm\]/);
 assert.match(report,/<OfficialStamp size="4cm" \/>/);
});
