import pdfPolicy from './pdf-render-policy.cjs';
const {serverPdfOptions,assertPdf}=pdfPolicy;
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// Accept only a bounded, inert document tree. No script, frames, links,
// credentials, local files or external network requests are needed.
const tags=new Set('html body main section article header footer aside div span p h1 h2 h3 h4 h5 h6 table thead tbody tfoot tr th td colgroup col br hr b bdi strong i em small label ul ol li dl dt dd figure figcaption address pre code sup sub input textarea select option img svg g path rect circle ellipse line polyline polygon text tspan defs clipPath linearGradient radialGradient stop use symbol title desc a form button'.split(' ').map(x=>x.toLowerCase()));
const voids=new Set(['img','input','br','hr','col']);
const svgNames={clippath:'clipPath',lineargradient:'linearGradient',radialgradient:'radialGradient'};
const attrs=/^(?:id|class|style|dir|lang|role|title|alt|width|height|colspan|rowspan|span|type|value|checked|selected|disabled|readonly|hidden|name|xmlns|viewbox|preserveaspectratio|x|y|x1|y1|x2|y2|cx|cy|r|rx|ry|d|points|fill|fill-rule|fill-opacity|stroke|stroke-width|stroke-linecap|stroke-linejoin|stroke-opacity|opacity|transform|clip-path|offset|stop-color|stop-opacity|gradientunits|gradienttransform|font-size|text-anchor|dominant-baseline|data-[a-z0-9_-]+|aria-[a-z0-9_-]+)$/i;
const esc=v=>String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
/**
 * The shared GitHub Windows runner can be heavily loaded just after
 * electron-builder finishes. Give only CDP's first Chrome handshake a
 * longer bounded startup budget in CI. Keep production's normal 15-second
 * failure detection and retain every real browser/PDF assertion.
 */
