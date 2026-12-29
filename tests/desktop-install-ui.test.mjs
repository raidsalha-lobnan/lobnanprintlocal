import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=(path)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('display and installation actions live in one always-accessible Help dropdown, not the clipped toolbar',()=>{
  const navbar=read('src/components/Navbar.tsx');
  const help=read('src/components/HeaderHelpMenu.tsx');
  const title=navbar.split('{/* Left (in RTL): Classic Windows Window Controls')[1]
    ?.split('{/* Back Button */}')[0]||'';
  const nav=navbar.split('Tier 2: Classic Desktop MenuStrip')[1]
    ?.split('Tier 3: Classic Desktop ToolStrip')[0]||'';
  assert.match(title,/<div className="md:hidden"><HeaderHelpMenu \/><\/div>/);
  assert.match(nav,/<HeaderHelpMenu\s+placement="menu-bar"/);
  assert.match(nav,/onToggle=\{\(\)=>toggleDropdown\('help_menu'\)\}/);
  assert.match(title,/<DesktopStorageStatus \/>/);
  assert.match(title,/<DesktopUpdateStatus \/>/);
  assert.doesNotMatch(navbar,/<DesktopDownloadButton \/>|<PWAInstallButton \/>/);
  const thirdToolbar=navbar.split('Tier 3: Classic Desktop ToolStrip')[1]||'';
  assert.doesNotMatch(thirdToolbar,/<HeaderHelpMenu \/>|<DesktopDownloadButton \/>/);
  assert.match(help,/data-testid="header-help-menu"/);
  assert.match(help,/aria-label="مساعدة"/);
  assert.match(help,/aria-expanded=\{open\}/);
  assert.match(help,/aria-controls=\{panelId\}/);
  assert.match(help,/role="region"/);
  assert.match(help,/aria-hidden=\{!open\}/);
  assert.match(help,/<DesktopDownloadButton layout="help-menu"\/>/);
  assert.match(help,/<PWAInstallButton layout="help-menu"\/>/);
});

