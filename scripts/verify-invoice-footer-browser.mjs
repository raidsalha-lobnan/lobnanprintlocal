// Visual geometry smoke, isolated test-only invoice paper (no accounting data).
// Invoke after Vite build: node scripts/verify-invoice-footer-browser.mjs dist
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const folder=path.join(root,process.argv[2]||'dist');
const assetPath=path.join(folder,'assets');
const cssFile=fs.readdirSync(assetPath).find(name=>name.endsWith('.css'));
if(!cssFile)throw new Error('VITE_CSS_MISSING');
const css=fs.readFileSync(path.join(assetPath,cssFile),'utf8');
const chrome='C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
if(!fs.existsSync(chrome))throw new Error('ISOLATED_CHROME_UNAVAILABLE');
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'lobnan-footer-test-'));
const stamp='<div class="official-stamp" style="width:3.2cm;height:3.2cm;border:3px solid rgba(12,53,120,.65);border-radius:50%;background:rgba(12,53,120,.05)"></div>';
const salesStamp=stamp.replaceAll('3.2cm','3.5cm');
const reportStamp='<div class="report-stamp-column"><span class="report-stamp-label">الختم</span><div class="report-stamp-art" style="min-height:3.8cm;display:flex;align-items:center;justify-content:center">'+stamp+'</div></div>';
const reportSign='<div data-report-signatures class="invoice-signatures-with-center" style="display:grid;grid-template-columns:1fr 1fr;align-items:center"><div>توقيع المستلم</div>'+reportStamp+'</div>';
const fixtures=[
 {name:'sales-A4',html:'<div id="paper" class="sales-invoice-page"><div style="height:36mm">ترويسة الفاتورة</div><table class="sales-invoice-items" style="height:44mm"><tbody><tr><td>الصنف</td></tr></tbody></table><div class="sales-invoice-payment-area" style="height:22mm">الإجمالي والمدفوع</div><div id="footer" class="sales-invoice-signature sales-signatures-with-center"><div class="sales-invoice-signature-receiver">توقيع المستلم</div><div class="sales-signature-center">QR</div><div class="sales-invoice-stamp"><span id="stampword">الختم والتوقيع</span><div id="stamp" class="sales-invoice-stamp-image">'+salesStamp+'</div></div></div><div class="sales-invoice-page-number">صفحة 1 من 1</div></div>'},
 {name:'invoice-A4',html:'<div id="paper" class="invoice-a4-sheet"><div style="height:52mm">الترويسة وجدول الأصناف</div><div class="invoice-a4-end"><div style="height:24mm">مجموع الفاتورة</div><div id="footer" data-report-signatures class="invoice-signatures-with-center" style="display:grid;grid-template-columns:1fr 1fr;align-items:center"><div>التوقيع</div>'+reportStamp+'</div></div></div>'},
 {name:'purchase-A4',html:'<div id="paper" class="purchase-invoice-paper"><div style="height:95mm">فاتورة المشتريات والبنود</div><div id="footer" class="purchase-invoice-signatures" style="display:grid;grid-template-columns:1fr 1fr;align-items:center"><div>توقيع المستلم</div>'+reportStamp+'</div></div>'},
 {name:'invoice-A5',html:'<div class="invoice-a5-document"><div id="paper" class="invoice-a5-template"><div class="invoice-a5-inner-frame flex-1 flex flex-col justify-between bg-white"><div style="height:30mm">الترويسة</div><div class="invoice-a5-items flex-1 flex flex-col justify-start bg-white" style="height:80mm">جدول الفاتورة</div><div style="height:28mm">المجموع</div><div id="footer" class="invoice-a5-signatures">'+reportSign+'</div></div></div></div>'},
];
try{
 for(const fixture of fixtures){
  const file=path.join(temp,fixture.name+'.html');
  const html=['<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8">',
    '<style>'+css+'</style><style>body{margin:0;background:#fff}#paper{box-shadow:none!important;}',
    '.invoice-a4-sheet,.purchase-invoice-paper{width:190mm;margin:0 auto}',
    '#footer{background:rgba(0,0,0,.015)}</style></head><body>',
    fixture.html,
    '<script>window.addEventListener("load",()=>{const get=(sel)=>document.querySelector(sel)?.getBoundingClientRect();',
    'const p=get("#paper"),f=get("#footer"),s=get("#stamp")||get(".report-stamp-column .official-stamp"),t=get("#stampword")||get(".report-stamp-column .report-stamp-label");',
    'const x={paperHeight:p.height,paperBottom:p.bottom,footerBottom:f.bottom,',
    'footerGap:p.bottom-f.bottom,stampOverlap:s&&t?Math.min(s.bottom,t.bottom)-Math.max(s.top,t.top):null,',
    'labelHeight:t?.height||0,stampBottom:s?.bottom||0,labelBottom:t?.bottom||0,',
    'labelVisibleUnderStamp:s&&t?t.bottom-s.bottom:null,',
    'centerError:s&&t?Math.abs((s.left+s.width/2)-(t.left+t.width/2)):null,',
    'labelPeeks:s&&t?t.bottom>s.bottom:false};',
    'let out=document.createElement("pre");out.id="check";out.textContent=JSON.stringify(x);document.body.append(out);});</script>',
    '</body></html>'].join('');
  fs.writeFileSync(file,html,'utf8');
  const run=spawnSync(chrome,['--headless=new','--no-first-run','--disable-extensions',
    '--disable-gpu','--no-sandbox','--virtual-time-budget=1500','--dump-dom',
    '--user-data-dir='+path.join(temp,'profile-'+fixture.name),pathToFileURL(file).href],
    {encoding:'utf8',maxBuffer:10*1024*1024,timeout:25000});
  if(run.error)throw run.error;
  const result=run.stdout.match(/<pre id="check">([^<]+)<\/pre>/);
  if(!result)throw new Error(fixture.name+' CHROME_DID_NOT_RENDER: '+run.stderr.slice(0,300));
  const measurements=JSON.parse(result[1].replaceAll('&quot;','"'));
  console.log('INVOICE_BOTTOM_CHROME '+fixture.name+' '+JSON.stringify(measurements));
  if(measurements.footerGap<0||measurements.footerGap>140)
   throw new Error(fixture.name+' FOOTER_NOT_AT_BOTTOM');
  if(!(measurements.stampOverlap>=measurements.labelHeight*.15&&measurements.labelPeeks))
   throw new Error(fixture.name+' INK_STAMP_WORD_NOT_PARTIALLY_VISIBLE');
  // The ink must overlap the *top* of the word, not hide it in the
  // middle of the circular stamp: over half of the word must remain visible.
  if(!(measurements.labelHeight>0 &&
       measurements.labelVisibleUnderStamp>=measurements.labelHeight*.50 &&
       measurements.centerError<6))
   throw new Error(fixture.name+' STAMP_LABEL_NOT_CENTERED_AND_READABLE: '+
     JSON.stringify(measurements));
 }
}finally{fs.rmSync(temp,{recursive:true,force:true,maxRetries:2,retryDelay:100});}