export function printCdpTimeoutMs(method,env=process.env){
 if(method==='Page.printToPDF')return 60000;
 if(method==='Runtime.evaluate')return 25000;
 if(method==='Target.getTargets'&&env.GITHUB_ACTIONS==='true')return 45000;
 return 15000;
}
const imageData=/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/=\r\n]+$/i;
export function buildInertPrintHtml(payload){
 if(!payload||typeof payload.css!=='string'||payload.css.length>5_000_000||/<\/style/i.test(payload.css))throw Error('PRINT_CSS_INVALID');
 let count=0;
 const render=(n,depth=0)=>{
  if(++count>150000||depth>100)throw Error('PRINT_TREE_LIMIT');
  if(typeof n==='string')return esc(n);
  if(!n||typeof n!=='object'||typeof n.tag!=='string'||!Array.isArray(n.children)||!n.attrs||typeof n.attrs!=='object')throw Error('PRINT_TREE_INVALID');
  const t=n.tag.toLowerCase();
  if(!tags.has(t))throw Error('PRINT_TAG_INVALID');
  const tag=svgNames[t]||t;
  const pairs=[];
  for(const [k,v] of Object.entries(n.attrs)){
   if(typeof v!=='string')throw Error('PRINT_ATTRIBUTE_INVALID');
   if(k.toLowerCase()==='src'){
    if(t!=='img'||!imageData.test(v))throw Error('PRINT_IMAGE_INVALID');
   }else if(k==='href'||k==='xlink:href'){
    if(t!=='use'||!/^#[\w:.-]+$/.test(v))throw Error('PRINT_REFERENCE_INVALID');
   }else if(!attrs.test(k))continue;
   if(v.length>32_000_000)throw Error('PRINT_ATTRIBUTE_LIMIT');
   pairs.push(' '+k+'="'+esc(v)+'"');
  }
  if(voids.has(t))return '<'+tag+pairs.join('')+'>';
  return '<'+tag+pairs.join('')+'>'+n.children.map(c=>render(c,depth+1)).join('')+'</'+tag+'>';
 };
 const tree=payload.tree;
 if(tree?.tag?.toLowerCase()!=='body')throw Error('PRINT_BODY_REQUIRED');
 const csp="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
 const h=payload.htmlAttrs||{};
 const htmlAttributes=['class','style','dir','lang'].map(k=>typeof h[k]==='string'?' '+k+'="'+esc(h[k].slice(0,100000))+'"':'').join('');
 return '<!doctype html><html'+htmlAttributes+'><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+csp+'"><style>'+payload.css+'</style></head>'+render(tree)+'</html>';
}
export async function renderPrintSurfacePdf(payload){
 return renderTrustedPrintHtml(buildInertPrintHtml(payload));
}
/** Same native Chromium printToPDF module as the Windows application. */
async function renderElectronPdf(html,{trustedScripts,waitForReady}){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'lobnan-native-pdf-'));
 let child;
 try{
  await fs.writeFile(path.join(dir,'document.html'),html,{flag:'wx'});
  // Do not pass database passwords, API tokens or application session credentials to the renderer.
  const env={};
  for(const [k,v] of Object.entries(process.env))if(/^(?:path|systemroot|windir|systemdrive|temp|tmp|userprofile|appdata|localappdata|homedrive|homepath|username|computername|comspec|programfiles(?:\(x86\))?|programdata|public|processor_architecture|number_of_processors|home|lang|lc_all|display|xdg_runtime_dir)$/i.test(k))env[k]=v;
  const worker=fileURLToPath(new URL('./electron-pdf-worker.cjs',import.meta.url));
  child=spawn(process.env.LOBNAN_PDF_ELECTRON_PATH,[worker,dir,trustedScripts?'trusted':'inert',waitForReady?'ready':'direct'],{env,windowsHide:true,stdio:['ignore','pipe','pipe']});
  await new Promise((resolve,reject)=>{
   let done=false;
   const finish=error=>{if(done)return;done=true;clearTimeout(timer);error?reject(error):resolve();};
   const timer=setTimeout(()=>{child.kill();finish(Error('PRINT_ELECTRON_TIMEOUT'));},90000);
   child.stdout.on('data',chunk=>{const line=String(chunk).trim();if(/^PDF_ENGINE \{/.test(line))console.info(line);});
   child.stderr.resume();
   child.once('error',()=>finish(Error('PRINT_ELECTRON_UNAVAILABLE')));
   child.once('exit',code=>finish(code===0?null:Error('PRINT_ELECTRON_FAILED')));
  });
  return assertPdf(await fs.readFile(path.join(dir,'result.pdf')));
 }finally{
  if(child&&child.exitCode===null){child.kill();await new Promise(resolve=>{const timer=setTimeout(resolve,3000);child.once('exit',()=>{clearTimeout(timer);resolve();});});}
  await fs.rm(dir,{recursive:true,force:true,maxRetries:5,retryDelay:300}).catch(()=>{});
 }
}
/** Shared PDF backend. Only internally generated HTML may enable scripts.
 * The configured native Chromium runtime never silently falls back to Chrome.
 */
