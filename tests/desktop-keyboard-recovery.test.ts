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

import {installDesktopKeyboardRecovery} from '../src/utils/desktopKeyboardRecovery';
test('cash balance notices pause shortcuts and return through the cashier lifecycle',()=>{
 const pos=src('src/components/PosView.tsx');
 assert.equal(pos.match(/setCashCustomerNotice\(true\)/g)?.length,2);
 assert.match(pos,/cashierOverlayOpen=Boolean\(cashCustomerNotice \|\|/);
 assert.match(pos,/setCashCustomerNotice\(false\);\s*restoreCashierAfterDialog\(\)/);
 const dialog=src('src/components/pos/CashCustomerNotice.tsx');
 assert.match(dialog,/dialog.showModal\(\)/);
 assert.match(dialog,/onCancel=.*onDismiss/);
 assert.match(dialog,/type="button" onClick=\{onDismiss\}/);
});
test('foreground retry handles delayed native ownership and cancels after another gesture',async()=>{
 const env=globalThis as any;
 const keys=['electronAPI','document','window','HTMLElement','requestAnimationFrame'];
 const saved=keys.map(k=>Object.getOwnPropertyDescriptor(env,k));
 const listeners:Record<string,Function>={};
 const pending:Function[]=[];
 let attempts=0,restored=0,modal=false;
 class Field{
  isConnected=true;
  matches(selector:string){return selector.startsWith('input');}
  getClientRects(){return [1];}
  closest(){return null;}
  focus(){restored++;env.document.activeElement=this;}
 }
 const field=new Field();
 try{
  env.HTMLElement=Field;
  env.document={activeElement:field,body:{},hasFocus:()=>true,
   querySelectorAll:()=>modal?[{contains:()=>false,getClientRects:()=>[1]}]:[],
   addEventListener:(name:string,fn:Function)=>{listeners[name]=fn;}};
  const dismiss=()=>{env.document.activeElement=env.document.body;};
  env.window={alert:dismiss,confirm:()=>{dismiss();return false;},prompt:()=>{dismiss();return 'abc';},
   setTimeout:(cb:Function)=>pending.push(cb),addEventListener:()=>{}};
  env.requestAnimationFrame=(cb:Function)=>pending.push(cb);
  env.electronAPI={isElectron:true,restoreKeyboardFocus:async()=>++attempts>1};
  installDesktopKeyboardRecovery();
  env.window.alert('message');
  pending.shift()!();await Promise.resolve();
  assert.equal(restored,0);
  pending.shift()!();await Promise.resolve();
  assert.equal(restored,1);
  assert.equal(env.window.confirm('cancel'),false);
  listeners.pointerdown({target:null});
  pending.shift()!();await Promise.resolve();
  assert.equal(attempts,2);
  modal=true;env.document.activeElement=field;
  assert.equal(env.window.prompt('name'),'abc');
  pending.shift()!();await Promise.resolve();
  assert.equal(restored,1);
 }finally{
  keys.forEach((k,i)=>{if(saved[i])Object.defineProperty(env,k,saved[i]!);else delete env[k];});
 }
});
