'use strict';
const {app,BrowserWindow,Menu,shell,ipcMain,dialog,screen}=require('electron');
const fs=require('node:fs');
const {nativePdfOptions,assertPdf}=require('../local-server/pdf-render-policy.cjs');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const os=require('node:os');
const {randomUUID}=require('node:crypto');
const {spawn}=require('node:child_process');
const {selectPinnedStorage}=require('./storage.cjs');
const {openNativeStoreWorker}=require('./native-store-client.cjs');
const {startBackgroundSync}=require('./background-sync-client.cjs');
const {createRememberedLoginVault}=require('./remembered-login-vault.cjs');
const {createDesktopUpdateService}=require('./update-manager.cjs');
const {downloadDifferential}=require('./differential-update.cjs');
const {OwnerGoogleDesktopGrant}=require('./google-drive-owner-native.cjs');
const {OneDrivePersonalReader}=require('./onedrive-personal.cjs');
const {OneDriveLocalExcelSource}=require('./onedrive-local-excel.cjs');
const {ExcelDraftVault}=require('./excel-draft-vault.cjs');
const MS_PUBLIC_CLIENT_ID=require('./onedrive-ms-public-client.cjs');
const {requestPublicExcel}=require('./onedrive-public-share.cjs');
const {filterSyncApiRequestHeaders}=require('./sync-api-headers.cjs');
const GOOGLE_DESKTOP_PUBLIC_CLIENT_ID=require('./owner-google-public-client.cjs');

const API_ORIGIN=require('../config/serverLocation.cjs').apiOrigin;
const invoiceReader=require('./local-invoice-read.cjs').createInvoiceReader();
const MAX_API_BYTES=48*1024*1024;
// OAuth credentials and crypt keys remain on the designated server, not in this app.
const DRIVE_SERVER_HOST='DESKTOP-DFLR51F';
const DRIVE_RCLONE='D:\\LobnanData\\tools\\rclone\\rclone.exe';
const DRIVE_STATUS='D:\\LobnanData\\logs\\lobnan-drive-owner-status.txt';
function driveOwnerScript(){
 return app.isPackaged?path.join(process.resourcesPath,'drive-reconnect.ps1'):path.join(__dirname,'drive-reconnect.ps1');
}
function driveReconnectEnabled(){
 return process.platform==='win32'&&os.hostname().toUpperCase()===DRIVE_SERVER_HOST&&
  fs.existsSync(DRIVE_RCLONE)&&fs.existsSync(driveOwnerScript());
}
function driveReconnectStatus(){
 try{
  const line=fs.readFileSync(DRIVE_STATUS,'utf8').trim().split(/\r?\n/).at(-1)||'';
  const status=line.split(' | ').at(-1)||'';
  return /^[A-Z0-9_]{5,100}$/.test(status)?status:'NOT_STARTED';
 }catch{return 'NOT_STARTED';}
}
let mainWindow=null,storage=null,nativeDb=null,startupError=null,desktopUpdater=null,backgroundSync=null;
const headlessRequested=process.argv.includes('--lobnan-background-sync');
let openInterfaceRequested=!headlessRequested;
let nativeCloseConfirmed=false;
let nativeClosePromptOpen=false;

/**
 * Native close is always an app close, never a logout.
 * Consult the renderer's durable IndexedDB/SQLite write guard before offering
 * to exit. A pending PostgreSQL outbox is not an unsafe local write.
 */
async function confirmNativeAppClose(window){
 if(nativeClosePromptOpen||!window||window.isDestroyed())return false;
 nativeClosePromptOpen=true;
 try{
  let snapshot=null;
  try{
   snapshot=await Promise.race([
    window.webContents.executeJavaScript(
     'typeof window.__lobnanGetCloseSafetySnapshot==="function" ? window.__lobnanGetCloseSafetySnapshot() : null',
     true
    ),
    new Promise((_,reject)=>setTimeout(()=>reject(Error('CLOSE_PREFLIGHT_TIMEOUT')),7000))
   ]);
  }catch(error){
   console.warn('NATIVE_CLOSE_PREFLIGHT_UNAVAILABLE',String(error));
   await dialog.showMessageBox(window,{
    type:'warning',title:'تعذّر التحقق من الحفظ المحلي',
    message:'لا يمكن التحقق من اكتمال حفظ العمليات المحلية الآن.',
    detail:'لحماية الفواتير والمسودات، راجع حالة التخزين والحفظ ثم حاول إغلاق البرنامج مجددًا.',
    buttons:['العودة للبرنامج'],defaultId:0,noLink:true
   });
   return false;
  }
  if(!snapshot){
   // Login / early startup can have no accounting renderer yet, but the
   // preflight bridge is installed before React on the normal app screen.
   if(!window.webContents.isLoading()){
    await dialog.showMessageBox(window,{
     type:'warning',title:'التحقق من الحفظ',
     message:'التحقق من عمليات الحفظ غير متاح على هذه الشاشة.',
     detail:'أعد فتح الشاشة أو تحقق من سلامة تشغيل البرنامج قبل إغلاقه.',
     buttons:['العودة للبرنامج'],defaultId:0,noLink:true
    });return false;
   }
   return false;
  }
  if(snapshot.mayClose!==true){
   await dialog.showMessageBox(window,{
    type:'warning',title:'حفظ محلي غير مكتمل',
    message:'يوجد حفظ لم يكتمل أو خطأ تخزين محلي؛ أُلغي الإغلاق لحماية البيانات.',
    detail:'انتظر انتهاء الحفظ، أو عالج خطأ التخزين. العمليات التي لم تُحفَظ محليًا لا يمكن ضمان استعادتها.',
    buttons:['العودة للعمل'],defaultId:0,noLink:true
   });return false;
  }
  const pending=Math.max(0,Number(snapshot.pendingSync)||0);
  const conflict=Math.max(0,Number(snapshot.conflictSync)||0);
  const archived=Math.max(0,Number(snapshot.archivedSync)||0);
  const outbox=pending+conflict+archived;
  const detail=[
   outbox||snapshot.hasUnsentChanges
    ?'هناك عمليات محفوظة محليًا لم يؤكد السيرفر اعتمادها: '+pending+' معلقة، '+conflict+' متعارضة، '+archived+' للمراجعة.'
    :'العمليات المحفوظة محليًا لا تُحذف بسبب الإغلاق.',
   backgroundSync?.status().running
    ?'ستستمر المزامنة في الخلفية لجميع الحسابات المفعلة حتى بعد إغلاق النافذة عند توفر الاتصال بالخادم.'
    :'ستظل العمليات المحفوظة في تخزين هذا الجهاز. عند فتح البرنامج مجددًا والاتصال بنفس الحساب والخادم ستُستأنف محاولة مزامنة العمليات المعلقة.',
   'التعارضات أو العمليات المرفوضة قد تحتاج مراجعة يدوية.',
   Number(snapshot.activeDrafts)>0?'المسودات المحفوظة محليًا: '+snapshot.activeDrafts+'.':'',
   'احفظ أي مدخلات غير محفوظة في نماذج الفواتير أو السندات قبل المتابعة.'
  ].filter(Boolean).join('\n');
  const answer=await dialog.showMessageBox(window,{
   type:'question',title:'تأكيد إغلاق البرنامج',message:'هل تريد إغلاق برنامج الأيهم المحاسبي؟',
   detail,buttons:['إلغاء','إغلاق مع الاحتفاظ بالعمل المحلي'],defaultId:0,cancelId:0,noLink:true
  });
  if(answer.response!==1||window.isDestroyed())return false;
  nativeCloseConfirmed=true;
  window.close();
  return true;
 }finally{nativeClosePromptOpen=false;}
}

