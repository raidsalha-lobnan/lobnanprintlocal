import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {Invoice,BusinessSettings} from '../src/types';
import {buildInvoiceQrParts,buildInvoiceQrDownloadParts,invoiceQrText,INVOICE_QR_MAX_VERSION,INVOICE_QR_QUIET_ZONE,type InvoiceQrPart} from '../src/utils/invoiceQr';
import {InvoiceQrCode,InvoiceQrAppendix,InvoiceQrPaperCenter} from '../src/components/common/InvoiceQrCode';
const require=createRequire(import.meta.url);
const Z=require('html5-qrcode/third_party/zxing-js.umd');
const settings:Partial<BusinessSettings>={businessName:'مطبعة اختبار',businessNameEn:'Test Press',address:'فلسطين - غزة',phone:'0000000000',currency:'₪'};
const fixture:Invoice={
 id:'test',invoiceNumber:'INV-936',date:'2026-12-02',customerName:'عميل اختبار',type:'standard',
 items:[{itemId:'i',itemName:'رصيد وطنية',quantity:1,unitPrice:10,discount:0,tax:0,total:10,hasDimensions:false,length:1,width:1,count:1,unit:'قطعة'}],
 subtotal:10,discountTotal:0,taxRate:0,taxAmount:0,totalAmount:10,paidAmount:0,remainingAmount:10,paymentMethod:'credit',status:'unpaid',currency:'ILS',currencySymbol:'₪'
};
const plain=(s:string)=>s.replace(/[\u2066-\u2069]/g,'');
/** Independently decode the actual vector path, not a second QR generation. */
function decode(part:InvoiceQrPart){
 const scale=6,dim=(part.modules+8)*scale,lum=new Uint8ClampedArray(dim*dim).fill(255);
 for(const m of part.path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)){
  const [x,y,w]=m.slice(1).map(Number);
  assert.ok(x>=4&&y>=4&&x+w<=part.modules+4&&y<part.modules+4);
  for(let dy=0;dy<scale;dy++)lum.fill(0,(y*scale+dy)*dim+x*scale,(y*scale+dy)*dim+(x+w)*scale);
 }
 const hints=new Map([[Z.DecodeHintType.CHARACTER_SET,'UTF-8'],[Z.DecodeHintType.PURE_BARCODE,true]]);
 return new Z.QRCodeReader().decode(new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.RGBLuminanceSource(lum,dim,dim))),hints).getText();
}
test('actual single invoice QR decodes as approved text with exact amounts and stable column order',()=>{
 const before=JSON.stringify(fixture);
 const parts=buildInvoiceQrParts(fixture,settings,fixture.customerName);
 assert.equal(parts.length,1);
 const decoded=decode(parts[0]);
 assert.equal(decoded,parts[0].text);
 assert.equal(JSON.stringify(fixture),before);
 assert.match(plain(decoded),/فاتورة INV-00000936\nالاسم \/ عميل اختبار    التاريخ: 02-12-2026/);
 assert.match(plain(decoded),/1- رصيد وطنية \/ -\n- \| - \| - \| 1 \| 10\.00 \| 10\.00/);
 assert.match(plain(decoded),/عدد البنود: 1\nالإجمالي: 10\.00 ₪ \| الخصم: 0\.00\nالمدفوع: 0\.00 \| الباقي: 10\.00/);
 assert.ok(parts[0].modules<=4*INVOICE_QR_MAX_VERSION+17);
 console.log('INVOICE_QR_SINGLE '+JSON.stringify({parts:parts.length,modules:parts[0].modules,utf8Bytes:Buffer.byteLength(decoded)}));
 const html=renderToStaticMarkup(React.createElement(InvoiceQrCode,{part:parts[0]}));
 assert.match(html,/data-invoice-qr-part="1"/);
 assert.match(html,/viewBox="0 0 \d+ \d+"/);
 assert.match(html,/fill="#000000"/);
 assert.doesNotMatch(html,/data:image|https?:\/\/[^" ]+\.(?:png|jpg)/);
});
test('full detail preserves dimensions, notes, actual tax, partial payment and non-ILS totals',()=>{
 const inv={...fixture,items:[{...fixture.items[0],itemName:'مطبوعات جلدية',notes:'100*200 - ABC',hasDimensions:true,length:100,width:200,count:2,quantity:4,unitPrice:120,total:480}],subtotal:480,discountTotal:20,taxRate:15,taxAmount:69,totalAmount:529,paidAmount:300,remainingAmount:229,currency:'USD',currencySymbol:'$',baseTotalAmount:1957.3,notes:'ملاحظات الفاتورة',paymentMethod:'bank_transfer' as const,paymentNotes:'حوالة 123'};
 const text=plain(invoiceQrText(inv,settings,'رئيسي / فرعي'));
 assert.match(text,/1- مطبوعات جلدية \/ 100\*200 - ABC\n100 \| 200 \| 2 \| 4 \| 120\.00 \| 480\.00/);
 assert.match(text,/الإجمالي: 480\.00 \$ \| الخصم: 20\.00/);
 assert.match(text,/المدفوع: 300\.00 \| الباقي: 229\.00/);
 assert.match(text,/الضريبة: 69\.00 \| الصافي: 529\.00 \$/);
 assert.match(text,/المقابل بالشيكل: 1957\.30/);
 assert.match(text,/ملاحظات الفاتورة/);assert.match(text,/حوالة 123/);
});
test('oversized invoices split into fully reconstructable readable symbols, without deleting a line',()=>{
 const inv={...fixture,notes:'ملاحظة طويلة '.repeat(85),items:Array.from({length:45},(_,i)=>({...fixture.items[0],itemName:'صنف '+(i+1),notes:'تفاصيل ومقاسات '+(i+1)+' ABC'}))};
 const parts=buildInvoiceQrParts(inv,settings,inv.customerName);
 assert.ok(parts.length>1);
 const prefix=(i:number)=>'فاتورة INV-00000936 | '+(i+1)+'/'+parts.length+'\n';
 assert.equal(parts.map((p,i)=>{
  assert.equal(p.index,i+1);assert.equal(p.count,parts.length);
  assert.ok(p.modules<=4*INVOICE_QR_MAX_VERSION+17);
  const text=decode(p);
  assert.equal(text,p.text);assert.ok(text.startsWith(prefix(i)));
  return text.slice(prefix(i).length);
 }).join(''),invoiceQrText(inv,settings,inv.customerName));
 const html=renderToStaticMarkup(React.createElement(InvoiceQrAppendix,{parts,number:inv.invoiceNumber,paper:'a5'}));
 assert.equal((html.match(/data-invoice-qr-part=/g)||[]).length,parts.length);
 console.log('INVOICE_QR_LONG '+JSON.stringify({parts:parts.length,maxModules:Math.max(...parts.map(p=>p.modules))}));
});
test('print preview uses direct Drive PDF QR while Telegram retains the legacy invoice-text builder',()=>{
 const modal=readFileSync(new URL('../src/components/InvoicePrintModal.tsx',import.meta.url),'utf8');
 const ssr=readFileSync(new URL('../local-server/report-ssr-entry.tsx',import.meta.url),'utf8');
 assert.doesNotMatch(modal,/<QrCode|ZATCA QR|Official Tax Compliant/);
 assert.match(modal,/buildInvoiceQrDownloadParts\(qrPublication.url\)/);
 assert.match(modal,/enqueueInvoiceQrPdf\(publicationId,pdf\)/);
 assert.match(modal,/\['publishing','queued','ready'\]\.includes\(qrPublication.status\)/);
 assert.match(ssr,/buildInvoiceQrParts\(record,snapshot.settings/);
 assert.match(ssr,/qrParts=\{qrParts\}/);
 assert.match(plain(invoiceQrText({...fixture,workflowStatus:'quotation'},settings,'عميل')),/^عرض سعر /m);
 assert.match(plain(invoiceQrText(fixture,settings,'عميل',true)),/مسودة/);
});

import {receiptCalculation,receiptPayment} from '../src/utils/thermalReceipt';
test('thermal calculations retain stored values, including unequal dimensions, and omit fake dimensions',()=>{
 const item={...fixture.items[0],hasDimensions:true,length:1.5,width:1,count:2,quantity:3,unitPrice:50,total:150};
 assert.deepEqual(receiptCalculation(item),['1.5','\u00d7','1','\u00d7','2','=','3','\u00d7','50.00']);
 assert.deepEqual(receiptCalculation({...item,hasDimensions:false}),['3','\u00d7','50.00']);
});
test('only positive bank-only receipts show the bank treasury and receipt note',()=>{
 const treasuries=[{accountCode:'BANK-1',name:'Bank 1'}];
 const inv={...fixture,bankTreasuryCode:'BANK-1',paymentNotes:'ref 123'};
 assert.equal(receiptPayment({...inv,paymentMethod:'bank_transfer'},treasuries),null);
 const paid={...inv,paidAmount:10,remainingAmount:0};
 assert.deepEqual(receiptPayment({...paid,paymentMethod:'bank_transfer',bankPaidAmount:10},treasuries),{bankOnly:true,method:'\u0628\u0646\u0643\u064a',treasury:'Bank 1',note:'ref 123'});
 for(const x of [{...paid,paymentMethod:'cash' as const,cashPaidAmount:10},{...paid,paymentMethod:'bank_transfer' as const,cashPaidAmount:5,bankPaidAmount:5}]){
  const result=receiptPayment(x,treasuries);
  assert.equal(result?.bankOnly,false);assert.equal(result?.note,'');assert.equal(result?.treasury,'');
 }
});
test('ordinary three-line mixed-language invoice uses one readable code, RTL field isolates',()=>{
 const inv={...fixture,items:[{...fixture.items[0],itemName:'\u062c\u0627\u0644\u064a\u0647 \u0633\u064a\u0644\u064a\u0643\u0648\u0646',notes:'Blue DTF',quantity:2,unitPrice:180,total:360},{...fixture.items[0],itemName:'\u0631\u0648\u0644 \u0648\u0631\u0642',hasDimensions:true,length:1.5,width:1,count:1,quantity:1.5,unitPrice:50,total:75},{...fixture.items[0],itemName:'A4 \u0645\u0644\u0635\u0642',quantity:15,unitPrice:3,total:45}],subtotal:480,totalAmount:480,remainingAmount:480,taxRate:15};
 const parts=buildInvoiceQrParts(inv,settings,inv.customerName);
 assert.equal(parts.length,1);
 const text=decode(parts[0]);assert.equal(text,parts[0].text);
 assert.ok(text.includes('\u2067\u20661.5\u2069 | \u20661\u2069 | \u20661\u2069 | \u20661.5\u2069 | \u206650.00\u2069 | \u206675.00\u2069\u2069'));
 assert.ok(plain(text).includes('15 | 3.00 | 45.00'));
 assert.doesNotMatch(text,/15%/);
 console.log('THREE_ITEM_QR',parts[0].modules,Buffer.byteLength(text));
});

test('non-thermal center slot is compact, accounts for A5 scale, and preserves thermal layout',()=>{
 const part=buildInvoiceQrParts(fixture,settings,fixture.customerName)[0];
 const width=(scale:number)=>Number(renderToStaticMarkup(React.createElement(InvoiceQrPaperCenter,{parts:[part],scale})).match(/width:([0-9.]+)mm/)?.[1]);
 assert.ok(width(1)>=24&&width(1)<32);
 assert.ok(Math.abs(width(.7)*.7-width(1))<.02);
 const modal=readFileSync(new URL('../src/components/InvoicePrintModal.tsx',import.meta.url),'utf8');
 const sales=readFileSync(new URL('../src/components/SalesInvoicePrintPage.tsx',import.meta.url),'utf8');
 assert.equal((modal.match(/centerContent=\{<InvoiceQrPaperCenter/g)||[]).length,2);
 assert.match(sales,/sales-signature-center"><InvoiceQrPaperCenter/);
 assert.match(modal,/receipt-qr-list/);
});

test('invoice paper hides QR explanatory captions without changing encoded invoice data',()=>{
 const part=buildInvoiceQrParts(fixture,settings,fixture.customerName)[0];
 const single=renderToStaticMarkup(React.createElement(InvoiceQrPaperCenter,{parts:[part]}));
 assert.match(single,/data-invoice-qr-part="1"/);
 assert.doesNotMatch(single,/بيانات الفاتورة|بيانات QR في الملحق المرفق/);
 const oversized=[{...part,index:1,count:2},{...part,index:2,count:2}];
 const center=renderToStaticMarkup(React.createElement(InvoiceQrPaperCenter,{parts:oversized}));
 assert.equal(center,'');
 assert.doesNotMatch(center,/بيانات QR في الملحق المرفق/);
 const appendix=renderToStaticMarkup(React.createElement(InvoiceQrAppendix,{parts:oversized,number:'INV-936'}));
 assert.match(appendix,/الجزء 1 \/ 2/);
});

test('direct invoice QR decodes to one Google Drive PDF download, never a folder',()=>{
 const url='https://drive.google.com/uc?export=download&id=1kj2wfHyD5-OmcCYG6JiwXQ4-toT-vdJm';
 const parts=buildInvoiceQrDownloadParts(url);
 assert.equal(parts.length,1);
 assert.equal(decode(parts[0]),url);
 assert.throws(()=>buildInvoiceQrDownloadParts('https://drive.google.com/drive/folders/any'));
 assert.throws(()=>buildInvoiceQrDownloadParts('https://google.example/file.pdf'));
});
