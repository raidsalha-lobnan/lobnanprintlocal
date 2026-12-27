// Real Chromium regression for the visual clearing preview. Synthetic paper
// only; no production session, ledger, customer data or network requests.
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {spawn} from 'node:child_process';
import {mkdtempSync,readFileSync,writeFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
const chrome=process.env.CHROME_PATH||(process.platform==='win32'?'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe':'chromium');
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const temp=mkdtempSync(join(tmpdir(),'clearing-preview-stability-'));
let browser,ws;
try{
 const bundle=await build({stdin:{contents:
  "export {attachClearingPreviewFit} from './src/utils/clearingPreviewFit'; export {CLEARING_PRINT_CSS,CLEARING_PREVIEW_CSS,renderClearingBody} from './src/utils/clearingPrintDocument';",resolveDir:process.cwd(),loader:'ts'},bundle:true,write:false,format:'iife',globalName:'ClearingPreview'});
 const file=join(temp,'fixture.html');
 writeFileSync(file,'<!doctype html><html dir="rtl"><head><meta charset="utf-8"><style>body{margin:0}</style></head><body><div class="clearing-preview-dialog" style="width:810px;height:680px"><div class="clearing-preview-toolbar">Preview</div><div id="viewport" class="clearing-preview-viewport"><div id="slot" class="clearing-preview-slot"><div id="paper" class="clearing-paper"><div id="header" style="height:190px">Synthetic header</div><div id="record"></div><div class="clr-sign"><div>Signature</div><div>Signature</div><div>Stamp</div></div><div class="clr-foot">Footer</div></div></div></div></div><script>'+bundle.outputFiles[0].text+'\nconst style=document.createElement("style");style.textContent=ClearingPreview.CLEARING_PRINT_CSS+ClearingPreview.CLEARING_PREVIEW_CSS;document.head.appendChild(style);document.getElementById("record").innerHTML=ClearingPreview.renderClearingBody({id:"fixture",clearingNumber:"CLR-00000009",journalEntryNumber:"JV-CLR-00000009-EDIT-internal",date:"2026-12-12",amount:19000,sourceDiscount:600,targetDiscount:500,balanceSide:"debit",transferVersion:3,customerName:"Customer",supplierName:"Supplier",creditPartyType:"customer",debitPartyType:"supplier",customerOldBalance:19600,customerNewBalance:0,supplierOldBalance:-19500,supplierNewBalance:0,reason:"Synthetic settlement",notes:"",createdBy:"test"},"ILS");window.fixtureReady=true;</script></body></html>');
 browser=spawn(chrome,['--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--no-first-run','--window-size=1000,1100','--remote-debugging-port=0','--user-data-dir='+join(temp,'profile'),pathToFileURL(file).href],{stdio:['ignore','ignore','pipe']});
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
  const viewport=document.getElementById('viewport'),slot=document.getElementById('slot'),paper=document.getElementById('paper'),header=document.getElementById('header'),dialog=viewport.parentElement;
  const check=(condition,label)=>{if(!condition)throw Error(label);};
  const frames=async(n)=>{for(let i=0;i<n;i++)await new Promise(r=>requestAnimationFrame(r));};
  const metric=()=>{const r=paper.getBoundingClientRect();return {scale:Number(slot.style.getPropertyValue('--clearing-preview-scale')),w:r.width,h:r.height,x:r.x,y:r.y,naturalW:paper.offsetWidth,naturalH:paper.offsetHeight,scrollW:viewport.scrollWidth,scrollH:viewport.scrollHeight,clientW:viewport.clientWidth,clientH:viewport.clientHeight};};
  let mutations=0;new MutationObserver(()=>mutations++).observe(slot,{attributes:true,attributeFilter:['style']});
  let stop=ClearingPreview.attachClearingPreviewFit(viewport,slot,paper,true,false);
  const stable=async label=>{
   await frames(5);
   const before=metric(),count=mutations;
   for(let i=0;i<12;i++){
    window.dispatchEvent(new Event('resize'));await frames(1);
    check(JSON.stringify(metric())===JSON.stringify(before),label+' PAPER_JITTER');
   }
   check(mutations===count,label+' REPEATED_STYLE_WRITES');
   return before;
  };
  const desktop=await stable('DESKTOP');
  check(desktop.scale<1&&desktop.scrollW<=desktop.clientW&&desktop.scrollH<=desktop.clientH,'DESKTOP_DID_NOT_FIT');
  header.style.height='270px';
  const late=await stable('LATE_CONTENT');
  check(late.scale<desktop.scale&&late.naturalW===desktop.naturalW&&late.naturalH>desktop.naturalH,'LATE_CONTENT_NOT_MEASURED');
  dialog.style.height='930px';
  const resized=await stable('RESIZE');
  check(resized.scale>late.scale&&resized.naturalH===late.naturalH,'VIEWPORT_RESIZE_NOT_MEASURED');
  stop();stop=ClearingPreview.attachClearingPreviewFit(viewport,slot,paper,false,false);
  const natural=await stable('NATURAL');
  check(natural.scale===1&&natural.naturalW===desktop.naturalW,'NATURAL_SIZE_CHANGED');
  dialog.style.width='390px';dialog.style.height='470px';
  stop();stop=ClearingPreview.attachClearingPreviewFit(viewport,slot,paper,true,false);
  const mobile=await stable('MOBILE');
  check(mobile.scale<1&&mobile.scrollW<=mobile.clientW&&mobile.scrollH>mobile.clientH,'MOBILE_WIDTH_FIT_OR_SCROLL_FAILED');
  stop();dialog.style.width='810px';dialog.style.height='400px';
  stop=ClearingPreview.attachClearingPreviewFit(viewport,slot,paper,true,true);
  const register=await stable('REGISTER');
  check(register.scale===1&&register.scrollH>register.clientH,'REGISTER_SCROLL_FAILED');
  stop();
  return {desktop,late,resized,natural,mobile,register};
 };
 const metrics=await ev('('+run.toString()+')()');
 await call('Emulation.setEmulatedMedia',{media:'print'});
 const print=await ev('({transform:getComputedStyle(document.getElementById("paper")).transform,position:getComputedStyle(document.getElementById("paper")).position,slotOverflow:getComputedStyle(document.getElementById("slot")).overflow,slotPosition:getComputedStyle(document.getElementById("slot")).position})');
 assert.deepEqual(print,{transform:'none',position:'static',slotOverflow:'visible',slotPosition:'static'});
 const pdf=await call('Page.printToPDF',{printBackground:true,preferCSSPageSize:true});
 assert.equal(Buffer.from(pdf.data,'base64').subarray(0,5).toString(),'%PDF-');
 console.log('CLEARING_PREVIEW_STABILITY_VERIFIED',JSON.stringify({metrics,print}));
}finally{ws?.close();browser?.kill();await pause(250);rmSync(temp,{recursive:true,force:true,maxRetries:5,retryDelay:150});}
