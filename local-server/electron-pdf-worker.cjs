'use strict';
// Private, one-shot renderer. Never load an external URL or expose Node to document code.
const {app,BrowserWindow,session}=require('electron');
const fs=require('node:fs/promises');
const path=require('node:path');
const {fileURLToPath}=require('node:url');
const {realpathSync}=require('node:fs');
const {nativePdfOptions,assertPdf}=require('./pdf-render-policy.cjs');
const dir=process.argv[2];
const trusted=process.argv[3]==='trusted';
const ready=process.argv[4]==='ready';
if(!dir||process.versions.electron!=='44.0.0'||!process.versions.chrome?.startsWith('152.')){console.error('PDF_RUNTIME_VERSION_MISMATCH');app.exit(1);}
app.setPath('userData',path.join(dir,'profile'));
app.setPath('sessionData',path.join(dir,'profile'));
app.whenReady().then(async()=>{
 let win;
 try{
  const file=path.join(dir,'document.html');
  const isolated=session.fromPartition('pdf-isolated',{cache:false});
  isolated.setPermissionRequestHandler((_wc,_permission,cb)=>cb(false));
  isolated.setPermissionCheckHandler(()=>false);
  const normalize=value=>process.platform==='win32'?value.toLowerCase():value;
  const canonical=normalize(realpathSync(file));
  isolated.webRequest.onBeforeRequest((details,cb)=>{
   let exact=false;
   if(details.resourceType==='mainFrame'&&details.url.startsWith('file:'))try{exact=normalize(realpathSync(fileURLToPath(details.url)))===canonical;}catch{}
   cb({cancel:!exact&&!details.url.startsWith('data:')});
  });
  win=new BrowserWindow({show:false,webPreferences:{session:isolated,contextIsolation:true,sandbox:true,nodeIntegration:false,nodeIntegrationInWorker:false,webviewTag:false,webSecurity:true,javascript:trusted}});
  const wc=win.webContents;
  wc.setWindowOpenHandler(()=>({action:'deny'}));
  wc.on('will-navigate',(event)=>event.preventDefault());
  wc.on('will-redirect',(event)=>event.preventDefault());
  // Compute readiness under the same print media that will be exported.
  await win.loadURL('data:text/html;charset=utf-8,<!doctype html><html><body></body></html>');
  wc.debugger.attach('1.3');
  await wc.debugger.sendCommand('Emulation.setEmulatedMedia',{media:'print'});
  await win.loadFile(file);
  if(trusted){
   const ok=await wc.executeJavaScript("(async()=>{const end=Date.now()+12000;while("+JSON.stringify(ready)+"&&document.documentElement.dataset.printReady!=='true'&&Date.now()<end)await new Promise(r=>setTimeout(r,60));if("+JSON.stringify(ready)+"&&document.documentElement.dataset.printReady!=='true')return false;await Promise.race([document.fonts.ready,new Promise(r=>setTimeout(r,3000))]);const imgs=[...document.images].filter(i=>i.getClientRects().length);await Promise.race([Promise.all(imgs.map(i=>i.decode().catch(()=>{}))),new Promise(r=>setTimeout(r,5000))]);return imgs.every(i=>i.complete&&i.naturalWidth>0)})()");
   if(ok!==true)throw Error('PRINT_REPORT_RESOURCES_NOT_READY');
  }
  const pdf=assertPdf(await wc.printToPDF(nativePdfOptions()));
  await fs.writeFile(path.join(dir,'result.pdf'),pdf,{flag:'wx'});
  console.log('PDF_ENGINE '+JSON.stringify({electron:process.versions.electron,chromium:process.versions.chrome,bytes:pdf.length}));
  win.destroy();app.exit(0);
 }catch(e){console.error('PDF_ELECTRON_WORKER_FAILED',e?.message);win?.destroy();app.exit(1);}
}).catch(()=>app.exit(1));
