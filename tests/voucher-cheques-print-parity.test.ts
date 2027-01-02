import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import Module from 'node:module';
import path from 'node:path';
import {build} from 'esbuild';
import React from 'react';
import {saveReportPdf} from '../src/utils/reportPdfEngine';
import {renderToStaticMarkup} from 'react-dom/server';
import {
 queuePostedVoucherOutput,consumePostedVoucherOutput,clearPostedVoucherOutput
} from '../src/utils/voucherOutputAfterSave';

const fixture={
 parties:[{id:'customer',code:'CUST-0002',name:'عميل',type:'customer',balance:500,phone:''}],
 employees:[],treasuries:[{id:'bank',accountCode:'CASH-1102',name:'البنك',type:'bank_account',status:'active',balance:1000}],
 currencies:[{code:'ILS',symbol:'₪',name:'شيكل',rateAgainstBase:1,isBase:true}],
 settings:{baseCurrencyCode:'ILS',currency:'₪',businessName:'مطبعة لبنان'},
 vouchers:[],invoices:[],journalEntries:[],purchases:[],purchaseReturns:[],salesReturns:[],printOrders:[],debtClearings:[]
};
async function compileComponent(source:string,exportName:string,data:object){
 const filename=fileURLToPath(new URL('../src/components/'+source,import.meta.url));
 const output=await build({entryPoints:[filename],bundle:true,write:false,
  platform:'node',format:'cjs',jsx:'automatic',packages:'external',
  plugins:[{name:'accounting-fixture',setup(b){
   b.onResolve({filter:/AccountingContext$/},args=>({path:args.path,namespace:'accounting-fixture'}));
   b.onLoad({filter:/.*/,namespace:'accounting-fixture'},()=>({
    contents:'export const useAccounting=()=>('+JSON.stringify(data)+');',loader:'js'
   }));
  }}]});
 const mod=new Module(filename);
 mod.filename=filename;
 mod.paths=Module._nodeModulePaths(path.dirname(filename));
 mod._compile(output.outputFiles[0].text,filename);
 return mod.exports[exportName] as React.FC<any>;
}