export async function renderTrustedPrintHtml(html,{trustedScripts=false,waitForReady=false}={}){
 if(process.env.LOBNAN_PDF_ELECTRON_PATH)return renderElectronPdf(html,{trustedScripts,waitForReady});
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'lobnan-print-surface-'));
 let child;
 try{
  const chrome=process.env.LOBNAN_CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe';
  child=spawn(chrome,['--headless=new','--disable-gpu','--no-first-run','--no-default-browser-check','--disable-extensions','--disable-background-networking','--disable-component-update','--remote-debugging-pipe','--user-data-dir='+dir,'about:blank'],{windowsHide:true,stdio:['ignore','ignore','ignore','pipe','pipe']});
  const pending=new Map();let id=0,buffer='';
  let failure=null;
  const fail=err=>{failure=err;for(const p of pending.values()){clearTimeout(p.timer);p.reject(err);}pending.clear();};
  child.once('error',()=>fail(Error('PRINT_CHROME_UNAVAILABLE')));
  child.once('exit',()=>fail(Error('PRINT_CHROME_EXITED')));
  child.stdio[3].on('error',()=>fail(Error('PRINT_CHROME_PIPE_FAILED')));
  child.stdio[4].on('error',()=>fail(Error('PRINT_CHROME_PIPE_FAILED')));
  child.stdio[4].setEncoding('utf8');
  child.stdio[4].on('data',chunk=>{
   buffer+=chunk;
   let boundary;
   while((boundary=buffer.indexOf('\0'))!==-1){
    const raw=buffer.slice(0,boundary);buffer=buffer.slice(boundary+1);
    let msg;try{msg=JSON.parse(raw);}catch{continue;}
    const p=pending.get(msg.id);
    if(p){pending.delete(msg.id);clearTimeout(p.timer);msg.error?p.reject(Error('PRINT_CDP_'+p.method)):p.resolve(msg.result);}
   }
  });
  const send=(method,params={},sessionId)=>{
   if(failure)return Promise.reject(failure);
   return new Promise((resolve,reject)=>{
    const key=++id;
    const timer=setTimeout(()=>{pending.delete(key);reject(Error('PRINT_CDP_TIMEOUT_'+method));},printCdpTimeoutMs(method));
    pending.set(key,{resolve,reject,timer,method});
    child.stdio[3].write(JSON.stringify({id:key,method,params,...(sessionId?{sessionId}:{})})+'\0');
   });
  };
  const {targetInfos}=await send('Target.getTargets');
  const target=targetInfos.find(t=>t.type==='page');
  if(!target)throw Error('PRINT_CHROME_TARGET_MISSING');
  const {sessionId}=await send('Target.attachToTarget',{targetId:target.targetId,flatten:true});
  const call=(method,params)=>send(method,params,sessionId);
  await call('Page.enable',{});
  await call('Network.enable',{});
  await call('Network.setBlockedURLs',{urls:['http://*','https://*','file://*','ftp://*','ws://*','wss://*']});
  await call('Emulation.setScriptExecutionDisabled',{value:!trustedScripts});
  await call('Emulation.setEmulatedMedia',{media:'print'});
  const {frameTree}=await call('Page.getFrameTree',{});
  await call('Page.setDocumentContent',{frameId:frameTree.frame.id,html});
  if(trustedScripts){
   const readiness=await call('Runtime.evaluate',{
    expression:"(async()=>{const deadline=Date.now()+12000;while("+JSON.stringify(waitForReady)+"&&document.documentElement.dataset.printReady!=='true'&&Date.now()<deadline)await new Promise(r=>setTimeout(r,60));if("+JSON.stringify(waitForReady)+"&&document.documentElement.dataset.printReady!=='true')return false;await Promise.race([document.fonts.ready,new Promise(r=>setTimeout(r,3000))]);const images=[...document.images].filter(i=>i.getClientRects().length);await Promise.race([Promise.all(images.map(i=>i.decode().catch(()=>{}))),new Promise(r=>setTimeout(r,5000))]);return images.every(i=>i.complete&&i.naturalWidth>0)})()",
    awaitPromise:true,returnByValue:true
   });
   if(readiness.exceptionDetails||readiness.result?.value!==true)throw Error('PRINT_REPORT_RESOURCES_NOT_READY');
  }
  // Original Chromium print path: no gallery recompression or DOM image replacement.
  const result=await call('Page.printToPDF',serverPdfOptions());
  const pdf=Buffer.from(result.data||'','base64');
  return assertPdf(pdf);
 }finally{
  if(child&&child.exitCode===null){child.kill();await new Promise(resolve=>{const timer=setTimeout(resolve,3000);child.once('exit',()=>{clearTimeout(timer);resolve();});});}
  await fs.rm(dir,{recursive:true,force:true,maxRetries:3,retryDelay:200}).catch(()=>{});
 }
}
