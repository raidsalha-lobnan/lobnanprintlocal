// Use compiled application CSS to verify the full uploaded invoice letterhead
// and physical A4 geometry without accessing any customer/accounting data.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const files=fs.readdirSync(path.join(root,'dist','assets'));
const css=fs.readFileSync(path.join(root,'dist','assets',files.find(f=>f.endsWith('.css'))||'missing'),'utf8');
const chrome='C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
if(!fs.existsSync(chrome))throw Error('CHROME_NOT_INSTALLED');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'lobnan-invoice-header-'));
const banner=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 320"><rect width="1200" height="320" fill="#fff"/><rect x="4" y="4" width="1192" height="312" fill="none" stroke="#17435a" stroke-width="6"/><path d="M0 265Q250 195 500 265T1200 265" fill="none" stroke="#836741" stroke-width="24"/><text x="600" y="143" text-anchor="middle" font-family="Arial" font-size="77" fill="#17435a">LETTERHEAD QA</text></svg>').toString('base64');
const header='<div data-component="print-header" class="print-header w-full mb-2"><div class="w-full overflow-hidden rounded-lg border border-slate-200/60 print:border-none print:rounded-none bg-white"><img id="banner" src="data:image/svg+xml;base64,'+banner+'" class="w-full max-h-40 sm:max-h-48 md:max-h-56 object-contain object-center print:max-h-44 mx-auto block"/></div></div>';
const sales=(page,landscape=false,compact=false)=>'<div class="sales-invoice-print-root sales-invoice-'+(landscape?'landscape':'portrait')+'"><div class="sales-invoice-print-wrap"><div id="paper" class="sales-invoice-page'+(compact?' sales-invoice-compact':'')+'" data-sales-page="'+page+'">'+header+'<div class="sales-invoice-title"><b>IN-01</b><b>فاتورة مبيعات</b><span>2026/12/06</span></div><section class="sales-invoice-meta">بيانات العميل</section><table class="sales-invoice-items"><tbody><tr><td>Item</td><td>100.00</td></tr></tbody></table></div></div></div>';
const salesTwo='<div class="sales-invoice-print-root sales-invoice-portrait"><div class="sales-invoice-print-wrap"><div class="sales-invoice-page" data-sales-page="1">'+header.replace('id="banner"','')+'<div class="sales-invoice-title">Page 1</div><table class="sales-invoice-items"><tbody><tr><td>First</td></tr></tbody></table></div></div><div class="sales-invoice-print-wrap"><div id="paper" class="sales-invoice-page" data-sales-page="2">'+header+'<div class="sales-invoice-title">Page 2</div><table class="sales-invoice-items"><tbody><tr><td>Second</td></tr></tbody></table></div></div></div>';
const standard=(follow=false)=>'<div class="invoice-preview-fit-page invoice-preview-a4 p-8 space-y-8">'+(follow?'<div class="invoice-a4-sheet space-y-6 break-after-page print:break-after-page">'+header.replace('id="banner"','')+'<div class="invoice-a4-end">نموذج</div></div>':'')+'<div id="paper" class="invoice-a4-sheet space-y-6">'+header+'<div class="invoice-a4-end"><section style="height:50mm">بيانات الفاتورة</section></div></div></div>';
const a5=(first=true)=>{
 const rows=Array.from({length:15},(_,i)=>'<tr><td>'+(i+1)+'</td><td>Test Item</td><td>15</td><td>1</td><td>10.00</td><td>10.00</td></tr>').join('');
 const sheet='<div '+(first?'id="paper" ':'')+'class="invoice-a5-paper"><div class="invoice-a5-template flex flex-col relative bg-white"><div class="invoice-a5-inner-frame flex-1 flex flex-col justify-between bg-white">'+header+'<div style="height:14mm">بيانات العميل</div><div class="invoice-a5-items flex-1 flex flex-col justify-start bg-white"><table class="invoice-print-table" style="width:100%;table-layout:fixed;border-collapse:collapse"><thead><tr><th>Number</th><th>Item</th><th>Note</th><th>Qty</th><th>Price</th><th>Total</th></tr></thead><tbody>'+rows+'</tbody></table></div><div style="height:18mm">Totals</div><div class="invoice-a5-signatures" style="height:32mm">Signature</div></div></div></div>';
 return '<div class="invoice-a5-document">'+sheet+'</div>';
};
const purchase='<div id="paper" class="purchase-invoice-paper p-6 sm:p-8" style="width:210mm">'+header+'<div style="height:45mm">Purchase body</div></div>';
const returnDoc='<div id="paper" class="sales-return-print-paper p-8 space-y-6" style="box-sizing:border-box;width:210mm">'+header+'<div style="height:45mm">Return body</div></div>';
const fixtures=[
 {name:'sales-first',html:sales(1),top:0,side:6,width:210},
 {name:'sales-follow',html:sales(2),top:8,side:6,width:210},
 {name:'sales-two-pages',html:salesTwo,top:8,side:6,width:210},
 {name:'sales-landscape',html:sales(1,true),top:0,side:6,width:297},
 {name:'sales-compact',html:sales(1,false,true),top:0,side:5,width:210},
 {name:'a4-standard',html:standard(),top:0,side:6,width:210},
 {name:'a4-standard-follow',html:standard(true),top:8,side:6,width:210},
 {name:'purchase-a4',html:purchase,top:0,side:6,width:210},
 {name:'return-a4',html:returnDoc,top:0,side:6,width:210},
 {name:'a5-standard',html:a5(),top:null,side:null,width:148},
];
const measurements='window.addEventListener("load",()=>{const paper=document.querySelector("#paper"),img=document.querySelector("#banner"),p=paper.getBoundingClientRect(),h=img.getBoundingClientRect(),css=getComputedStyle(img);const mm=px=>+(px*25.4/96).toFixed(3);const result={top:mm(h.top-p.top),left:mm(h.left-p.left),right:mm(p.right-h.right),paper:mm(p.width),imgWidth:mm(h.width),imgHeight:mm(h.height),imgMaxHeight:css.maxHeight,missingFooter:!document.querySelector(".report-generic-footer,.statement-page-footer")};const el=document.createElement("pre");el.id="qa";el.textContent=JSON.stringify(result);document.body.append(el)})';
try{
 for(const test of fixtures){
  const file=path.join(tmp,test.name+'.html');
  const pageSize=test.name==='a5-standard'?'148mm 210mm':test.name==='sales-landscape'?'A4 landscape':'A4';
  fs.writeFileSync(file,'<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>'+css+'</style><style>@page {size:'+pageSize+';margin:0}body{margin:0!important;background:#fff}@media print{#qa{display:none!important}}</style></head><body>'+test.html+'<script>'+measurements+'</script></body></html>','utf8');
  const r=spawnSync(chrome,['--headless=new','--disable-gpu','--no-sandbox','--disable-extensions','--no-first-run','--virtual-time-budget=1200','--dump-dom','--user-data-dir='+path.join(tmp,'profile-'+test.name),pathToFileURL(file).href],{encoding:'utf8',timeout:24000,maxBuffer:8*1024*1024});
  const match=r.stdout.match(/<pre id="qa">([^<]+)<\/pre>/);
  if(!match)throw Error(test.name+' CHROME_MEASUREMENT_MISSING status='+r.status+' err='+r.stderr.slice(-350));
  const x=JSON.parse(match[1].replaceAll('&quot;','"'));
  console.log('INVOICE_HEADER',test.name,JSON.stringify(x));
  const near=(a,b,tol)=>Math.abs(a-b)<=tol;
  if(test.top!==null&&(!near(x.top,test.top,.8)||!near(x.left,test.side,.8)||!near(x.right,test.side,.8)))throw Error(test.name+' GEOMETRY_MISMATCH');
  if(test.top===null && !(x.top>=0&&x.top<10&&x.left>=4&&x.right>=4&&Math.abs(x.left-x.right)<1))throw Error(test.name+' A5_FRAME_MARGIN_ERROR');
  if(!near(x.imgHeight/x.imgWidth,320/1200,.009))throw Error(test.name+' HEADER_CLAMPED_OR_DISTORTED');
  if(x.imgMaxHeight!=='none')throw Error(test.name+' IMAGE_HEIGHT_LIMITED');
  if(!x.missingFooter||!near(x.paper,test.width,.8))throw Error(test.name+' PAPER_OR_FOOTER_INCORRECT');
  if(['sales-first','sales-follow','sales-two-pages','sales-landscape','a4-standard','a4-standard-follow','a5-standard','purchase-a4','return-a4'].includes(test.name)){
    const out=path.join(tmp,test.name+'.pdf');
    const result=spawnSync(chrome,['--headless=new','--disable-gpu','--no-sandbox','--disable-extensions','--no-first-run','--no-pdf-header-footer','--virtual-time-budget=1100','--print-to-pdf='+out,'--user-data-dir='+path.join(tmp,'print-'+test.name),pathToFileURL(file).href],{encoding:'utf8',timeout:25000,maxBuffer:3*1024*1024});
    if(result.status!==0||!fs.existsSync(out))throw Error(test.name+' PDF_PRINT_FAILED '+result.status+' '+result.stderr.slice(-500));
    const pdf=await pdfjs.getDocument({data:new Uint8Array(fs.readFileSync(out)),useSystemFonts:true}).promise;
    const viewport=(await pdf.getPage(1)).getViewport({scale:1});
    const targetWidth=test.width*72/25.4;
    const targetHeight=(test.name==='sales-landscape'?210:test.name==='a5-standard'?210:297)*72/25.4;
    console.log('INVOICE_PDF',test.name,JSON.stringify({pages:pdf.numPages,width:viewport.width,height:viewport.height}));
    const targetPages=(test.name==='sales-two-pages'||test.name==='a4-standard-follow')?2:1;
    if(pdf.numPages!==targetPages||!near(viewport.width,targetWidth,1.3)||!near(viewport.height,targetHeight,1.3))throw Error(test.name+' PRINT_PAGE_SIZE_OR_OVERFLOW');
    await pdf.cleanup();
  }
 }
 console.log('INVOICE_HEADER_MARGIN_BROWSER_SUCCESS '+fixtures.length);
}finally{fs.rmSync(tmp,{recursive:true,force:true,maxRetries:2,retryDelay:100});}
