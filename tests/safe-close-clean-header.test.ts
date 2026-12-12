import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import 'fake-indexeddb/auto';
import {activeDraftStorage,flushAllActiveDraftSnapshots} from '../src/services/localActiveDrafts';
import {
 describeAppCloseSafety,inspectAppCloseSafety,installAppCloseSafetyBridge,publishAppCloseSyncState
} from '../src/utils/appCloseSafety';

const read=(path:string)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('a durable local cashier draft and an unsent PostgreSQL operation allow confirmed closing, not deletion',async()=>{
 const key='pos_active_full_draft:owner:'+crypto.randomUUID();
 const raw=JSON.stringify({timestamp:Date.now(),tableLines:[{quantity:3,unitPrice:10}]});
 activeDraftStorage.setItem(key,raw);
 publishAppCloseSyncState({pendingSync:3,conflictSync:1,archivedSync:1,hasUnsentChanges:true});
 const snapshot=await inspectAppCloseSafety();
 assert.equal(snapshot.mayClose,true,'pending server sync must not block a durable local close');
 assert.ok(snapshot.activeDrafts>=1);
 assert.equal(snapshot.pendingSync,3);
 assert.equal(snapshot.conflictSync,1);
 assert.equal(snapshot.archivedSync,1);
 assert.match(describeAppCloseSafety(snapshot),/ستبقى|ستظل/);
 assert.match(describeAppCloseSafety(snapshot),/مزامنة/);
 assert.match(describeAppCloseSafety(snapshot),/تحتاج إلى مراجعة يدوية/);
 assert.equal(activeDraftStorage.getItem(key),raw);
 await flushAllActiveDraftSnapshots();
 activeDraftStorage.removeItem(key);await flushAllActiveDraftSnapshots();
});

test('incomplete or failed local write blocks closing until it is genuinely safe',async()=>{
 const win=new EventTarget() as unknown as Window&{__lobnanGetCloseSafetySnapshot?:()=>Promise<unknown>};
 installAppCloseSafetyBridge(win);
 assert.equal(typeof win.__lobnanGetCloseSafetySnapshot,'function');
 const emit=(name:string,id:string)=>{
  const event=Object.assign(new Event(name),{detail:{writeId:id}});
  win.dispatchEvent(event);
 };
 emit('accounting_save_started','local-write-17');
 let s=await inspectAppCloseSafety();
 assert.equal(s.localWrites,1);
 assert.equal(s.mayClose,false);
 assert.match(describeAppCloseSafety(s),/لا يمكن الإغلاق بأمان/);
 emit('accounting_local_saved','local-write-17');
 s=await inspectAppCloseSafety();
 assert.equal(s.localWrites,0);
 assert.equal(s.mayClose,true);
 emit('accounting_save_started','failed-write-18');
 emit('accounting_save_error','failed-write-18');
 s=await inspectAppCloseSafety();
 assert.equal(s.failedLocalSave,true);
 assert.equal(s.mayClose,false);
});

