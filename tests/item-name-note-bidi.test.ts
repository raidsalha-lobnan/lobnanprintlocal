import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {ItemNameWithNote} from '../src/components/common/ItemNameWithNote';
import {buildInertPrintHtml,renderTrustedPrintHtml} from '../local-server/print-surface-pdf.mjs';
const render=(name:string,notes?:string,description?:string)=>renderToStaticMarkup(React.createElement(ItemNameWithNote,{name,notes,description}));
test('name and note are independently isolated; slash is outside the auto-direction note',()=>{
 const html=render('جلد','100*200');
 assert.match(html,/data-item-name="true">جلد<\/bdi>/);
 assert.match(html,/data-item-note-separator="true"> \/ <\/span><bdi dir="auto" data-item-note="true">100\*200<\/bdi>/);
 assert.doesNotMatch(render('جلد','   '),/data-item-note-separator/);
 assert.doesNotMatch(render('جلد',undefined,'جلد'),/data-item-note-separator/);
 assert.match(render('جلد',' ','ملاحظة'),/data-item-note="true">ملاحظة/);
 assert.match(render('A3','<script>'),/&lt;script&gt;/);
});
test('inert web export retains bdi semantics without permitting scripts',()=>{
 const payload={tree:{tag:'body',attrs:{dir:'rtl'},children:[{tag:'bdi',attrs:{dir:'auto',onclick:'bad()'},children:['100*200']}]},css:'',htmlAttrs:{dir:'rtl'}};
 const html=buildInertPrintHtml(payload);
 assert.match(html,/<bdi dir="auto">100\*200<\/bdi>/);
 assert.doesNotMatch(html,/onclick/);
 assert.match(html,/script-src 'none'/);
});
const chrome=process.env.LOBNAN_CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe';
test('Chromium print geometry: name, slash, note in RTL order for Arabic, English, numeric and mixed inputs',{skip:!fs.existsSync(chrome),timeout:30000},async()=>{
 const cases=[['مطبوعات جلدية - جلد','100*200'],['مطبوعات جلدية - جلد','10*100 بلوك'],['مطبوعات جلدية - جلد','100*200 A3'],['طباعة ورق A3','A4 / 250'],['A3','خدمة توصيل مباشر'],['A3','PDF 100*200'],['خدمة توصيل','123'],['خدمة توصيل','خدمة توصيل مباشر']];
 const markup=cases.map(([name,note])=>'<div>'+render(name,note)+'</div>').join('');
 const html='<!doctype html><html dir="rtl"><head><meta charset="utf-8"><style>body{font:16px Arial}div{width:650px;text-align:right;padding:4px}</style></head><body>'+markup+
 '<script>const fields=[...document.querySelectorAll("[data-item-name-note]")];const passed=fields.length===8&&fields.every(row=>{const n=row.querySelector("[data-item-name]").getBoundingClientRect(),s=row.querySelector("[data-item-note-separator]").getBoundingClientRect(),v=row.querySelector("[data-item-note]").getBoundingClientRect();return n.left>=s.right-1&&s.left>=v.right-1});if(passed)document.documentElement.dataset.printReady="true";</script></body></html>';
 const pdf=await renderTrustedPrintHtml(html,{trustedScripts:true,waitForReady:true});
 assert.equal(pdf.subarray(0,5).toString(),'%PDF-');
});
