import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lobnan-report-palette-'));
try {
 const index=fs.readFileSync('dist/index.html','utf8');
 const hrefs=[...index.matchAll(/<link\b[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*>/gi)].map(m=>m[1]);
 if(!hrefs.length)throw Error('BUILD_VITE_FIRST');
 const css=hrefs.map(h=>fs.readFileSync(path.join('dist',h.replace(/^\//,'')),'utf8')).join('\n');
 fs.writeFileSync(path.join(dir,'fixture.html'),'<!doctype html><html dir="rtl"><head><meta charset="utf-8"><style>'+css+'</style></head><body><div class="report-a4-container"><table class="report-table"><thead><tr><th id="outer">Date</th></tr></thead><tbody><tr class="statement-invoice-title"><td id="heading">Invoice</td></tr><tr class="print-allow-break"><td class="report-subtable-cell print-allow-break"><div><table class="report-sub-table"><thead><tr><th id="inner">Item</th></tr></thead><tbody><tr><td>Product</td></tr></tbody></table><div id="totals" class="invoice-financial-strip">Total 79.00</div></div></td></tr></tbody><tfoot><tr><td id="footer">Total</td></tr></tfoot></table></div></body></html>');
 const chrome=process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe';
 const profile=path.join(dir,'profile');
 const child=spawn(chrome,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
 const sleep=ms=>new Promise(r=>setTimeout(r,ms));
 let ws;
 try{
  const active=path.join(profile,'DevToolsActivePort');
  for(let i=0;i<100&&!fs.existsSync(active);i++)await sleep(100);
  const port=fs.readFileSync(active,'utf8').split(/\r?\n/)[0];
  const pages=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
  ws=new WebSocket(pages.find(p=>p.type==='page').webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});
  let id=0;const pending=new Map();
  ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.id&&pending.has(m.id)){const [resolve,reject]=pending.get(m.id);pending.delete(m.id);m.error?reject(Error(JSON.stringify(m.error))):resolve(m.result);}});
  const call=(method,params={})=>new Promise((resolve,reject)=>{const n=++id;pending.set(n,[resolve,reject]);ws.send(JSON.stringify({id:n,method,params}));});
  await call('Page.enable');await call('Page.navigate',{url:pathToFileURL(path.join(dir,'fixture.html')).href});
  for(let i=0;i<100;i++){const r=await call('Runtime.evaluate',{expression:"!!document.getElementById('totals')&&document.readyState==='complete'",returnByValue:true});if(r.result.value)break;await sleep(100);}
  for(const media of ['screen','print']){
   await call('Emulation.setEmulatedMedia',{media});
   const r=await call('Runtime.evaluate',{expression:"Object.fromEntries(['outer','inner','heading','totals','footer'].map(id=>{const s=getComputedStyle(document.getElementById(id));return [id,[s.backgroundColor,s.borderTopWidth,s.borderBottomWidth,s.borderTopColor,s.borderBottomColor,s.borderTopStyle,s.borderBottomStyle]]}))",returnByValue:true});
   const actual=r.result.value;console.log(media,JSON.stringify(actual));
   assert.equal(actual.outer[0],'rgb(220, 232, 242)');assert.equal(actual.inner[0],'rgb(255, 255, 255)');assert.equal(actual.heading[0],'rgb(193, 209, 227)');
   for(const id of ['totals','footer'])assert.deepEqual(actual[id].slice(1),['2px','2px','rgb(71, 85, 105)','rgb(71, 85, 105)','solid','solid']);
   console.log('REPORT_PALETTE_'+media.toUpperCase()+'_OK');
  }
  const pdf=await call('Page.printToPDF',{printBackground:true});assert.equal(Buffer.from(pdf.data,'base64').subarray(0,5).toString(),'%PDF-');console.log('REPORT_PALETTE_PDF_OK');
 }finally{ws?.close();child.kill();await sleep(500);}
}finally{fs.rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:300});}
