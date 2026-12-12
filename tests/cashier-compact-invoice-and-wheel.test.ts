import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import type {InvoiceItem} from '../src/types';
import {invoiceHasImages} from '../src/utils/invoiceImageIndicator';
import {releaseWheelFocusedNumberInput,installGlobalNumberWheelGuard} from '../src/utils/numberWheelGuard';

const read=(path:string)=>readFileSync(new URL('../src/'+path,import.meta.url),'utf8');
const pos=read('components/PosView.tsx');
const daily=read('components/pos/PosDailyInvoicesSidebar.tsx');
const standardInvoiceList=read('components/InvoicesView.tsx');
const makeLine=(extra:Partial<InvoiceItem>={}):InvoiceItem=>({
 itemId:'a',itemName:'Sample',quantity:1,unitPrice:10,discount:0,tax:0,total:10,...extra
});

test('cashier history shows only an inline subtle icon for images, without loading or rendering thumbnails',()=>{
 const begin=daily.indexOf(") : viewMode === 'table' ? (");
 const end=daily.indexOf('/* Cards View fallback */',begin);
 assert.ok(begin>=0&&end>begin);
 const table=daily.slice(begin,end);
 assert.match(table,/h-\[30px\] max-h-\[30px\]/);
 assert.match(table,/className="flex h-6 min-w-0 items-center gap-1\.5"/);
 assert.match(table,/invoiceHasImages\(inv\.items\)/);
 assert.match(table,/<ImageIcon size=\{13\} strokeWidth=\{1\.8\}/);
 assert.match(table,/shrink-0 text-slate-400\/70/);
 assert.doesNotMatch(table,/<img\b|parseThumbnails|صور \(|flex -space-x-1/);
 assert.doesNotMatch(table,/\{\(inv\.notes \|\| inv\.paymentNotes\) && \(/);
 assert.doesNotMatch(table,/\{inv\.time && \(/);
 assert.match(table,/title=\{\[formatInvoiceCustomerDisplay\(inv, parties\), inv\.notes, inv\.paymentNotes\]/);
});

test('cashier daily list removes only payment method column, not accounting method data or global register',()=>{
 const begin=daily.indexOf(") : viewMode === 'table' ? (");
 const end=daily.indexOf('/* Cards View fallback */',begin);
 const table=daily.slice(begin,end);
 assert.doesNotMatch(table,/>الدفع<\/th>|\/\* طريقة الدفع والسيولة \*\/|getInvoiceTreasuryDisplay/);
 for(const name of ['# الفاتورة','العميل / البيان','الإجمالي','المدفوع','الباقي','الحالة','إجراءات'])assert.ok(table.includes(name),name);
 assert.match(daily,/computeInvoicePaymentStatus/);
 assert.match(standardInvoiceList,/>طريقة الدفع<\/th>/,'other register is out of scope');
});

test('image icon derives only from picture metadata, not unrelated files',()=>{
 assert.equal(invoiceHasImages(null),false);
 assert.equal(invoiceHasImages([]),false);
 assert.equal(invoiceHasImages([makeLine()]),false);
 assert.equal(invoiceHasImages([makeLine({attachments:[{id:'pdf',name:'print.pdf',type:'application/pdf'}]})]),false);
 assert.equal(invoiceHasImages([makeLine({imageThumbnail:'data:image/jpeg;base64,x'})]),true);
 assert.equal(invoiceHasImages([makeLine({attachments:[{id:'png',name:'design.PNG'}]})]),true);
 assert.equal(invoiceHasImages([makeLine({attachments:[{id:'webp',name:'test',type:'image/webp'}]})]),true);
 assert.equal(invoiceHasImages([makeLine({attachments:[{id:'j',name:'test',data:'data:image/jpeg;base64,x'}]})]),true);
});

test('square-meter quantity is locked like total and remains derived from dimensions',()=>{
 const begin=pos.lastIndexOf('{/* 7. الكمية */}');
 const end=pos.indexOf('{/* 8. الوحدة */}',begin);
 assert.ok(begin>=0&&end>begin);
 const quantity=pos.slice(begin,end);
 assert.match(quantity,/isLineSqMeter && line\.hasDimensions \? \(/);
 assert.match(quantity,/data-testid="pos-dimension-quantity-readonly"/);
 assert.match(quantity,/cursor-not-allowed select-none/);
 assert.match(quantity,/Number\(line\.quantity \|\| 0\)\.toLocaleString/);
 assert.ok(!quantity.includes('dim-quantity-input-'),'dimension quantity is never an input');
 assert.ok(quantity.includes('quantity-input-'),'ordinary quantity remains editable');
 assert.match(pos,/if\(field==='quantity'&&isSqCurrently&&line\.hasDimensions\)return line/);
 assert.match(pos,/const target = priceInput;/,'count Enter skips computed quantity and opens unit price');
 assert.match(pos,/const target = countInput \|\| priceInput;/,'width Enter skips computed quantity if count hidden');
});

test('wheel guard blurs focused number before native wheel step and still allows page scrolling',()=>{
 let blurCount=0;
 const number={tagName:'INPUT',type:'number',blur(){blurCount++;}};
 assert.equal(releaseWheelFocusedNumberInput(number),true);
 assert.equal(blurCount,1);
 assert.equal(releaseWheelFocusedNumberInput({tagName:'INPUT',type:'text',blur(){throw Error('text input blurred')}}),false);
 assert.equal(releaseWheelFocusedNumberInput({tagName:'INPUT',type:'number',disabled:true,blur(){throw Error('disabled input blurred')}}),false);
 assert.equal(releaseWheelFocusedNumberInput({tagName:'TEXTAREA',type:'number',blur(){throw Error('textarea blurred')}}),false);
 assert.equal(releaseWheelFocusedNumberInput(null),false);
 let handler:(()=>void)|undefined;
 const mockedDoc={
  activeElement:number,
  addEventListener(event:string,callback:EventListenerOrEventListenerObject,options:AddEventListenerOptions){
   assert.equal(event,'wheel');
   assert.equal(options.capture,true);
   assert.equal(options.passive,true,'allow scrolling without preventDefault');
   handler=()=>{if(typeof callback==='function')callback({} as WheelEvent);};
  }
 };
 installGlobalNumberWheelGuard(mockedDoc as unknown as Document);
 assert.equal(typeof handler,'function');
 handler?.();
 assert.equal(blurCount,2);
 const main=read('main.tsx');
 assert.match(main,/import \{installGlobalNumberWheelGuard\} from '\.\/utils\/numberWheelGuard'/);
 assert.match(main,/installGlobalNumberWheelGuard\(\)/);
});