let customerDisplayWindow=null;
let customerDisplayTarget=null;
function availableCustomerDisplays(){
 const primaryId=screen.getPrimaryDisplay().id;
 return screen.getAllDisplays().map((d,index)=>({
  id:d.id===primaryId?'primary':'display-'+d.id,
  label:(d.id===primaryId?'الشاشة الرئيسية':'الشاشة '+(index+1))+' ('+d.bounds.width+'×'+d.bounds.height+')',
  primary:d.id===primaryId
 }));
}
function closeCustomerDisplay(){
 const previous=customerDisplayWindow;
 customerDisplayWindow=null;
 customerDisplayTarget=null;
 if(previous&&!previous.isDestroyed())previous.close();
}

let startupWindow=null, startupFinished=false;
let updateHandoffActive=false;
let updateHandoffQuitting=false;
const startupBegin=Date.now();
function startupMark(stage){
 const entry=new Date().toISOString()+' '+stage+' '+(Date.now()-startupBegin)+'ms\n';
 console.info('DESKTOP_STARTUP',entry.trim());
 try{
  if(storage?.profileDir)fs.appendFileSync(path.join(storage.profileDir,'startup-timing.log'),entry);
 }catch{}
}
function focusStartupOrMain(){
 const window=mainWindow&&!mainWindow.isDestroyed()?mainWindow:startupWindow;
 if(window&&!window.isDestroyed()){
  if(window.isMinimized())window.restore();
  window.show();window.focus();
 }
}

// Never run two desktop sessions on the same pinned SQLite profile. In
// particular, an update cannot begin while a second POS window stays open.
const ownsSingleInstance=app.requestSingleInstanceLock();
app.on('second-instance',(_event,argv)=>{
 if(argv?.includes('--lobnan-background-sync'))return;
 openInterfaceRequested=true;
 if(startupFinished&&!mainWindow&&!updateHandoffActive&&!startupError&&nativeDb)createWindow();
 else focusStartupOrMain();
});
// A duplicate click never opens or checks the shared database.
if(!ownsSingleInstance)app.quit();
if(ownsSingleInstance)try{
 storage=selectPinnedStorage();
 fs.mkdirSync(storage.profileDir,{recursive:true});
 // Chromium's IndexedDB, drafts, cache and service-worker state all reside
 // alongside the pinned SQLite database, never in the default C: profile.
 app.setPath('userData',storage.profileDir);
 const sessionDir=path.join(storage.root,'ChromiumSession');
 fs.mkdirSync(sessionDir,{recursive:true});
 app.setPath('sessionData',sessionDir);
 // Only the user-visible name changes. Keep package identity, installation
 // directory, AppUserModelID and pinned data/profile paths compatible.
 app.setName('برنامج الأيهم المحاسبي - مطبعة ومكتبة لبنان');
 if(process.platform==='win32')app.setAppUserModelId('com.lobnanprint.accounting.desktop');
 startupMark('storage-binding-ready');
}catch(error){
 startupError=error;
 console.error('DESKTOP_STORAGE_STARTUP_BLOCKED',String(error));
}

