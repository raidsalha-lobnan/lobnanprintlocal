import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src=(path:string)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
test('desktop focus recovery is restricted to the foreground trusted renderer',()=>{
 const main=src('electron/main.cjs'),preload=src('electron/preload.cjs'),helper=src('src/utils/desktopKeyboardRecovery.ts');
 assert.match(main,/ipcMain.handle\('lobnan:restore-keyboard-focus',event=>\{\s*trusted\(event\)/);
 assert.match(main,/!mainWindow.isFocused\(\)\|\|mainWindow.isMinimized\(\)/);
 assert.match(preload,/restoreKeyboardFocus:\(\)=>ipcRenderer.invoke\('lobnan:restore-keyboard-focus'\)/);
 assert.match(helper,/try\{return originalConfirm\(message\);\}finally\{recover\(field,trigger\);\}/);
 assert.match(helper,/!document.hasFocus\(\)/);
 assert.match(helper,/modal.contains\(previous\)/);
 assert.match(src('src/main.tsx'),/installDesktopKeyboardRecovery\(\)/);
});
test('cashier overlays pause barcode and restore focus after close',()=>{
 const pos=src('src/components/PosView.tsx');
 assert.match(pos,/overlayWasOpenRef.current&&!cashierOverlayOpen/);
 assert.match(pos,/!selectedInvoiceForPrint && !cashierOverlayOpen/);
 assert.match(pos,/!isBarcodeHandMode \|\| isDailyInvoicesOpen \|\| newInvoiceConfirmation \|\| leaveTargetTab \|\| cashierOverlayOpen/);
});
test('hardware scanner cannot claim a delayed Enter or modified key',()=>{
 const scanner=src('src/utils/useBarcodeScanner.ts');
 assert.match(scanner,/e.ctrlKey\|\|e.altKey\|\|e.metaKey\|\|e.repeat/);
 assert.match(scanner,/barcode.length >= minChars && elapsed <= maxIntervalMs/);
 assert.match(scanner,/window.addEventListener\('blur',clearBuffer\)/);
});

test('all invoice load and clear paths request keyboard focus without changing invoice values',()=>{
 const pos=src('src/components/PosView.tsx');
 assert.match(pos,/setTableLines\(loadedLines\);\s*setDailyFocusRequest/);
 assert.match(pos,/setTableLines\(structuredClone\(held.lines\)\);\s*setDailyFocusRequest/);
 assert.match(pos,/setTableLines\(\[draftLine\]\);\s*setDailyFocusRequest/);
 assert.match(pos,/setActiveRowId\(newLineId\);\s*sidebarInteractionRef\.current=false;\s*setDailyFocusRequest/);
});

test('a new user gesture invalidates delayed native keyboard recovery',()=>{
 const helper=src('src/utils/desktopKeyboardRecovery.ts');
 assert.match(helper,/document\.addEventListener\('focusin',event=>\{\s*generation\+\+/);
 assert.match(helper,/document\.addEventListener\('pointerdown',event=>\{\s*generation\+\+/);
 assert.match(helper,/if\(!ok\|\|attempt!==generation\|\|!document\.hasFocus\(\)\)return/);
 assert.match(helper,/if\(!canFocus\(field\)\)return/);
});
