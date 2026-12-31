// Real Chromium test of the actual React archive UI with synthetic invoices and
// isolated read-only services. No production database, user session or API.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {spawn} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,existsSync,rmSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
const chrome=process.env.CHROME_PATH||(process.platform==='win32'?'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe':'chromium');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const temp=mkdtempSync(join(tmpdir(),'tax-archive-layout-'));
let browser,ws;
try{
 const bundle=await build({
  stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';
    import {TaxInvoicePrintView} from './src/components/TaxInvoicePrintView';
    createRoot(document.getElementById('root')).render(React.createElement(TaxInvoicePrintView));
    window.fixtureReady=true;`,resolveDir:process.cwd(),loader:'tsx'},
  bundle:true,write:false,format:'iife',define:{'import.meta.env.BASE_URL':'"./"','process.env.NODE_ENV':'"production"'},
  plugins:[{name:'isolated-tax-archive-data',setup(b){
   const mocks={
    accounting:`export function useAccounting(){return {settings:{taxStampUrl:''},hasPermission:()=>true,updateSettings:async()=>false};}`,
    archive:`
      const records=Array.from({length:45},(_,i)=>({
        id:'fixture-'+i,serial:String(100045-i),customer:'عميل تجريبي '+i,date:'2026-12-30',createdAt:'2026-12-30',updatedAt:'2026-12-30',
        totalCents:10000+i,shared:i!==44,
        payment:i%2===0?{status:'paid',date:'2026-12-30',method:'bank',place:'البنك',reference:'',notes:'',revision:1,updatedAt:'2026-12-30'}:null
      }));
      export async function refreshSharedTaxArchive(){return {records,next:'100046',online:true,paymentTrackingVersion:1,dataOnlyVersion:'tax-v1',warning:window.fixtureWarning||''};}
      export const getTaxPending=async()=>undefined;
      export const resolveTaxDraftSerial=(_current,next)=>next;
      export const retainNewerTaxPayments=rows=>rows;
      const forbidden=async()=>{throw Error('FIXTURE_WRITE_FORBIDDEN')};
      export {forbidden as queueTaxSave,forbidden as flushTaxPending,forbidden as acknowledgeTaxPending,forbidden as restoreTaxConflict,forbidden as archiveRejectedTaxPending,forbidden as readCentralTaxSnapshot,forbidden as readSharedTaxRecord,forbidden as saveTaxPayment};`,
    pdf:`export const taxStampTemplateSize=()=>180;export const taxTwoUpLayout=()=>({});const forbidden=async()=>{throw Error('FIXTURE_PDF_FORBIDDEN')};export {forbidden as saveTaxInvoiceTwoUpPdf,forbidden as saveTaxInvoiceOriginalPdf,forbidden as prepareTaxInvoiceTwoUpImages};`,
    image:`export default '';`,
    compress:`export async function resizeAndCompressImage(){throw Error('FIXTURE_WRITE_FORBIDDEN')}`,
    css:''
   };
   for(const [filter,path] of [[/\/context\/AccountingContext$/,'accounting'],[/\/services\/sharedTaxArchive$/,'archive'],[/\/utils\/taxInvoiceTwoUpPdf$/,'pdf'],[/original-clean\.png\?url$/,'image'],[/\/utils\/imageCompress$/,'compress'],[/TaxInvoicePrintView\.css$/,'css']]){
    b.onResolve({filter},()=>({path,namespace:'fixture'}));
   }
   b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:mocks[path],loader:'js'}));
  }}]
 });
 const cssFiles=readdirSync('dist/assets').filter(name=>name.endsWith('.css'));
 const css=cssFiles.map(name=>readFileSync(join('dist/assets',name),'utf8')).join('\n');
 assert.ok(css.includes('.tax-archive-viewport'),'BUILD_TAX_ARCHIVE_CSS_MISSING');
 if(process.argv.includes('--bundle-only')){console.log('TAX_ARCHIVE_FIXTURE_BUNDLE_OK');process.exitCode=0;}
 else{
 const fixture=join(temp,'fixture.html'),file=fixture;
 writeFileSync(file,'<!doctype html><html dir="rtl"><head><meta charset="utf-8"><style>'+css+'</style><style>html,body{margin:0}#root{width:1550px;height:760px;display:flex;flex-direction:column;overflow:hidden}</style></head><body><div id="root"></div><script>'+bundle.outputFiles[0].text.replaceAll('</script','<\\/script')+'</script></body></html>');
 browser=spawn(chrome,['--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--no-first-run','--window-size=1600,1000','--remote-debugging-port=0','--user-data-dir='+join(temp,'profile'),pathToFileURL(file).href],{stdio:['ignore','ignore','pipe']});
 let startupError,stderr='';browser.on('error',e=>startupError=e);browser.stderr.on('data',b=>stderr=(stderr+b).slice(-2000));
 let port;
 for(let i=0;i<100;i++){
  if(startupError)throw startupError;
  const active=join(temp,'profile','DevToolsActivePort');
  if(existsSync(active)){port=readFileSync(active,'utf8').split('\n')[0];break;}
  if(browser.exitCode!==null)break;
  await pause(100);
 }
 assert.ok(port,'CHROME_NOT_READY '+stderr);
 let page;
 for(let i=0;i<100&&!page;i++){const tabs=await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json()).catch(()=>[]);page=tabs.find(t=>t.type==='page'&&t.url.includes('fixture.html'));if(!page)await pause(100);}
 assert.ok(page?.webSocketDebuggerUrl,'FIXTURE_TAB_MISSING');
 ws=new WebSocket(page.webSocketDebuggerUrl);
 await new Promise((r,j)=>{ws.addEventListener('open',r,{once:true});ws.addEventListener('error',j,{once:true});});
 let id=0;const pending=new Map();
 ws.addEventListener('message',e=>{const m=JSON.parse(e.data),p=pending.get(m.id);if(!p)return;pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result);});
 const call=(method,params={})=>new Promise((resolve,reject)=>{const next=++id;pending.set(next,{resolve,reject});ws.send(JSON.stringify({id:next,method,params}));});
 const ev=async expression=>{const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result?.value;};
 let ready=false;
 for(let i=0;i<100&&!ready;i++){ready=await ev('window.fixtureReady===true').catch(()=>false);if(!ready)await pause(50);}
 assert.ok(ready,'FIXTURE_NOT_READY');
 const run=async()=>{
  const q=s=>document.querySelector(s),check=(ok,msg)=>{if(!ok)throw Error(msg)};
  const frames=async(n=5)=>{for(let i=0;i<n;i++)await new Promise(r=>requestAnimationFrame(r));};
  const root=q('#root');
  await frames(10);
  const tab=[...document.querySelectorAll('.tax-print-tabs button')].find(b=>b.textContent.includes('سجل الفواتير'));
  check(tab,'ARCHIVE_TAB_MISSING');tab.click();await frames(10);
  const viewport=q('.tax-archive-viewport'),header=q('.tax-archive-table thead th'),footer=q('.tax-archive-pagination');
  const rows=()=>[...viewport.querySelectorAll('tbody tr')];
  const serials=()=>rows().map(r=>r.cells[0].textContent);
  const metrics=()=>({rows:rows().length,viewHeight:viewport.clientHeight,footerBottom:footer.getBoundingClientRect().bottom,archiveBottom:q('.tax-archive').getBoundingClientRect().bottom});
  const taller=metrics();
  check(taller.rows>8,'TALL_ARCHIVE_STILL_LIMITED');
  check(Math.abs(taller.footerBottom-taller.archiveBottom)<3,'FOOTER_NOT_AT_BOTTOM');
  check(viewport.getBoundingClientRect().bottom<=footer.getBoundingClientRect().top+1,'VIEWPORT_OVERLAPS_PAGINATION');
  const toolbar=q('.tax-archive-heading');
  const controls=[toolbar.querySelector('strong'),toolbar.querySelector('input'),toolbar.querySelector('select'),toolbar.querySelector('button')].map(el=>el.getBoundingClientRect());
  check(Math.max(...controls.map(r=>r.top))-Math.min(...controls.map(r=>r.top))<12,'DESKTOP_TOOLBAR_WRAPPED');
  check(!q('.tax-archive').textContent.includes('متصل بالسجل المشترك لجميع الأجهزة'),'REDUNDANT_NOTE_VISIBLE');
  const next=()=>footer.querySelectorAll('button')[1];
  next().click();await frames();const previousAnchor=serials()[0];
  root.style.height='450px';await frames(10);
  const shorter=metrics();
  check(shorter.rows<taller.rows&&shorter.rows>0,'RESIZE_DID_NOT_CHANGE_ROW_COUNT');
  check(serials().includes(previousAnchor),'RESIZE_LOST_PREVIOUS_PAGE_ANCHOR');
  check(Math.abs(shorter.footerBottom-shorter.archiveBottom)<3,'SHORT_FOOTER_NOT_AT_BOTTOM');
  check(getComputedStyle(header).position==='sticky','HEADER_NOT_STICKY');
  // An exceptional tall row must scroll inside the list without moving the header/footer.
  rows()[0].style.height='360px';await frames();
  const top=header.getBoundingClientRect().top;viewport.scrollTop=80;await frames();
  check(viewport.scrollTop>0,'VIEWPORT_NOT_SCROLLABLE');
  check(Math.abs(header.getBoundingClientRect().top-top)<2,'HEADER_MOVED_ON_SCROLL');
  rows()[0].style.height='';viewport.scrollTop=0;
  const filter=toolbar.querySelector('select');
  filter.value='paid';filter.dispatchEvent(new Event('change',{bubbles:true}));await frames();
  check(rows().every(row=>row.querySelector('.tax-payment-status.is-paid')),'PAYMENT_FILTER_BROKEN');
  const search=toolbar.querySelector('input');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(search,'100045');
  search.dispatchEvent(new Event('input',{bubbles:true}));await frames();
  check(rows().length===1&&serials()[0]==='100045','SEARCH_FILTER_BROKEN');
  check(rows()[0].querySelectorAll('td:last-child button').length===4,'DOCUMENT_ACTIONS_MISSING');
  rows()[0].querySelector('.tax-payment-status').click();await frames();
  check(q('.tax-payment-dialog')?.open,'PAYMENT_DIALOG_NOT_OPEN');
  q('.tax-payment-close').click();await frames();
  check(!q('.tax-payment-dialog'),'PAYMENT_DIALOG_NOT_CLOSED');
  window.fixtureWarning='تنبيه تجريبي';
  toolbar.querySelector('button').click();await frames();
  check(q('.tax-archive [role="alert"]')?.textContent==='تنبيه تجريبي','IMPORTANT_WARNING_LOST');
  root.style.width='700px';await frames(10);
  check(viewport.scrollWidth>=viewport.clientWidth&&viewport.getBoundingClientRect().right<=q('.tax-print-editor').getBoundingClientRect().right+1,'NARROW_VIEWPORT_CLIPPED');
  check(Math.abs(footer.getBoundingClientRect().bottom-q('.tax-archive').getBoundingClientRect().bottom)<3,'NARROW_FOOTER_NOT_AT_BOTTOM');
  return {taller,shorter};
 };
 const metrics=await ev('('+run.toString()+')()');
 console.log('TAX_ARCHIVE_LAYOUT_VERIFIED',JSON.stringify(metrics));
 }
}finally{ws?.close();browser?.kill();await pause(250);rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:150});}