function trusted(event){
 const sender=event.senderFrame;
 if(!mainWindow||event.sender!==mainWindow.webContents||
  !sender||!sender.url.startsWith('file://'))
  throw Error('DESKTOP_UNTRUSTED_RENDERER');
}
const {savePdfToDownloads}=require('./pdf-download.cjs');
const reportPrintWindows=new Map();
function registerIpc(){
 let generatingReportPdf=false;
 const oneDrivePersonal=new OneDrivePersonalReader({
  dir:storage.profileDir,safeStorage:require('electron').safeStorage,
  applicationClientId:MS_PUBLIC_CLIENT_ID
 });
 const localOneDriveExcel=new OneDriveLocalExcelSource({dir:storage.profileDir});
 const excelDraftVault=new ExcelDraftVault({dir:storage.profileDir});
 ipcMain.handle('lobnan:customer-display-list',event=>{
  trusted(event);
  return availableCustomerDisplays();
 });
 ipcMain.handle('lobnan:customer-display-open',async(event,targetId,windowSize=null)=>{
  trusted(event);
  if(typeof targetId!=='string'||!/^primary$|^display-\d+$/.test(targetId))throw Error('CUSTOMER_DISPLAY_INVALID_TARGET');
  const choices=availableCustomerDisplays();
  if(!choices.some(c=>c.id===targetId))throw Error('CUSTOMER_DISPLAY_TARGET_DISCONNECTED');
  const display=targetId==='primary'?screen.getPrimaryDisplay():
   screen.getAllDisplays().find(d=>'display-'+d.id===targetId);
  if(!display)throw Error('CUSTOMER_DISPLAY_TARGET_UNAVAILABLE');
  closeCustomerDisplay();
  const isSecondary=display.id!==screen.getPrimaryDisplay().id;
  const bounds=display.bounds;
  // Auto mode fills the second screen. Presets/custom choose a window size
  // ON the selected display; never change the Windows monitor resolution.
  const configured=windowSize!==null && windowSize!==undefined;
  if(configured&&(
   typeof windowSize!=='object'||Array.isArray(windowSize)||
   !Number.isSafeInteger(windowSize.width)||!Number.isSafeInteger(windowSize.height)||
   windowSize.width<640||windowSize.width>3840||
   windowSize.height<360||windowSize.height>2160
  ))throw Error('CUSTOMER_DISPLAY_WINDOW_SIZE_INVALID');
  const width=configured?Math.min(bounds.width,windowSize.width):
   (isSecondary?bounds.width:Math.min(940,bounds.width));
  const height=configured?Math.min(bounds.height,windowSize.height):
   (isSecondary?bounds.height:Math.min(700,bounds.height));
  const fullScreen=!configured&&isSecondary;
  const win=new BrowserWindow({
   x:bounds.x+Math.max(0,Math.floor((bounds.width-width)/2)),
   y:bounds.y+Math.max(0,Math.floor((bounds.height-height)/2)),
   width,height,
   show:false,frame:false,fullscreen:fullScreen,
   autoHideMenuBar:true,backgroundColor:'#081326',
   title:'شاشة الزبون - مطبعة ومكتبة لبنان',
   webPreferences:{
    preload:path.join(__dirname,'customer-display-preload.cjs'),
    nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true
   }
  });
  customerDisplayWindow=win;
  customerDisplayTarget=targetId;
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  win.webContents.on('will-navigate',(e,url)=>{
   const expected=pathToFileURL(path.join(__dirname,'../dist/customer-display.html')).href;
   if(url.split(/[?#]/)[0]!==expected)e.preventDefault();
  });
  win.once('closed',()=>{
   if(customerDisplayWindow===win){
    customerDisplayWindow=null;
    customerDisplayTarget=null;
    if(mainWindow&&!mainWindow.isDestroyed())
      mainWindow.webContents.send('lobnan:customer-display-status',{open:false});
   }
  });
  try{
   await win.loadFile(path.join(__dirname,'../dist/customer-display.html'),{
    query:{session:'customer-display-'+randomUUID()}
   });
   if(win.isDestroyed())return {opened:false,displayId:targetId};
   win.showInactive();
   if(mainWindow&&!mainWindow.isDestroyed())mainWindow.focus();
   return {opened:true,displayId:targetId};
  }catch(error){
   closeCustomerDisplay();
   throw Error('CUSTOMER_DISPLAY_HTML_NOT_AVAILABLE: '+String(error));
  }
 });
 ipcMain.handle('lobnan:customer-display-close',event=>{
  trusted(event);closeCustomerDisplay();return true;
 });
 // The frameless customer-only renderer can request closing its own window;
 // do not grant it the main window's privileged IPC or other controls.
 ipcMain.on('lobnan:customer-display-request-close',event=>{
  const win=customerDisplayWindow;
  if(win&&!win.isDestroyed()&&event.sender===win.webContents)closeCustomerDisplay();
 });
 // This IPC takes only presentation data; never persist or alter accounts.
 ipcMain.handle('lobnan:customer-display-update',(event,snapshot)=>{
  trusted(event);
  const win=customerDisplayWindow;
  if(!win||win.isDestroyed()||win.webContents.isDestroyed())return false;
  if(snapshot?.type!=='lobnan-customer-display-snapshot'||!Array.isArray(snapshot?.items))
    throw Error('CUSTOMER_DISPLAY_INVALID_DATA');
  const money=n=>typeof n==='number'&&Number.isFinite(n)?Math.max(0,Math.min(1e12,n)):0;
  const sanitized={
   type:'lobnan-customer-display-snapshot',active:snapshot.active===true,
   amount:money(snapshot.amount),
   itemCount:money(snapshot.itemCount),pieceCount:money(snapshot.pieceCount),
   currency:typeof snapshot.currency==='string'?snapshot.currency.slice(0,12):'',
   items:snapshot.items.slice(0,60).map(line=>({
    name:typeof line?.name==='string'?line.name.slice(0,140):'',
    quantity:money(line?.quantity),price:money(line?.price),total:money(line?.total)
   }))
  };
  win.webContents.send('lobnan:customer-display-snapshot',sanitized);
  return true;
 });
 ipcMain.on('lobnan:customer-display-ready',event=>{
  if(customerDisplayWindow && !customerDisplayWindow.isDestroyed() &&
     event.sender===customerDisplayWindow.webContents &&
     mainWindow && !mainWindow.isDestroyed())
    mainWindow.webContents.send('lobnan:customer-display-status',{open:true,displayId:customerDisplayTarget});
 });
 // OS-encrypted per-device Google grant. No server refresh token is copied.
 const ownerDriveGrant=new OwnerGoogleDesktopGrant({
  clientId:GOOGLE_DESKTOP_PUBLIC_CLIENT_ID,
  openExternal:url=>shell.openExternal(url),
  safeStorage:require('electron').safeStorage,
  dir:storage.profileDir
 });
 ipcMain.handle('lobnan:google-owner-direct-capability',event=>{
  trusted(event);
  return {available:ownerDriveGrant.canProvision(),configured:ownerDriveGrant.available()};
 });
 ipcMain.handle('lobnan:google-owner-direct-token',async(event,interactive)=>{
  trusted(event);
  if(typeof interactive!=='boolean')throw Error('GOOGLE_OWNER_INTERACTIVE_FLAG_REQUIRED');
  if(!ownerDriveGrant.canProvision())
   throw Error('GOOGLE_OWNER_SECURE_STORAGE_UNAVAILABLE');
  if(interactive&&!ownerDriveGrant.available()){
   // One-time owner setup: select the Google Desktop OAuth JSON already
   // downloaded from the owner's Google Cloud project. The client secret
   // never enters the renderer, build artifacts, or the Git repository.
   const selection=await dialog.showOpenDialog(mainWindow,{
    title:'Google Drive - اختر ملف OAuth Desktop JSON',
    properties:['openFile'],filters:[{name:'Google OAuth Desktop JSON',extensions:['json']}]
   });
   if(selection.canceled||selection.filePaths.length!==1)return null;
   ownerDriveGrant.provisionFromFile(selection.filePaths[0]);
  }
  return ownerDriveGrant.authorize(interactive);
 });
 ipcMain.handle('lobnan:save-pdf-download',async(event,request)=>{
  trusted(event);
  if(typeof request?.filename!=='string'||!(request.bytes instanceof Uint8Array))throw Error('INVALID_PDF_SAVE_REQUEST');
  return savePdfToDownloads(app.getPath('downloads'),request.filename,Buffer.from(request.bytes));
 });
 // Open the *same PDF bytes* shown in report preview in the system PDF viewer.
 // Printing the original PDF avoids a second, divergent HTML pagination pass.
 ipcMain.handle('lobnan:open-pdf-for-print',async(event,request)=>{
  trusted(event);
  if(!(request?.bytes instanceof Uint8Array))throw Error('INVALID_PDF_PRINT_REQUEST');
  const pdf=Buffer.from(request.bytes);
  assertPdf(pdf,60_000_000);
  const dir=path.join(app.getPath('temp'),'lobnan-report-print');
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const filename=path.join(dir,'report-'+randomUUID()+'.pdf');
  fs.writeFileSync(filename,pdf,{flag:'wx',mode:0o600});
  const message=await shell.openPath(filename);
  if(message){fs.rmSync(filename,{force:true});throw Error('PDF_PRINT_VIEWER_UNAVAILABLE: '+message);}
  const cleanup=setTimeout(()=>fs.rm(filename,{force:true},()=>{}),60*60*1000);
  cleanup.unref();
  return true;
 });
 // Restore Chromium keyboard ownership only for the already active main window.
 // Never activate a background window or expose arbitrary window control.
 ipcMain.handle('lobnan:restore-keyboard-focus',event=>{
  trusted(event);
  if(!mainWindow.isFocused()||mainWindow.isMinimized()||mainWindow.webContents.isDestroyed())return false;
  mainWindow.webContents.focus();return true;
 });
 ipcMain.handle('lobnan:report-a4-preview',async event=>{
  trusted(event);
  if(generatingReportPdf)throw Error('REPORT_PREVIEW_BUSY');
  generatingReportPdf=true;
  try{
   const data=await mainWindow.webContents.printToPDF(nativePdfOptions());
   assertPdf(data,60_000_000);
   return new Uint8Array(data);
  }finally{generatingReportPdf=false;}
 });
 ipcMain.handle('lobnan:render-print-pdf',async(event,request)=>{
  trusted(event);
  if(generatingReportPdf)throw Error('REPORT_PREVIEW_BUSY');
  const name=request?.windowName;
  if(name!==undefined&&(typeof name!=='string'||!/^lobnan-print-[a-z0-9]+-[a-z0-9]+$/.test(name)))throw Error('INVALID_PRINT_WINDOW');
  const target=name?reportPrintWindows.get(name):mainWindow;
  if(!target||target.isDestroyed()||target.webContents.isDestroyed())throw Error('PRINT_WINDOW_UNAVAILABLE');
  generatingReportPdf=true;
  try{
   // Original DOM + @media print + named @page rules. No reconstruction.
   const data=await target.webContents.printToPDF(nativePdfOptions());
   assertPdf(data);
   return new Uint8Array(data);
  }finally{generatingReportPdf=false;}
 });
 ipcMain.handle('lobnan:window-state',event=>{
  trusted(event);
  return {maximized:mainWindow.isMaximized()};
 });
 ipcMain.handle('lobnan:window-control',async(event,action)=>{
  trusted(event);
  const window=mainWindow;
  if(process.platform!=='win32')return false;
  switch(action){
   case 'minimize':window.minimize();return true;
   case 'toggle-maximize':
    if(window.isFullScreen())window.setFullScreen(false);
    if(window.isMaximized())window.unmaximize();else window.maximize();
    return true;
   case 'close':
    // The BrowserWindow close event runs the same guarded confirmation as
    // Alt+F4 or the operating system's title-bar close button.
    window.close();return true;
   default:throw Error('INVALID_WINDOW_ACTION');
  }
 });

 // Only this server machine and a server-verified admin can open OAuth.
 let driveReconnectChild=null;
 ipcMain.handle('lobnan:drive-reconnect-capability',event=>{
  trusted(event);
  return {available:driveReconnectEnabled(),status:driveReconnectStatus(),running:!!driveReconnectChild};
 });
 ipcMain.handle('lobnan:drive-reconnect-start',async(event,token,email)=>{
  trusted(event);
  if(!driveReconnectEnabled())throw Error('DRIVE_SERVER_REQUIRED');
  if(driveReconnectChild)return {started:false,reason:'ALREADY_RUNNING'};
  if(typeof email!=='string'||email.length>254||
     !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))
    throw Error('GOOGLE_EMAIL_REQUIRED');
  const expectedEmail=email.trim().toLowerCase();
  if(typeof token!=='string'||token.length<16||token.length>4096||/[\r\n\x00]/.test(token))
   throw Error('DRIVE_ADMIN_SESSION_REQUIRED');
  let response;
  try{
   response=await fetch(API_ORIGIN+'/api/v1/drive/oauth/status',{
    headers:{authorization:'Bearer '+token,skip_zrok_interstitial:'true',accept:'application/json'},
    redirect:'error',signal:AbortSignal.timeout(12000)
   });
  }catch{throw Error('DRIVE_ADMIN_AUTH_UNAVAILABLE');}
  if(response.status!==200||!String(response.headers.get('content-type')||'').includes('application/json'))
   throw Error('DRIVE_ADMIN_PERMISSION_REQUIRED');
  const proof=await response.json().catch(()=>null);
  if(typeof proof?.connected!=='boolean'||typeof proof?.oauthReady!=='boolean')
   throw Error('DRIVE_ADMIN_PERMISSION_REQUIRED');
  const approval=await dialog.showMessageBox(mainWindow,{
   type:'question',title:'إعادة تفويض Google Drive',
   message:'فتح موافقة Google لحماية النسخ والمرفقات الأصلية؟',
   detail:'الحساب المطلوب: '+expectedEmail+'\nيرفض البرنامج تبديل الحساب إذا لم يمكن الوصول إلى النسخ القديمة. لا حاجة لتغيير كلمة المرور.',
   buttons:['إلغاء','فتح موافقة Google'],defaultId:0,cancelId:0,noLink:true
  });
  if(approval.response!==1)return {started:false,reason:'CANCELLED'};
  const child=spawn('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',driveOwnerScript(),'-ExpectedEmail',expectedEmail],{
   cwd:path.dirname(driveOwnerScript()),detached:true,stdio:'ignore',windowsHide:false
  });
  await new Promise((resolve,reject)=>{
   child.once('spawn',resolve);
   child.once('error',()=>reject(Error('DRIVE_CONSENT_WINDOW_UNAVAILABLE')));
  });
  driveReconnectChild=child;
  child.once('exit',()=>{if(driveReconnectChild===child)driveReconnectChild=null;});
  child.once('error',()=>{if(driveReconnectChild===child)driveReconnectChild=null;});
  child.unref();
  return {started:true,reason:'OWNER_GOOGLE_CONSENT_WINDOW_OPENED'};
 });
 ipcMain.handle('lobnan:display-menu',event=>{
  trusted(event);
  Menu.buildFromTemplate(displayMenuItems()).popup({window:mainWindow});
  return true;
 });
 // Drafts and import receipts are atomically saved together in the pinned
 // profile rather than relying on Chromium's 5MB LocalStorage quota.
 ipcMain.handle('lobnan:excel-drafts-load',event=>{
  trusted(event);return excelDraftVault.load();
 });
 ipcMain.handle('lobnan:excel-drafts-save',(event,request)=>{
  trusted(event);return excelDraftVault.save(request);
 });

 // Local OneDrive Windows sync: only a user-picked XLSX can be read;
 // no renderer-provided file paths, OS account credentials or arbitrary FS IPC.
 ipcMain.handle('lobnan:onedrive-local-state',event=>{
  trusted(event);return localOneDriveExcel.state();
 });
 ipcMain.handle('lobnan:onedrive-local-pick',async event=>{
  trusted(event);
  if(!mainWindow||mainWindow.isDestroyed())throw Error('DESKTOP_WINDOW_NOT_AVAILABLE');
  const picked=await dialog.showOpenDialog(mainWindow,{
   title:'اختر ملف Excel المتزامن من مجلد OneDrive في ويندوز',
   properties:['openFile'],filters:[{name:'Excel XLSX',extensions:['xlsx']}]
  });
  if(picked.canceled||picked.filePaths.length!==1)return null;
  return localOneDriveExcel.selectPathFromDialog(picked.filePaths[0]);
 });
 ipcMain.handle('lobnan:onedrive-local-read',async(event,options)=>{
  trusted(event);
  const knownHash=typeof options?.knownHash==='string'&&
   /^sha256:[a-f0-9]{64}$/.test(options.knownHash)?options.knownHash:'';
  return localOneDriveExcel.readSelected({knownHash});
 });
 ipcMain.handle('lobnan:onedrive-local-disconnect',event=>{
  trusted(event);return localOneDriveExcel.disconnect();
 });

 // Public, anonymous OneDrive .xlsx sharing-link reader. No credentials
 // or OneDrive write permissions; the endpoint accepts no arbitrary URLs.
 ipcMain.handle('lobnan:onedrive-public-excel',async(event,url)=>{
  trusted(event);
  return requestPublicExcel(url);
 });

 // OneDrive Personal: bounded read-only Microsoft Graph operations. OAuth
 // refresh tokens are encrypted on this Windows profile, never exposed to React.
 ipcMain.handle('lobnan:onedrive-personal-state',event=>{
  trusted(event);return oneDrivePersonal.state();
 });
 ipcMain.handle('lobnan:onedrive-personal-configure',(event,clientId)=>{
  trusted(event);return oneDrivePersonal.configure(clientId);
 });
 ipcMain.handle('lobnan:onedrive-personal-authorize',async event=>{
  trusted(event);
  const info=await oneDrivePersonal.startAuthorization();
  // The user must explicitly grant Files.Read in Microsoft's own sign-in UI.
  await shell.openExternal(info.verificationUri);
  return info;
 });
 ipcMain.handle('lobnan:onedrive-personal-poll',async event=>{
  trusted(event);return oneDrivePersonal.pollAuthorization();
 });
 ipcMain.handle('lobnan:onedrive-personal-files',async(event,search)=>{
  trusted(event);return oneDrivePersonal.listFiles(search);
 });
 ipcMain.handle('lobnan:onedrive-personal-select',async(event,itemId)=>{
  trusted(event);return oneDrivePersonal.selectFile(itemId);
 });
 ipcMain.handle('lobnan:onedrive-personal-read',async(event,options)=>{
  trusted(event);
  const knownEtag=typeof options?.knownEtag==='string'&&options.knownEtag.length<300?
   options.knownEtag:'';
  return oneDrivePersonal.readSelected({knownEtag,checkOnly:options?.checkOnly===true});
 });
 ipcMain.handle('lobnan:onedrive-personal-read-link',async(event,options)=>{
  trusted(event);
  // URL parsing, share-token normalization and the actual Microsoft Graph
  // request remain in the privileged process. Never expose OAuth tokens.
  const url=typeof options?.url==='string'&&options.url.length<=4096?options.url:'';
  const knownEtag=typeof options?.knownEtag==='string'&&
    /^sha256:[a-f0-9]{64}$/.test(options.knownEtag)?options.knownEtag:'';
  return oneDrivePersonal.readShareLink({url,knownEtag});
 });
 ipcMain.handle('lobnan:onedrive-personal-disconnect',event=>{
  trusted(event);return oneDrivePersonal.disconnect();
 });

 // DPAPI-protected local account vault: list exposes metadata only.
 const rememberedLogins=createRememberedLoginVault({db:nativeDb,safeStorage:require('electron').safeStorage,
  legacyFile:path.join(storage.profileDir,'remembered-login.bin')});
 ipcMain.handle('lobnan:remember-login',(event,credentials)=>{trusted(event);return rememberedLogins.remember(credentials);});
 ipcMain.handle('lobnan:list-remembered-logins',event=>{trusted(event);return rememberedLogins.list();});
 ipcMain.handle('lobnan:read-remembered-login',(event,identifier)=>{trusted(event);return rememberedLogins.read(identifier);});
 ipcMain.handle('lobnan:forget-login',(event,identifier)=>{trusted(event);return rememberedLogins.forget(identifier);});

 ipcMain.handle('lobnan:desktop-update-status',event=>{
  trusted(event);
  return desktopUpdater?.getStatus()||{phase:'disabled'};
 });
 ipcMain.handle('lobnan:desktop-update-check',event=>{
  trusted(event);
  return desktopUpdater?.checkNow()||{phase:'disabled'};
 });
 let restartRequested=false;
 ipcMain.handle('lobnan:desktop-update-restart',async event=>{
  trusted(event);
  const phase=desktopUpdater?.getStatus().phase;
  const version=desktopUpdater?.getStatus().version;
  if(restartRequested||!version||!['ready','install-error'].includes(phase))return false;
  const window=mainWindow;
  const recovery=phase==='install-error';
  restartRequested=true;
  try{
   const answer=await dialog.showMessageBox(window,{
    type:'question',title:recovery?'استرداد التحديث':'تحديث وإعادة تشغيل',
    message:recovery?'هل تريد تشغيل المثبّت الرسمي للإصدار '+version+'؟':'هل تريد تثبيت الإصدار '+version+' وإعادة فتح البرنامج تلقائيًا؟',
    detail:'احفظ الفاتورة أو السند الجاري قبل المتابعة. انتظر انتهاء التثبيت؛ لا تحتاج إلى فتح البرنامج بنفسك.',
    buttons:['إلغاء',recovery?'حفظت عملي — استرداد التحديث':'حفظت عملي — تحديث وإعادة تشغيل'],defaultId:0,cancelId:0,noLink:true
   });
   const current=desktopUpdater?.getStatus();
   if(answer.response!==1||!window||window.isDestroyed()||current?.phase!==phase||current.version!==version){
    restartRequested=false;return false;
   }
   // Do not use app.relaunch(): that starts the old binary and makes a
   // second startup responsible for installing the update.
   updateHandoffActive=true;
   const canceled=()=>{
    restartRequested=false;updateHandoffActive=false;
    window.removeListener('closed',closed);
   };
   const closed=async()=>{
    desktopUpdater.stop();
    try{
     startupMark('explicit-update-window-closed');
     await showStartupWindow('جارٍ تثبيت التحديث '+version+'، سيُفتح البرنامج تلقائيًا...');
     if(BrowserWindow.getAllWindows().some(w=>w!==startupWindow&&!w.isDestroyed()))
      throw Error('UPDATE_OTHER_WINDOWS_OPEN');
     const accepted=await desktopUpdater.applyOnNextLaunch({expectedVersion:version,interactive:recovery});
     if(!accepted)throw Error(desktopUpdater.getStatus().errorDetail||'UPDATE_HANDOFF_FAILED');
     startupMark('explicit-update-helper-ready');
     updateHandoffQuitting=true;
     dismissStartupWindow();
     app.quit();
    }catch(error){
     // The old session is already closed, but the installer did not take
     // ownership. Restore the working app instead of leaving no window.
     startupMark('explicit-update-handoff-failed');
     console.error('DESKTOP_UPDATE_HANDOFF_FAILED',String(error));
     updateHandoffQuitting=false;restartRequested=false;
     if(!mainWindow&&!nativeDb){
      updateHandoffActive=false;dismissStartupWindow();
      dialog.showErrorBox('تعذر التحديث',String(error));app.quit();return;
     }
     if(!mainWindow)createWindow();
     dismissStartupWindow();
     updateHandoffActive=false;
     dialog.showErrorBox('تعذر بدء التحديث','سيبقى الإصدار الحالي متاحًا.\n'+String(error));
     desktopUpdater.start();
    }
   };
   window.once('closed',closed);
   window.webContents.once('will-prevent-unload',canceled);
   setImmediate(()=>{if(!window.isDestroyed())window.close();else canceled();});
   return true;
  }catch(error){restartRequested=false;updateHandoffActive=false;throw error;}
 });
 ipcMain.handle('lobnan:storage-info',async event=>{
  trusted(event);
  if(!nativeDb||!await nativeDb.healthCheck())throw Error('DESKTOP_SQLITE_NOT_AVAILABLE');
  return {installed:true,pinned:true,persistent:true,root:storage.root,
   databasePath:storage.databaseFile};
 });
 ipcMain.handle('lobnan:read-offline-auth',(event,key)=>{trusted(event);if(!/^offline:[a-f0-9]{64}$/.test(key))throw Error('DESKTOP_INVALID_AUTH_KEY');return nativeDb.readAuth(key);});
 ipcMain.handle('lobnan:write-offline-auth',(event,key,value)=>{trusted(event);if(!/^offline:[a-f0-9]{64}$/.test(key))throw Error('DESKTOP_INVALID_AUTH_KEY');return nativeDb.writeAuth(key,value);});
 // Native background leases ensure the active renderer and the worker do
 // not concurrently submit/rewrite the same actor's durable commands.
 ipcMain.handle('lobnan:background-sync-acquire',(event,actor)=>{
  trusted(event);return backgroundSync?.status().running?backgroundSync.acquire(actor):null;
 });
 ipcMain.handle('lobnan:background-sync-drain',(event,lease)=>{
  trusted(event);return backgroundSync?.drain(lease);
 });
 ipcMain.handle('lobnan:background-sync-release',(event,lease)=>{
  trusted(event);return backgroundSync?.release(lease);
 });
 ipcMain.handle('lobnan:background-sync-outcomes',(event,lease,token)=>{
  trusted(event);return backgroundSync?backgroundSync.outcomes(lease,token):[];
 });
 ipcMain.handle('lobnan:background-sync-status',event=>{
  trusted(event);return backgroundSync?.status()||{running:false};
 });
 ipcMain.handle('lobnan:read-store-manifest',(event,name)=>{
  trusted(event);return nativeDb.readStoreManifest(name);
 });
 ipcMain.handle('lobnan:read-stores',(event,name)=>{
  trusted(event);return nativeDb.readStores(name);
 });
 ipcMain.handle('lobnan:write-stores',(event,name,rows)=>{
  trusted(event);return nativeDb.writeStores(name,rows);
 });
 ipcMain.handle('lobnan:read-pos-attempt',(event,key)=>{
  trusted(event);return nativeDb.readPosAttempt(key);
 });
 ipcMain.handle('lobnan:save-pos-attempt',(event,key,value)=>{
  trusted(event);return nativeDb.writePosAttempt(key,value);
 });
 ipcMain.handle('lobnan:delete-pos-attempt',(event,key)=>{
  trusted(event);return nativeDb.deletePosAttempt(key);
 });
 // The private API's strict CORS allowlist rejects file:// origins.
 // This narrow main-process gateway does not change the server's CORS policy.
 ipcMain.handle('lobnan:sync-api-fetch',async(event,request)=>{
  trusted(event);
  if(!request||typeof request.url!=='string')throw Error('DESKTOP_API_INVALID');
  const url=new URL(request.url);
  if(url.origin!==API_ORIGIN||!url.pathname.startsWith('/api/v1/'))
   throw Error('DESKTOP_API_ORIGIN_DENIED');
  const method=String(request.method||'GET').toUpperCase();
  if(!['GET','HEAD','POST','PUT','PATCH','DELETE'].includes(method))
   throw Error('DESKTOP_API_METHOD_DENIED');
  const headers=filterSyncApiRequestHeaders(request.headers,method,url.pathname);
  if(request.body!=null&&!(request.body instanceof Uint8Array))
   throw Error('DESKTOP_API_INVALID_BODY');
  if(request.body?.byteLength>MAX_API_BYTES)throw Error('DESKTOP_API_BODY_TOO_LARGE');
  if(method==='GET'&&url.pathname==='/api/v1/invoices/record'){
   const local=await invoiceReader.read(url,headers,MAX_API_BYTES);
   if(local)return local;
  }
  // Add the pinned installation ID only in native code after the renderer's
  // ordinary login submission. The returned posting grant never reaches JS.
  const nativeLogin=method==='POST'&&url.pathname==='/api/v1/auth/login';
  let outgoing=request.body;
  if(nativeLogin){
   const input=JSON.parse(Buffer.from(request.body||[]).toString('utf8'));
   if(!input||typeof input!=='object'||Array.isArray(input))throw Error('DESKTOP_API_INVALID_LOGIN');
   delete input.backgroundDeviceId;
   if(backgroundSync?.status().running)input.backgroundDeviceId=storage.id;
   outgoing=Buffer.from(JSON.stringify(input),'utf8');
  }
  let response,body;
  try{response=await fetch(url,{
   method,headers,body:['GET','HEAD'].includes(method)?undefined:outgoing,
   redirect:'error',signal:AbortSignal.timeout(60000)
  });
  invoiceReader.observe(response);
  body=new Uint8Array(await response.arrayBuffer());
  }catch(error){if(error instanceof TypeError||['AbortError','TimeoutError'].includes(error?.name))throw Error('DESKTOP_API_TRANSPORT_UNAVAILABLE');throw error;}
  if(body.byteLength>MAX_API_BYTES)throw Error('DESKTOP_API_RESPONSE_TOO_LARGE');
  if(nativeLogin&&response.ok){
   const reply=JSON.parse(Buffer.from(body).toString('utf8'));
   const grant=reply.backgroundGrant;
   delete reply.backgroundGrant;
   body=new Uint8Array(Buffer.from(JSON.stringify(reply),'utf8'));
   if(grant&&backgroundSync){
    try{await backgroundSync.remember(grant,reply.user?.id);}
    catch{console.warn('BACKGROUND_GRANT_ENROLLMENT_LOCAL_FAILED');}
   }
  }
  const responseHeaders={};
  for(const [key,value] of response.headers)
   if(['content-type','content-disposition','etag','cache-control'].includes(key.toLowerCase()))
    responseHeaders[key]=value;
  return {status:response.status,statusText:response.statusText,
   headers:responseHeaders,body};
 });
}
// Display preferences are device-local and never touch accounting data.
const {DISPLAY_BASE_ZOOM_FACTOR,DISPLAY_SCALE_VERSION,DISPLAY_ZOOM_PERCENTAGES,
 toPhysicalZoom,toDisplayedPercent,readSavedPhysicalZoom}=require('./display-scale.cjs');
function readDisplaySettings(){
 try{
  const v=JSON.parse(fs.readFileSync(path.join(storage.profileDir,'display-settings.json'),'utf8'));
  return {width:Math.max(800,Math.min(7680,Number(v.width)||1366)),
   height:Math.max(480,Math.min(4320,Number(v.height)||768)),
   zoom:readSavedPhysicalZoom(v),
   maximized:v.maximized===true};
 }catch{return {width:1366,height:768,zoom:DISPLAY_BASE_ZOOM_FACTOR,maximized:false};}
}
function saveDisplaySettings(){
 if(!mainWindow||mainWindow.isDestroyed())return;
 const [width,height]=mainWindow.getNormalBounds ? [mainWindow.getNormalBounds().width,mainWindow.getNormalBounds().height] : mainWindow.getSize();
 try{
  const file=path.join(storage.profileDir,'display-settings.json');
  fs.writeFileSync(file+'.tmp',JSON.stringify({width,height,zoom:mainWindow.webContents.getZoomFactor(),displayScaleVersion:DISPLAY_SCALE_VERSION,maximized:mainWindow.isMaximized()}));
  fs.renameSync(file+'.tmp',file);
 }catch(error){console.warn('DISPLAY_SETTINGS_SAVE_FAILED',String(error));}
}
function displayMenuItems(){
 const current=toDisplayedPercent(mainWindow.webContents.getZoomFactor());
 return [
  {label:'مقياس عرض عناصر البرنامج: '+current+'%',enabled:false},
  {type:'separator'},
  ...DISPLAY_ZOOM_PERCENTAGES.map(percent=>({
   label:percent+'%'+(percent===100?' — الحجم الطبيعي':''),
   type:'radio',checked:current===percent,click:()=>{
    if(!mainWindow||mainWindow.isDestroyed())return;
    mainWindow.webContents.setZoomFactor(toPhysicalZoom(percent));
    saveDisplaySettings();
   }
  })),
  {type:'separator'},
  {label:'استعادة العرض الافتراضي (100%)',click:()=>{
   if(!mainWindow||mainWindow.isDestroyed())return;
   mainWindow.webContents.setZoomFactor(DISPLAY_BASE_ZOOM_FACTOR);
   saveDisplaySettings();
  }}
 ];
}
function installDisplayMenu(){
 Menu.setApplicationMenu(null);
}
function showStartupWindow(message='جارٍ تجهيز البرنامج والتحقق من البيانات...'){
 if(process.platform!=='win32')return Promise.resolve();
 startupWindow=new BrowserWindow({
  width:420,height:176,center:true,frame:false,resizable:false,
  show:false,backgroundColor:'#f0f5ff',
  webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true}
 });
 const w=startupWindow;
 const html='<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><body style="background:#f0f5ff;color:#123985;font:16px Tahoma,Arial;display:grid;place-content:center;text-align:center;height:100vh;margin:0"><strong style="font-size:21px">برنامج الأيهم المحاسبي</strong><p>'+message.replace(/[<>&]/g,'')+'</p><small>مطبعة ومكتبة لبنان</small></body></html>';
 w.webContents.setWindowOpenHandler(()=>({action:'deny'}));
 w.webContents.on('will-navigate',event=>event.preventDefault());
 return new Promise(resolve=>{
  let done=false;
  const finish=()=>{
   if(done)return;done=true;
   if(!w.isDestroyed())w.show();
   setTimeout(resolve,60);
  };
  w.once('ready-to-show',finish);
  void w.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html)).catch(finish);
  setTimeout(finish,1000);
 });
}
function dismissStartupWindow(){
 const w=startupWindow;startupWindow=null;
 if(w&&!w.isDestroyed())w.close();
}
function createWindow(){
 nativeCloseConfirmed=false;
 const display=readDisplaySettings();
 const workArea=require('electron').screen.getPrimaryDisplay().workArea;
 mainWindow=new BrowserWindow({
  width:Math.min(display.width,workArea.width),height:Math.min(display.height,workArea.height),minWidth:Math.min(800,workArea.width),minHeight:Math.min(480,workArea.height),
  frame:process.platform!=='win32',
  title:'برنامج الأيهم المحاسبي - مطبعة ومكتبة لبنان',
  webPreferences:{
   preload:path.join(__dirname,'preload.cjs'),
   nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true
  }
 });
 installDisplayMenu();
 const publishWindowState=()=>{
  if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send('lobnan:window-state',{maximized:mainWindow.isMaximized()});
 };
 mainWindow.on('focus',()=>{
  const owner=mainWindow;
  setImmediate(()=>{
   if(owner&&!owner.isDestroyed()&&owner.isFocused()&&!owner.isMinimized()&&!owner.webContents.isDestroyed())owner.webContents.focus();
  });
 });
 mainWindow.on('maximize',publishWindowState);
 mainWindow.on('unmaximize',publishWindowState);
 mainWindow.webContents.on('did-finish-load',()=>mainWindow?.webContents.setZoomFactor(display.zoom));
 if(display.maximized)mainWindow.maximize();
 mainWindow.on('close',event=>{
  saveDisplaySettings();
  if(updateHandoffActive||nativeCloseConfirmed||!startupFinished)return;
  event.preventDefault();
  void confirmNativeAppClose(mainWindow).catch(error=>{
   console.error('NATIVE_CLOSE_GUARD_FAILED',String(error));
   if(mainWindow&&!mainWindow.isDestroyed())dialog.showErrorBox('تعذّر إغلاق البرنامج بأمان','راجع حالة الحفظ المحلي ثم حاول مجددًا.');
  });
 });
 mainWindow.webContents.on('will-prevent-unload',()=>{
  // The renderer may still veto closing for an in-flight save or unsaved form.
  nativeCloseConfirmed=false;
 });
 const file=path.join(__dirname,'../dist/index.html');
 void mainWindow.loadFile(file).catch(error=>{
  console.error('DESKTOP_PAGE_LOAD_FAILED',String(error));
  dialog.showErrorBox('تعذر تشغيل واجهة البرنامج',String(error));
 });
 mainWindow.webContents.setWindowOpenHandler(({url,frameName})=>{
  if(url==='about:blank'&&/^lobnan-print-[a-z0-9]+-[a-z0-9]+$/.test(frameName||'')){
   return {action:'allow',overrideBrowserWindowOptions:{
    width:1100,height:850,frame:true,autoHideMenuBar:true,
    title:'معاينة الطباعة - برنامج الأيهم المحاسبي',
    webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true}
   }};
  }
  if(/^https:\/\//i.test(url))void shell.openExternal(url);
  return {action:'deny'};
 });
 mainWindow.webContents.on('did-create-window',(child,details)=>{
  if(details.url==='about:blank'&&/^lobnan-print-[a-z0-9]+-[a-z0-9]+$/.test(details.frameName||'')){
   const name=details.frameName;reportPrintWindows.set(name,child);
   child.once('closed',()=>{
    if(reportPrintWindows.get(name)===child)reportPrintWindows.delete(name);
    const owner=mainWindow;
    setImmediate(()=>{if(owner&&!owner.isDestroyed()&&owner.isFocused()&&!owner.webContents.isDestroyed())owner.webContents.focus();});
   });
  }
  // Keep locally generated print windows isolated from external navigation.
  // All privileged IPC still checks the original main window sender.
  child.webContents.setWindowOpenHandler(()=>({action:'deny'}));
  child.webContents.on('will-navigate',(event,url)=>{
   if(url!=='about:blank')event.preventDefault();
  });
  child.webContents.on('will-redirect',event=>event.preventDefault());
 });
 mainWindow.webContents.on('will-navigate',(event,url)=>{
  // Navigation away from the pinned application bundle is not allowed.
  const expected='file://'+file.replace(/\\/g,'/');
  if(url.split(/[?#]/)[0]===expected)return;
  event.preventDefault();
  if(/^https:\/\//i.test(url))void shell.openExternal(url);
 });
 mainWindow.on('closed',()=>{closeCustomerDisplay();mainWindow=null;void backgroundSync?.releaseAll().catch(()=>{});});
}
app.whenReady().then(async()=>{
 if(!ownsSingleInstance){app.quit();return;}
 if(openInterfaceRequested)await showStartupWindow();
 startupMark('startup-window-ready');
 if(!startupError&&storage){
  try{nativeDb=await openNativeStoreWorker(storage.root,storage.id,app.isPackaged?path.join(process.resourcesPath,'app.asar.unpacked','electron','native-store-worker.cjs'):path.join(__dirname,'native-store-worker.cjs'));startupMark('sqlite-integrity-ready');}
  catch(error){startupError=error;console.error('DESKTOP_STORAGE_STARTUP_BLOCKED',String(error));}
 }
 if(startupError||!nativeDb||!storage){
  if(openInterfaceRequested)dialog.showErrorBox('قاعدة البيانات المحلية غير متاحة',
   'توقف البرنامج لحماية بياناتك. لم يتم إنشاء قاعدة بديلة أو تغيير القرص تلقائيًا.\n\n'+
   String(startupError));
  dismissStartupWindow();
  app.quit();
  return;
 }
 // The verified update can be installed ONLY here, on a fresh launch BEFORE
 // any invoice view, IndexedDB transaction or POS draft screen is opened.
 // Never force-close an active browser or desktop cashier session.
 desktopUpdater=createDesktopUpdateService({
  app,storage,getWindow:()=>mainWindow,differentialDownload:downloadDifferential,
  // Chromium's networking uses Windows system proxy settings. If it cannot
  // establish the request, try Node's separate transport without weakening TLS.
  fetchImpl:async(url,options)=>{
   // Node fetch implements manual redirects with readable Location headers.
   // Do not route validated installer redirects through Chromium's opaque responses.
   if(options?.redirect==='manual')return fetch(url,options);
   const headerDeadline=new AbortController();
   const timeout=setTimeout(()=>headerDeadline.abort(),20000);
   try{
    const signal=options?.signal?AbortSignal.any([options.signal,headerDeadline.signal]):headerDeadline.signal;
    return await require('electron').net.fetch(url,{...options,signal});
   }catch(error){
    if(options?.signal?.aborted)throw error;
    console.warn('DESKTOP_UPDATE_SWITCHING_TRANSPORT',String(error));
    return fetch(url,options);
   }finally{clearTimeout(timeout);}
  }
 });
 try{
  if(!process.argv.includes('--lobnan-update-return')&&await desktopUpdater.applyOnNextLaunch()){
   startupMark('verified-update-install-start');
   dismissStartupWindow();
   app.quit(); // The installer helper waits until the app process exits.
   return;
  }
 }catch(error){
  console.warn('DESKTOP_UPDATE_STARTUP_NONFATAL',String(error));
  // The installed accounting app always remains usable if updates fail.
 }
 startupMark('startup-update-check-complete');
 if(process.platform==='win32'){
  try{
   backgroundSync=await startBackgroundSync({db:nativeDb,safeStorage:require('electron').safeStorage,storage,origin:API_ORIGIN,
    workerScript:app.isPackaged?path.join(process.resourcesPath,'app.asar.unpacked','electron','background-sync-worker.cjs'):path.join(__dirname,'background-sync-worker.cjs')});
   if(backgroundSync&&app.isPackaged){
    // DPAPI is scoped to the Windows account. Start silently at Windows sign-in,
    // not under SYSTEM or an invented administrative database identity.
    app.setLoginItemSettings({openAtLogin:true,path:app.getPath('exe'),args:['--lobnan-background-sync']});
   }
  }catch{console.warn('BACKGROUND_SYNC_STARTUP_UNAVAILABLE');}
 }
 registerIpc();
 startupFinished=true;
 if(openInterfaceRequested){
  createWindow();
  const window=mainWindow;
  window.webContents.once('did-finish-load',()=>{
   startupMark('main-interface-loaded');
   dismissStartupWindow();
   if(!window.isDestroyed()){window.show();window.focus();}
  });
  window.webContents.once('did-fail-load',()=>dismissStartupWindow());
  window.once('closed',()=>dismissStartupWindow());
 }else if(!backgroundSync){app.quit();return;}
 desktopUpdater.start(); // Check and download only. NEVER install mid-session.
});
app.on('window-all-closed',()=>{
 if(process.platform!=='darwin'&&!updateHandoffActive&&!backgroundSync?.status().running)app.quit();
});
app.on('activate',()=>{if(startupFinished&&!updateHandoffActive&&!mainWindow&&!startupError&&nativeDb)createWindow();});
let closingNativeStore=false;
app.on('before-quit',event=>{
 if(updateHandoffActive&&!updateHandoffQuitting){event.preventDefault();return;}
 desktopUpdater?.stop();
 if(closingNativeStore){event.preventDefault();return;}
 if(nativeDb){
  event.preventDefault();closingNativeStore=true;
  const closing=nativeDb;nativeDb=null;
  const worker=backgroundSync;backgroundSync=null;
  void Promise.resolve(worker?.stop()).catch(()=>console.warn('BACKGROUND_SYNC_CLOSE_FAILED'))
   .then(()=>closing.close()).catch(error=>console.error('DESKTOP_SQLITE_CLOSE_FAILED',String(error)))
   .finally(()=>{closingNativeStore=false;app.quit();});
 }
});