test('verified native installer link exists even if GitHub API is unavailable',()=>{
  const button=read('src/components/DesktopDownloadButton.tsx');
  assert.match(button,/VERIFIED_FALLBACK_WINDOWS_INSTALLER/);
  assert.match(button,/releases\/download\/desktop-v1\.1\.7\/LobnanPrint-Setup-1\.1\.7\.exe/);
  assert.match(button,/<a href=\{download\}/);
  assert.doesNotMatch(button,/if\(status==='ready'/);
});

test('browser install button remains operable with no install prompt',()=>{
  const source=read('src/components/PWAInstallButton.tsx');
  assert.match(source,/if\(!prompt\)\{setShowGuide\(true\);return;\}/);
  assert.match(source,/IndexedDB/);
  assert.match(source,/onClick=\{\(\)=>\{void install\(\);\}\}/);
});

test('installed desktop shows the SQLite file provided by native main process',()=>{
  const status=read('src/components/DesktopStorageStatus.tsx');
  assert.match(status,/bridge\.getStorageInfo\(\)/);
  assert.match(status,/info\.databasePath/);
  assert.match(status,/SQLite: متصلة/);
  const main=read('electron/main.cjs');
  assert.match(main,/lobnan:storage-info/);
  assert.match(main,/databasePath:storage\.databaseFile/);
  assert.match(main,/nativeDb\.healthCheck\(\)/);
  const native=read('electron/storage.cjs');
  assert.match(native,/healthCheck\(\)/);
  assert.match(native,/SELECT installation_id,schema_version FROM desktop_identity/);
});

test('installer choices are available even before PostgreSQL login',()=>{
  const login=read('src/components/LoginView.tsx');
  assert.match(login,/خيارات تثبيت البرنامج/);
  assert.match(login,/<DesktopDownloadButton \/>/);
  assert.match(login,/<PWAInstallButton \/>/);
  assert.match(login,/<DesktopStorageStatus \/>/);
});

test('Windows uses one custom title bar with real native window controls and safe close',()=>{
 const main=read('electron/main.cjs');
 const preload=read('electron/preload.cjs');
 const controls=read('src/components/DesktopWindowControls.tsx');
 const navbar=read('src/components/Navbar.tsx');
 const login=read('src/components/LoginView.tsx');
 assert.match(main,/frame:process\.platform!=='win32'/);
 assert.match(main,/case 'minimize':window\.minimize\(\)/);
 assert.match(main,/window\.unmaximize\(\);else window\.maximize\(\)/);
 assert.match(main,/window\.close\(\)/);
 assert.match(preload,/controlWindow:\(action\)=>ipcRenderer\.invoke\('lobnan:window-control',action\)/);
 assert.match(controls,/WebkitAppRegion:'drag'/);
 assert.match(controls,/action\('close'\)/);
 assert.match(navbar,/<DesktopWindowControls \/>/);
 assert.match(login,/<DesktopLoginTitleBar \/>/);
});

test('duplicate desktop launches do not open SQLite and startup reports progress',()=>{
 const main=read('electron/main.cjs');
 const updater=read('electron/update-manager.cjs');
 assert.match(main,/if\(!ownsSingleInstance\)app\.quit\(\);/);
 assert.match(main,/if\(ownsSingleInstance\)try\{/);
 // A normally launched second instance opens the UI of the existing
 // headless worker; an automatic startup duplicate is silent.
 const second=main.split("app.on('second-instance'")[1].split('// A duplicate click')[0];
 assert.match(second,/if\(argv\?\.includes\('--lobnan-background-sync'\)\)return;/);
 assert.match(second,/openInterfaceRequested=true/);
 assert.match(second,/startupFinished&&!mainWindow&&!updateHandoffActive&&!startupError&&nativeDb\)createWindow\(\)/);
 assert.match(second,/else focusStartupOrMain\(\)/);
 assert.doesNotMatch(second,/openNativeStoreWorker|selectPinnedStorage/);
 assert.ok(main.indexOf('await showStartupWindow()')<main.indexOf('nativeDb=await openNativeStoreWorker(storage.root,storage.id'));
 assert.match(main,/startupMark\('sqlite-integrity-ready'\)/);
 assert.match(main,/startupMark\('main-interface-loaded'\)/);
 const startup=updater.split('async function applyOnNextLaunch(')[1].split('function start()')[0];
 assert.ok(startup.indexOf('previous>=MAX_INSTALL_ATTEMPTS')<startup.indexOf('await checkStaged()'));
});

test('visible application branding changes without moving existing installation or storage',()=>{
 const main=read('electron/main.cjs');
 const pkg=JSON.parse(read('package.json'));
 assert.match(main,/app\.setName\('برنامج الأيهم المحاسبي - مطبعة ومكتبة لبنان'\)/);
 assert.match(main,/app\.setPath\('userData',storage\.profileDir\)/);
 assert.equal(pkg.name,'alnoor-accounting-desktop');
 assert.equal(pkg.build.appId,'com.lobnanprint.accounting.desktop');
 assert.equal(pkg.build.productName,'LobnanPrint');
});

test('only explicitly marked local print windows are allowed and report preview uses actual A4 PDF pages',()=>{
 const main=read('electron/main.cjs');
 const preload=read('electron/preload.cjs');
 assert.match(main,/url==='about:blank'&&\/\^lobnan-print-/);
 assert.match(main,/child\.webContents\.setWindowOpenHandler\(\(\)=>\(\{action:'deny'\}\)\)/);
 assert.equal((main.match(/printToPDF\(nativePdfOptions\(\)\)/g)||[]).length,2);
 assert.match(preload,/getReportA4Preview:\(\)=>ipcRenderer\.invoke\('lobnan:report-a4-preview'\)/);
 for(const file of ['customerPeriodReport','otherPartyPeriodReports','printReceiptRegister','printDetailedSalesInvoiceRegister']){
  assert.match(read('src/utils/'+file+'.ts'),/openReportPrintWindow\(\)/);
 }
 assert.match(read('src/components/ReportsView.tsx'),/ReportsExactPdfPreview/);
 assert.match(read('src/components/ReportsView.tsx'),/ReportsPreviewFirstStatement/);
 assert.doesNotMatch(read('src/components/ReportsView.tsx'),/<ReportA4PreviewButton /);
 assert.match(read('src/index.css'),/@page lobnanReportA4 \{ size: A4 portrait;/);
});

test('exact PDF preview waits for original report photos before generating pages',()=>{
 const preview=read('src/components/ReportsExactPdfPreview.tsx');
 const photo=read('src/components/StatementPrintPhoto.tsx');
 const readiness=read('src/utils/statementPrintReadiness.ts');
 assert.match(preview,/waitForStatementPrintPhotos\(\)/);
 assert.match(preview,/const blob=await renderReportSurfacePdf\(root\)/);
 assert.match(preview,/getDocument\(\{data:bytes\.slice\(\),useSystemFonts:true\}\)/);
 assert.match(preview,/pdfPage\.render\(\{canvasContext:offscreenCtx,canvas:offscreen,viewport\}\)/);
 assert.match(preview,/ctx\.drawImage\(offscreen,0,0\)/);
 assert.match(preview,/setRenderedPage\(page\)/);
 assert.match(preview,/visibility:renderedPage===page\?'visible':'hidden'/);
 assert.doesNotMatch(preview,/window\.print\(\)/);
 assert.match(photo,/new IntersectionObserver/);
 assert.match(photo,/addEventListener\(STATEMENT_PRINT_PREPARE_EVENT,start\)/);
 assert.match(readiness,/dispatchEvent\(new Event\(STATEMENT_PRINT_PREPARE_EVENT\)\)/);
 assert.match(read('src/components/ReportA4PreviewButton.tsx'),/await waitForStatementPrintPhotos\(\)/);
});

test('report preview, download and physical print share one PDF revision',()=>{
 const preview=read('src/components/ReportsExactPdfPreview.tsx');
 const view=read('src/components/ReportsView.tsx');
 const engine=read('src/utils/reportPdfEngine.ts');
 const main=read('electron/main.cjs');
 const css=read('src/index.css');
 assert.match(preview,/const bytes=new Uint8Array\(await blob\.arrayBuffer\(\)\)/);
 assert.match(preview,/getDocument\(\{data:bytes\.slice\(\),useSystemFonts:true\}\)/);
 assert.match(preview,/callbacksRef\.current\.onReady\(reportKey,bytes\)/);
 assert.match(view,/<PreviewRenderer reportKey=\{reportPreviewKey\}/);
 assert.match(view,/await downloadOriginalPdf\(await requestPdfFromCurrentPreview\(\),filename\)/);
 assert.match(view,/requestPdfFromCurrentPreview\(\)\.then\(openReportPdfForPrint\)/);
 assert.doesNotMatch(view,/<ReportsLivePreview /);
 assert.match(engine,/openPdfForPrint\(\{bytes:bytes\.slice\(\)\}\)/);
 assert.match(main,/lobnan:open-pdf-for-print/);
 assert.match(css,/@page lobnanReportA4 \{ size: A4 portrait; margin: 0 6mm 8mm; \}/);
 assert.match(css,/max-height: none !important/);
});
test('explicit desktop restart installs after safe close and never relaunches the old version first',()=>{
 const main=read('electron/main.cjs');
 const manager=read('electron/update-manager.cjs');
 const restart=main.split("ipcMain.handle('lobnan:desktop-update-restart'")[1].split("ipcMain.handle('lobnan:storage-info'")[0];
 assert.doesNotMatch(restart,/\bapp\.relaunch\(\);/);
 assert.match(restart,/window\.once\('closed',closed\)/);
 assert.match(restart,/window\.webContents\.once\('will-prevent-unload',canceled\)/);
 assert.match(restart,/applyOnNextLaunch\(\{expectedVersion:version,interactive:recovery\}\)/);
 assert.ok(restart.indexOf('updateHandoffActive=true')<restart.indexOf('window.close()'));
 assert.ok(restart.indexOf('if(!accepted)throw')<restart.indexOf('updateHandoffQuitting=true'));
 const close=main.split("app.on('window-all-closed'")[1].split("app.on('activate'")[0];
 assert.match(close,/if\(process\.platform!=='darwin'&&!updateHandoffActive&&!backgroundSync\?\.status\(\)\.running\)app\.quit\(\)/);
 // A true quit (including the explicit update handoff) stops the worker
 // before closing native SQLite and allowing the installer to proceed.
 const quit=main.split("app.on('before-quit'")[1];
 assert.match(quit,/if\(updateHandoffActive&&!updateHandoffQuitting\)\{event.preventDefault\(\);return;\}/);
 assert.ok(quit.indexOf('worker?.stop()')>=0);
 assert.ok(quit.indexOf('worker?.stop()')<quit.indexOf('closing.close()'));
 assert.ok(quit.indexOf('closing.close()')<quit.indexOf('app.quit()'));
 assert.match(main,/!process\.argv\.includes\('--lobnan-update-return'\)/);
 assert.match(manager,/options\.expectedVersion&&candidate\.version!==options\.expectedVersion/);
 assert.match(manager,/-ArgumentList @\("--lobnan-update-return"\)/);
});

test('Windows headless sync starts at operating-system sign-in without opening an accounting window',()=>{
 const main=read('electron/main.cjs');
 assert.match(main,/const headlessRequested=process.argv.includes\('--lobnan-background-sync'\)/);
 assert.match(main,/let openInterfaceRequested=!headlessRequested/);
 assert.match(main,/if\(openInterfaceRequested\)await showStartupWindow\(\)/);
 assert.match(main,/setLoginItemSettings\(\{openAtLogin:true,path:app.getPath\('exe'\),args:\['--lobnan-background-sync'\]\}\)/);
 assert.match(main,/registerIpc\(\);\s*startupFinished=true;\s*if\(openInterfaceRequested\)\{\s*createWindow\(\)/);
 assert.match(main,/mainWindow.on\('closed',\(\)=>\{[^\n]*backgroundSync\?\.releaseAll\(\)/);
});
