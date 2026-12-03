import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {build} from 'vite';
import react from '@vitejs/plugin-react';
import {createRequire} from 'node:module';
import {renderPrintSurfacePdf} from '../local-server/print-surface-pdf.mjs';
const require=createRequire(import.meta.url);
const {PNG}=require('pngjs');
const dir=fs.mkdtempSync(path.join(process.cwd(),'.invoice-qr-smoke-'));
const output=path.join(os.tmpdir(),'lobnan-invoice-qr-smoke');
fs.mkdirSync(output,{recursive:true});
const source=fs.readFileSync(new URL('../src/index.css',import.meta.url),'utf8');
const oldCss=fs.readFileSync(new URL('../local-server/node_modules/.lobnan-report-runtime/report-styles.css',import.meta.url),'utf8');
const qrCss=source.slice(source.indexOf('/* Invoice data QR:'));
const png=new PNG({width:700,height:110});png.data.fill(255);for(let y=60;y<90;y++)for(let x=35;x<665;x++){const i=(y*700+x)*4;png.data[i]=32;png.data[i+1]=63;png.data[i+2]=123;}
const header='data:image/png;base64,'+PNG.sync.write(png).toString('base64');
const settings={businessName:'مطبعة ومكتبة اختبار',businessNameEn:'Example Press & Library',address:'فلسطين - غزة - دير البلح',phone:'0000000000',currency:'₪',headerImageUrl:header,invoiceFooter:'شكرًا لتعاملكم معنا',stampUrl:header};
const record={id:'fixture',invoiceNumber:'INV-936',date:'2026-12-02',customerName:'عميل اختبار',type:'standard',items:[{itemId:'i',itemName:'رصيد وطنية',quantity:1,unitPrice:10,discount:0,tax:0,total:10,hasDimensions:false,unit:'قطعة'}],subtotal:10,discountTotal:0,taxRate:15,taxAmount:0,totalAmount:10,paidAmount:0,remainingAmount:10,paymentMethod:'credit',status:'unpaid',currency:'ILS',currencySymbol:'₪'};
try{
 fs.writeFileSync(path.join(dir,'index.html'),'<!doctype html><html dir="rtl" lang="ar"><meta charset="utf-8"><body><div id="root"></div><script type="module" src="./fixture.tsx"></script></body></html>');
 fs.writeFileSync(path.join(dir,'mock.ts'),'export const useAccounting=()=> (globalThis as any).__invoiceFixture;');
 fs.writeFileSync(path.join(dir,'style.css'),oldCss+'\n'+qrCss);
 fs.writeFileSync(path.join(dir,'fixture.tsx'),[
  "import React from 'react';import {createRoot} from 'react-dom/client';",
  "import {InvoicePrintModal} from '../src/components/InvoicePrintModal';",
  "import {scopeOriginalPrint} from '../src/utils/reportPdfEngine';",
  "import {buildBrowserPrintSnapshot} from '../src/utils/browserPrintSurfacePdf';",
  "import {buildInvoiceQrParts} from '../src/utils/invoiceQr';",
  "import './style.css';",
  "const settings="+JSON.stringify(settings)+";const record="+JSON.stringify(record)+";",
  "const root=createRoot(document.getElementById('root')!);",
  "(window as any).mount=async(format:string,long=false)=>{const items=long?Array.from({length:36},(_,i)=>({...record.items[0],itemId:'i'+i,itemName:'Test '+(i+1)})):format==='thermal'?[{...record.items[0],itemName:'Silicone / DTF',notes:'Blue print',quantity:2,unitPrice:180,total:360},{...record.items[0],itemName:'Paper Roll',hasDimensions:true,length:1.5,width:1,count:1,quantity:1.5,unitPrice:50,total:75},{...record.items[0],itemName:'A4 Sticker',quantity:15,unitPrice:3,total:45}]:record.items;const total=items.reduce((sum,it)=>sum+it.total,0);const inv={...record,items,subtotal:total,totalAmount:total,remainingAmount:total};(globalThis as any).__invoiceFixture={selectedInvoiceForPrint:inv,setSelectedInvoiceForPrint:()=>{},directPrintOptions:{format,autoPrint:false},setDirectPrintOptions:()=>{},settings,parties:[],treasuries:[]};root.render(React.createElement(InvoicePrintModal,{key:format+long}));await new Promise(r=>setTimeout(r,400));await document.fonts.ready;if(format==='thermal'){const row=document.querySelectorAll('.receipt-factors')[1];const first=row?.firstElementChild?.getBoundingClientRect();const last=row?.lastElementChild?.getBoundingClientRect();const tot=document.querySelectorAll('.receipt-line-total')[1]?.getBoundingClientRect();if(!first||!last||!tot||first.left<=last.left||tot.right>last.right)throw Error('RTL_GEOMETRY_FAILED');const head=document.querySelector('.receipt-approved-header');const contact=head?.querySelector('.font-sans');const title=head?.querySelector('.bg-slate-900');if(!contact||!title||contact.getBoundingClientRect().top>=title.getBoundingClientRect().top)throw Error('CONTACT_ORDER_FAILED');if(document.querySelector('.receipt-notes,.receipt-payment'))throw Error('EMPTY_SECTION');}else if(!long){const slot=document.querySelector('.invoice-paper-qr-center');const qr=slot?.querySelector('.invoice-data-qr');const row=slot?.closest('.invoice-signatures-with-center,.sales-signatures-with-center');if(!qr||!row)throw Error('QR_CENTER_MISSING');const a=qr.getBoundingClientRect(),b=row.getBoundingClientRect();if(Math.abs((a.left+a.right-b.left-b.right)/2)>2)throw Error('QR_NOT_CENTERED');}return buildInvoiceQrParts(inv as any,settings as any,inv.customerName).map(p=>p.text);};",
  "let scoped:any;(window as any).scope=()=>{scoped=scopeOriginalPrint(document.querySelector('[data-invoice-pdf]') as HTMLElement);return Array.from(document.querySelectorAll('[data-invoice-qr-part]')).filter(e=>!e.closest('[data-no-print]')).length;};",
  "(window as any).snapshot=()=>buildBrowserPrintSnapshot(document);(window as any).restore=()=>scoped.restore();"
 ].join('\n'));
 await build({configFile:false,root:dir,base:'./',logLevel:'warn',plugins:[react(),{name:'qr-fixture-context',enforce:'pre',resolveId(id){if(/(?:^|\/)context\/AccountingContext(?:\.tsx)?$/.test(id))return path.join(dir,'mock.ts');}}],build:{outDir:'out',target:'es2022'}});
 const main=path.join(dir,'run.cjs');
 fs.writeFileSync(main,[
  "const {app,BrowserWindow,session}=require('electron');const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');",
  "const {nativePdfOptions,assertPdf}=require('../local-server/pdf-render-policy.cjs');",
  "app.whenReady().then(async()=>{const isolated=session.fromPartition('invoice-qr-smoke');isolated.webRequest.onBeforeRequest((d,cb)=>cb({cancel:/^https?:/i.test(d.url)}));const w=new BrowserWindow({show:false,width:1500,height:1000,webPreferences:{session:isolated,contextIsolation:true,sandbox:true,nodeIntegration:false}});try{",
  "w.webContents.on('console-message',(...args)=>console.log('RENDERER',args[0]?.message||args[1]?.message||args[2]||String(args[1])));await w.loadFile(path.join(__dirname,'out','index.html'));",
  "const output="+JSON.stringify(output)+";",
  "for(const [format,long] of [['sales',false],['a4',false],['a4-custom',false],['thermal',false],['sales',true],['a4-custom',true]]){",
  "console.log('FORMAT',format,long);const expected=await w.webContents.executeJavaScript('(async()=>{try{return await window.mount('+JSON.stringify(format)+','+long+')}catch(e){return {error:String(e),stack:e.stack}}})()');if(!Array.isArray(expected))throw Error(JSON.stringify(expected));const count=await w.webContents.executeJavaScript('window.scope()');assert.equal(count,expected.length);if(!long)assert.equal(count,1);",
  "const pdf=assertPdf(await w.webContents.printToPDF(nativePdfOptions()));const name=format+(long?'-long':'');fs.writeFileSync(path.join(output,name+'.pdf'),pdf);fs.writeFileSync(path.join(output,name+'.json'),JSON.stringify(expected));",
  "if(format==='thermal'&&!long){const snapshot=await w.webContents.executeJavaScript('window.snapshot()');fs.writeFileSync(path.join(output,'web-thermal-snapshot.json'),JSON.stringify(snapshot));}",
  "await w.webContents.executeJavaScript('window.restore()');console.log('INVOICE_QR_REAL_PDF '+JSON.stringify({name,parts:count,bytes:pdf.length,pages:(pdf.toString('latin1').match(/\\/Type\\s*\\/Page\\b/g)||[]).length}));}",
  "app.exit(0);}catch(e){console.error(e);app.exit(1);}finally{w.destroy();}});"
 ].join('\n'));
 const exe=process.env.LOBNAN_TEST_ELECTRON_EXE;if(!exe||!fs.existsSync(exe))throw Error('TEST_ELECTRON_NOT_FOUND');
 const result=spawnSync(exe,[main],{stdio:'inherit',timeout:90000,windowsHide:true});
 if(result.status!==0)throw Error('INVOICE_QR_BROWSER_TEST_FAILED '+result.status);
 const snapshot=JSON.parse(fs.readFileSync(path.join(output,'web-thermal-snapshot.json'),'utf8'));
 const pdf=await renderPrintSurfacePdf(snapshot);fs.writeFileSync(path.join(output,'web-thermal.pdf'),pdf);fs.copyFileSync(path.join(output,'thermal.json'),path.join(output,'web-thermal.json'));
 console.log('QR_SMOKE_OUTPUT '+output);
}finally{fs.rmSync(dir,{recursive:true,force:true,maxRetries:4,retryDelay:200});}