test('logout is in Home menu and is never triggered by top close button',()=>{
 const navbar=read('src/components/Navbar.tsx');
 const mainMenu=navbar.slice(navbar.indexOf("id: 'control_panel_menu'"),navbar.indexOf("id: 'sales_menu'"));
 assert.match(mainMenu,/id: 'action_logout'/);
 assert.match(mainMenu,/label: 'تسجيل الخروج'/);
 assert.match(navbar,/if \(itemId === 'action_logout'\)/);
 assert.match(navbar,/handleExitApp\(\)/);
 const title=navbar.slice(navbar.indexOf('Tier 1: Classic Windows Desktop Title Bar'),
  navbar.indexOf('Tier 2: Classic Desktop MenuStrip'));
 assert.doesNotMatch(title,/onClick=\{handleExitApp\}/);
 assert.doesNotMatch(title,/>خروج<\/button>/);
 assert.match(title,/onClick=\{\(\)=>\{void handleBrowserClose\(\);\}\}/);
 assert.match(navbar,/window\.close\(\)/);
 assert.match(navbar,/window\.confirm\(describeAppCloseSafety\(snapshot\)\)/);
 assert.match(navbar,/window\.alert\(describeAppCloseSafety\(snapshot\)\)/);
 assert.match(navbar,/h-8 bg-gradient-to-l/);
 assert.match(navbar,/md:h-\[90px\]/);
 assert.doesNotMatch(title,/\[الفرع:|\[المستخدم:/);
 const bottom=read('src/components/DesktopStatusBar.tsx');
 assert.match(bottom,/title="الفرع النشط الحالي"/);
 assert.match(bottom,/المستخدم:/);
});

test('native maximize minimize and close route through a single guarded dialog for both button and Alt+F4',()=>{
 const main=read('electron/main.cjs');
 const buttons=read('src/components/DesktopWindowControls.tsx');
 const preload=read('electron/preload.cjs');
 assert.match(main,/async function confirmNativeAppClose\(window\)/);
 assert.match(main,/window\.webContents\.executeJavaScript\(/);
 assert.match(main,/__lobnanGetCloseSafetySnapshot/);
 assert.match(main,/if\(snapshot\.mayClose!==true\)/);
 assert.match(main,/nativeCloseConfirmed=true/);
 assert.match(main,/mainWindow\.on\('close',event=>\{/);
 assert.match(main,/event\.preventDefault\(\)/);
 assert.match(main,/void confirmNativeAppClose\(mainWindow\)/);
 assert.match(main,/updateHandoffActive\|\|nativeCloseConfirmed/);
 assert.match(main,/mainWindow\.webContents\.on\('will-prevent-unload'/);
 assert.match(main,/case 'minimize':window\.minimize\(\)/);
 assert.match(main,/window\.unmaximize\(\);else window\.maximize\(\)/);
 assert.match(main,/case 'close':\s*\/\/ The BrowserWindow close event/);
 assert.match(buttons,/action\('minimize'\)/);
 assert.match(buttons,/action\('toggle-maximize'\)/);
 assert.match(buttons,/action\('close'\)/);
 assert.match(buttons,/h-6 w-8/);
 assert.match(preload,/controlWindow:\(action\)=>ipcRenderer\.invoke\('lobnan:window-control',action\)/);
});

test('local drafts are flushed before close, and existing outbox persists and retries on reconnect',()=>{
 const drafts=read('src/services/localActiveDrafts.ts');
 const bridge=read('src/utils/appCloseSafety.ts');
 const startup=read('src/main.tsx');
 const outbox=read('src/sync-next/localDb.ts');
 const reconnect=read('src/sync-next/coordinator.ts');
 assert.match(drafts,/export async function flushAllActiveDraftSnapshots\(\)/);
 assert.match(drafts,/Promise\.allSettled\(checkpoints\)/);
 assert.match(bridge,/await flushAllActiveDraftSnapshots\(\)/);
 assert.match(bridge,/activeDraftFailed\(\)/);
 assert.match(bridge,/activeDraftNeedsAttention\(\)/);
 assert.match(startup,/installAppCloseSafetyBridge\(\)/);
 assert.match(startup,/initializeActiveDrafts\(\)/);
 assert.match(outbox,/async pending\(\): Promise<SyncCommand\[\]>/);
 assert.match(outbox,/indexedDB/);
 assert.match(reconnect,/releaseTransportBackoffAfterReconnect/);
 assert.doesNotMatch(bridge,/localStorage\.clear|indexedDB\.deleteDatabase|outbox\.delete|clearQueue/);
 assert.doesNotMatch(mainMenuCleanup(read('src/components/Navbar.tsx')),/localStorage\.clear/);
});
function mainMenuCleanup(navbar:string){return navbar.slice(navbar.indexOf("id: 'control_panel_menu'"),navbar.indexOf("id: 'sales_menu'"));}
