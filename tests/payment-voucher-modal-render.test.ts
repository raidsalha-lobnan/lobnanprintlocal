import test from 'node:test';
import assert from 'node:assert/strict';
import Module from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';

const filename=fileURLToPath(new URL('../src/components/purchases/PaymentVoucherModal.tsx',import.meta.url));
const fixture={
 parties:[
  {id:'pt-cash-supplier',code:'SUPP-0001',name:'مورد نقدي',type:'supplier',balance:0,phone:''},
  {id:'vendor2',code:'SUPP-0002',name:'مورد حقيقي',type:'supplier',balance:-150,phone:''},
  {id:'client2',code:'CUST-0002',name:'عميل مسجل',type:'customer',balance:60,phone:''}
 ],
 purchases:[],employees:[{id:'emp2',code:'EMP-002',name:'موظف نشط',jobTitle:'مشرف',status:'active'}],
 expenses:[],treasuries:[{id:'cash',accountCode:'CASH-1101',type:'cash_box',status:'active',name:'الصندوق الرئيسي',balance:5000}],
 currencies:[{code:'ILS',name:'شيكل',symbol:'₪',rateAgainstBase:1,isBase:true}],
 settings:{baseCurrencyCode:'ILS',currency:'₪'},vouchers:[]
};
const output=await build({
 entryPoints:[filename],bundle:true,write:false,platform:'node',format:'cjs',jsx:'automatic',packages:'external',
 plugins:[{name:'mock-accounting-data',setup(b){
  b.onResolve({filter:/AccountingContext$/},args=>({path:args.path,namespace:'accounting-fixture'}));
  b.onLoad({filter:/.*/,namespace:'accounting-fixture'},()=>({
    contents:'export const useAccounting=()=>('+JSON.stringify(fixture)+');',loader:'js'
  }));
 }}]
});
const compiled=new Module(filename);
compiled.filename=filename;
compiled.paths=Module._nodeModulePaths(path.dirname(filename));
compiled._compile(output.outputFiles[0].text,filename);
const Modal=compiled.exports.PaymentVoucherModal as React.FC<{isOpen:boolean;onClose:()=>void;quickTelegram?:boolean}>;

test('closed voucher renders no overlay in regular and Telegram modes',()=>{
 for(const quickTelegram of [false,true]){
  assert.equal(renderToStaticMarkup(React.createElement(Modal,{isOpen:false,onClose:()=>{},quickTelegram})),'');
 }
});
test('open payment modal renders the requested matching receipt layout with selectable supplier',()=>{
 const html=renderToStaticMarkup(React.createElement(Modal,{isOpen:true,onClose:()=>{}}));
 assert.match(html,/إضافة سند صرف جديد/);
 assert.match(html,/ترقيم السند/);
 assert.match(html,/البحث والمطابقة للاسم/);
 assert.match(html,/ابحث عن المورد المستلم/);
 assert.match(html,/title="عرض قائمة الموردين"/);
 assert.match(html,/الاسم الفرعي إن وجد/);
 assert.match(html,/ملاحظة سند الصرف/);
 assert.match(html,/سعر الصرف/);
 assert.match(html,/مبلغ الصرف/);
 assert.match(html,/باقي الرصيد المتوقع/);
 assert.match(html,/نقدًا/);
 assert.match(html,/بنكي/);
 assert.match(html,/شيك/);
 assert.match(html,/رقم الإيصال/);
 assert.match(html,/إلغاء/);
 assert.match(html,/حفظ وطباعة/);
 assert.match(html,/حفظ PDF/);
 assert.match(html,/aria-label="إغلاق"/);
 assert.doesNotMatch(html,/<input[^>]*disabled=""[^>]*placeholder="ابحث عن المورد المستلم/);
});