test('receipt screen has close/cancel, cheque with bank clearance, save, print and PDF',async()=>{
 const Modal=await compileComponent('pos/ReceiptVoucherModal.tsx','ReceiptVoucherModal',fixture);
 assert.equal(renderToStaticMarkup(React.createElement(Modal,{isOpen:false,onClose:()=>{}})),'');
 const html=renderToStaticMarkup(React.createElement(Modal,{isOpen:true,onClose:()=>{}}));
 for(const word of ['إضافة سند قبض جديد','طريقة القبض','شيك محصّل','إلغاء','حفظ وطباعة','حفظ PDF نسخة واحدة','حفظ PDF نسختين','اسم العميل'])assert.ok(html.includes(word),word);
 assert.match(html,/aria-label="إغلاق"/);
 assert.match(html,/الاسم الفرعي/);
});
test('receipt and payment print the SAME pair of A5 vouchers on one A4 sheet',async()=>{
 const voucher={
   id:'vch-20',voucherNumber:'PAY-2026-0001',date:'2026-12-05',
   type:'payment',partyId:'customer',partyName:'عميل',partyType:'customer',amount:50,
   paymentMethod:'cheque',chequeNumber:'CH-77',chequeBank:'اختبار',chequeDueDate:'2026-12-05',
   receiptNumber:'EXT-11',description:'تسوية',currency:'ILS',currencySymbol:'₪',
   accountCode:'1201',treasuryAccountCode:'CASH-1102'
 };
 const Component=await compileComponent('VoucherPrintModal.tsx','VoucherPrintModal',{
   ...fixture,selectedVoucherForPrint:voucher,setSelectedVoucherForPrint:()=>{}
 });
 const html=renderToStaticMarkup(React.createElement(Component));
 assert.match(html,/voucher-print-sheets receipt-a5-sheet/);
 assert.match(html,/data-receipt-print-copy="0"/);
 assert.match(html,/data-receipt-print-copy="1"/);
 assert.match(html,/سند صرف/);
 assert.match(html,/رقم الإيصال/);
 assert.match(html,/CH-77/);
 assert.match(html,/حفظ PDF نسخة واحدة/);
 assert.match(html,/حفظ PDF نسختين/);
 assert.equal((html.match(/data-receipt-print-copy=/g)||[]).length,2);
 const receipt=await compileComponent('VoucherPrintModal.tsx','VoucherPrintModal',{
   ...fixture,selectedVoucherForPrint:{...voucher,type:'receipt',voucherNumber:'RCT-2026-0001'},setSelectedVoucherForPrint:()=>{}
 });
 const receiptHtml=renderToStaticMarkup(React.createElement(receipt));
 assert.match(receiptHtml,/سند قبض/);
 assert.match(receiptHtml,/حفظ PDF نسخة واحدة/);
 assert.match(receiptHtml,/حفظ PDF نسختين/);
 assert.equal((receiptHtml.match(/data-receipt-print-copy=/g)||[]).length,2);
});
test('formal voucher print preserves all data and aligns real ink over the stamp word',async()=>{
 const settings={...fixture.settings,stampUrl:'https://example.invalid/stamp.png',
  signatureUrl:'https://example.invalid/signature.png',headerImageUrl:'https://example.invalid/header.png'};
 const voucher={
  id:'vch-formal',voucherNumber:'RCT-2026-0099',date:'2026-12-05',type:'receipt',
  partyId:'customer',partyName:'عميل',partyType:'customer',amount:2600,discountAmount:25,
  paymentMethod:'cheque',chequeNumber:'CH-99',chequeBank:'اختبار',chequeDueDate:'2026-12-12',
  receiptNumber:'EXT-99',description:'تسديد كامل الحساب',currency:'ILS',currencySymbol:'₪',
  accountCode:'1201',treasuryAccountCode:'CASH-1102'
 };
 for(const type of ['receipt','payment']){
  const Component=await compileComponent('VoucherPrintModal.tsx','VoucherPrintModal',{
   ...fixture,settings,selectedVoucherForPrint:{...voucher,type},setSelectedVoucherForPrint:()=>{}
  });
  const html=renderToStaticMarkup(React.createElement(Component));
  for(const cls of ['receipt-a5-title-badge','receipt-a5-amount-table','receipt-a5-signature-grid','receipt-a5-signature-label','receipt-a5-hand-stamp-label','receipt-a5-stamp-ink']){
   assert.equal((html.match(new RegExp('class="[^"]*'+cls,'g'))||[]).length,2,cls);
  }
  assert.match(html,/receipt-a5-hand-stamp-label">الختم<[^>]+><div class="receipt-a5-stamp-ink"/);
  for(const value of ['2,600.00','25.00','2625.00','CH-99','تسديد كامل الحساب','stamp.png','signature.png','header.png'])assert.ok(html.includes(value),value);
  assert.equal((html.match(/data-stamp-physical-size="4cm"/g)||[]).length,2);
  assert.ok(html.includes(type==='receipt'?'توقيع المحاسب / المستلم':'توقيع مستلم المبلغ'));
 }
 const css=readFileSync(new URL('../src/index.css',import.meta.url),'utf8');
 assert.match(css,/\.receipt-a5-signature-label,\s*\.receipt-a5-copy \.receipt-a5-hand-stamp-label\s*\{[^}]*top: 50%;[^}]*left: 50%/);
 assert.match(css,/\.receipt-a5-stamp-ink\s*\{[^}]*z-index: 2;[^}]*mix-blend-mode: multiply/);
});
test('after-save print/pdf requests are one-shot and cannot accidentally repost',()=>{
 clearPostedVoucherOutput();
 queuePostedVoucherOutput('vch-verified-123','pdf');
 assert.equal(consumePostedVoucherOutput('wrong-id'),null);
 assert.equal(consumePostedVoucherOutput('vch-verified-123'),'pdf');
 assert.equal(consumePostedVoucherOutput('vch-verified-123'),null);
 queuePostedVoucherOutput('vch-single-1','pdf-single');
 assert.equal(consumePostedVoucherOutput('wrong-id'),null);
 assert.equal(consumePostedVoucherOutput('vch-single-1'),'pdf-single');
 assert.equal(consumePostedVoucherOutput('vch-single-1'),null);
 queuePostedVoucherOutput('payment-legacy-1','print');
 assert.equal(consumePostedVoucherOutput('payment-legacy-1'),'print');
 assert.throws(()=>queuePostedVoucherOutput('unsafe id/file','pdf'),/VOUCHER_OUTPUT_ID_INVALID/);
 const payment=readFileSync(new URL('../src/components/purchases/PaymentVoucherModal.tsx',import.meta.url),'utf8');
 assert.match(payment,/postedVoucher=await createSupplierPaymentAtomic\(/);
 assert.match(payment,/if\(postedVoucher&&action!=='save'\)/);
 assert.match(payment,/queuePostedVoucherOutput\(postedVoucher.id/);
 assert.match(payment,/chequeDueDate>voucherDate\|\|!chequeClearedConfirmed/);
 assert.match(payment,/extraNote\|\|'سلفة موظف'/);
 assert.match(payment,/actualRate:exchangeRate,notes:extraNote/);
 const receipt=readFileSync(new URL('../src/components/pos/ReceiptVoucherModal.tsx',import.meta.url),'utf8');
 assert.match(receipt,/if\(confirmed\)/);
 assert.match(receipt,/queuePostedVoucherOutput\(confirmed.id/);
 assert.match(receipt,/chequeDueDate>date\|\|!chequeClearedConfirmed/);
});


test('single-copy PDF keeps the original half-A4 page and suppresses only copy 2',()=>{
 const css=readFileSync(new URL('../src/index.css',import.meta.url),'utf8');
 assert.match(css,/@page receiptVoucherTwoUp\s*\{[^}]*size:\s*210mm 297mm/);
 assert.match(css,/@page receiptVoucherSingle\s*\{[^}]*size:\s*210mm 148\.5mm/);
 assert.match(css,/\.receipt-a5-sheet\[data-voucher-pdf-copies="1"\] > \.receipt-a5-copy\[data-receipt-print-copy="1"\]\s*\{\s*display: none !important;/);
 for(const [file,fn] of [['pos/ReceiptVoucherModal.tsx','submit'],['purchases/PaymentVoucherModal.tsx','quickSubmit']]){
  const source=readFileSync(new URL('../src/components/'+file,import.meta.url),'utf8');
  for(const action of ['pdf','pdf-single']){
   assert.equal(source.split(fn+"('"+action+"')").length-1,2,'desktop and quick form '+file+' '+action);
  }
 }
});
test('copy selection is scoped inside exclusive PDF rendering, restored on success and failure',async()=>{
 const attributes=()=>{const attrs=new Map<string,string>();return {
  getAttribute:(k:string)=>attrs.get(k)??null,
  setAttribute:(k:string,v:string)=>attrs.set(k,v),
  removeAttribute:(k:string)=>attrs.delete(k)
 };};
 const body={...attributes(),children:[] as any[]};
 const doc={title:'original title',body,fonts:{ready:Promise.resolve()},
  head:{appendChild:()=>{}},createElement:()=>({textContent:'',remove:()=>{}})};
 const root={...attributes(),ownerDocument:doc,parentElement:body,isConnected:true,dataset:{},
  closest:()=>null,matches:(selector:string)=>selector==='.voucher-print-sheets.receipt-a5-sheet',
  querySelector:()=>null,querySelectorAll:()=>[]};
 body.children=[root];
 const oldDoc=Object.getOwnPropertyDescriptor(globalThis,'document');
 const oldApi=Object.getOwnPropertyDescriptor(globalThis,'electronAPI');
 const pdf=new TextEncoder().encode('%PDF-'+ '0'.repeat(100));
 const seen:string[]=[];
 try{
  Object.defineProperty(globalThis,'document',{value:doc,configurable:true});
  Object.defineProperty(globalThis,'electronAPI',{value:{
   renderPrintPdf:async()=>{seen.push(root.getAttribute('data-voucher-pdf-copies')!);return pdf;},
   savePdfDownload:async()=>'/saved.pdf'
  },configurable:true});
  await saveReportPdf(root as any,{filename:'single.pdf',voucherCopies:1});
  assert.equal(root.getAttribute('data-voucher-pdf-copies'),null);
  await saveReportPdf(root as any,{filename:'double.pdf',voucherCopies:2});
  assert.deepEqual(seen,['1','2']);
  assert.equal(root.getAttribute('data-voucher-pdf-copies'),null);
  const failing=async()=>{assert.equal(root.getAttribute('data-voucher-pdf-copies'),'1');throw Error('render failed');};
  Object.defineProperty(globalThis,'electronAPI',{value:{renderPrintPdf:failing},configurable:true});
  await assert.rejects(saveReportPdf(root as any,{filename:'fail.pdf',voucherCopies:1}),/render failed/);
  assert.equal(root.getAttribute('data-voucher-pdf-copies'),null);
  assert.equal(doc.title,'original title');
  assert.equal(body.getAttribute('data-lobnan-pdf-active'),null);
 }finally{
  if(oldDoc)Object.defineProperty(globalThis,'document',oldDoc);else Reflect.deleteProperty(globalThis,'document');
  if(oldApi)Object.defineProperty(globalThis,'electronAPI',oldApi);else Reflect.deleteProperty(globalThis,'electronAPI');
 }
});

test('payment form renders two PDF choices on desktop and compact Telegram entry',async()=>{
 const Component=await compileComponent('purchases/PaymentVoucherModal.tsx','PaymentVoucherModal',{
  ...fixture,expenses:[],parties:[...fixture.parties,{id:'vendor',name:'Vendor',code:'SUPP-0020',type:'supplier',balance:-10}]
 });
 for(const quickTelegram of [false,true]){
  const html=renderToStaticMarkup(React.createElement(Component,{isOpen:true,onClose:()=>{},quickTelegram}));
  assert.match(html,/حفظ PDF نسخة واحدة/);
  assert.match(html,/حفظ PDF نسختين/);
 }
});
