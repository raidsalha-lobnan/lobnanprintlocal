import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {taxTwoUpLayout,taxOriginalLayout,taxOriginalPdfPrintCss,taxOriginalLabelMask,taxStampTemplateSize,TAX_STAMP_MM} from '../src/utils/taxInvoiceTwoUpPdf';
test('two tax A5 portrait copies fit a landscape A4, original on right',()=>{
 const {original,copy}=taxTwoUpLayout(2048,2910);
 assert.ok(copy.x>=0&&copy.x+copy.width<=148.5);
 assert.ok(original.x>=148.5&&original.x+original.width<=297);
 assert.ok(original.y>=0&&original.y+original.height<=210);
 assert.equal(original.width,copy.width);assert.equal(original.height,copy.height);
 assert.ok(Math.abs(original.width-148)<0.25);
 assert.ok(Math.abs(original.height-210)<1e-8);
 assert.ok(Math.abs(original.width/original.height-2048/2910)<1e-9);
});
test('mask is confined to printed label and scales with saved image',()=>{
 assert.deepEqual(taxOriginalLabelMask(1024,1455),{x:122,y:272,width:178,height:33});
 assert.deepEqual(taxOriginalLabelMask(2048,2910),{x:244,y:544,width:356,height:66});
 const helper=readFileSync(new URL('../src/utils/taxInvoiceTwoUpPdf.ts',import.meta.url),'utf8');
 assert.match(helper,/ctx\.drawImage\(image,0,0\)/);
 assert.match(helper,/ctx\.fillRect\(mask\.x,mask\.y,mask\.width,mask\.height\)/);
 assert.match(helper,/@page lobnanTaxA4\{size:A4 landscape;margin:0\}/);
 assert.match(helper,/add\(original,originalPosition\)/);
 assert.match(helper,/add\(prepared.copy.toDataURL\('image\/png'\),layout.copy\)/);
 assert.match(helper,/await saveReportPdf\(sheet.root,/);
 assert.doesNotMatch(helper,/new jsPDF/);
});
test('both PDF formats download the centrally confirmed image',()=>{
 const view=readFileSync(new URL('../src/components/TaxInvoicePrintView.tsx',import.meta.url),'utf8');
 assert.match(view,/if\(record\.renderedPng\.size\)return readSavedImage\(record\.renderedPng\)/);
 assert.match(view,/const dataUrl=await taxRecordImage\(record\)/);
 assert.match(view,/renderTaxRecord\(canvas,record\.serial,d,image,stamp,true,family\)/);
 assert.match(view,/await saveTaxInvoiceTwoUpPdf\(dataUrl,filename/);
 assert.match(view,/await downloadTaxPdf\(record,p.action\)/);
 assert.match(view,/await downloadTaxPdf\(r,action\)/);
});

test('official stamp has a physical maximum dimension of 40mm in both A5 copies',()=>{
 const {original,copy}=taxTwoUpLayout(1024,1455);
 for(const slot of [original,copy]){
  assert.ok(Math.abs(taxStampTemplateSize()*slot.width/1024-40)<1e-8);
 }
 assert.equal(TAX_STAMP_MM,40);
 const view=readFileSync(new URL('../src/components/TaxInvoicePrintView.tsx',import.meta.url),'utf8');
 assert.match(view,/const maxSize=taxStampTemplateSize\(\)/);
 assert.match(view,/ctx\.translate\(717,1218\)/);
 assert.match(view,/await prepareTaxInvoiceTwoUpImages\(dataUrl\)/);
 assert.match(view,/@page\{size:A4 landscape/);
});

test('original-only PDF uses a portrait A5 page, same physical stamp, unchanged original, no copy',()=>{
 const two=taxTwoUpLayout(1024,1455).original;
 const one=taxOriginalLayout(1024,1455).original;
 assert.equal(one.width,two.width);assert.equal(one.height,two.height);
 assert.ok(one.x>=0&&one.x+one.width<=148);
 assert.ok(Math.abs(taxStampTemplateSize()*one.width/1024-40)<1e-8);
 assert.match(taxOriginalPdfPrintCss,/@page lobnanTaxA5\{size:A5 portrait;margin:0\}/);
 assert.match(taxOriginalPdfPrintCss,/width:148mm/);
 const helper=readFileSync(new URL('../src/utils/taxInvoiceTwoUpPdf.ts',import.meta.url),'utf8');
 assert.match(helper,/const prepared=twoUp\?await prepareTaxInvoiceTwoUpImages\(original\):null/);
 assert.match(helper,/if\(prepared\)add\(prepared.copy/);
 assert.match(helper,/mountTaxPdfSheet\(original,'original'\)/);
 const view=readFileSync(new URL('../src/components/TaxInvoicePrintView.tsx',import.meta.url),'utf8');
 assert.match(view,/saveTaxInvoiceOriginalPdf\(dataUrl,filename/);
});
