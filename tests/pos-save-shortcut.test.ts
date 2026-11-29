import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {matchKeyboardShortcut} from '../src/utils/keyboardShortcuts';
const source=readFileSync(new URL('../src/components/PosView.tsx',import.meta.url),'utf8');
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
test('cashier handles Ctrl+S even after the browser Save Page action was prevented',()=>{
 const handler=source.slice(source.indexOf('  // Keyboard Shortcuts (Ctrl+S'),source.indexOf('  const isPhone ='));
 assert.match(html,/code === 'KeyS' \|\| key === 's' \|\| key === 'س'/);
 assert.match(handler,/const isCashierSaveShortcut = matchKeyboardShortcut\(e, 'Ctrl\+S'\)/);
 assert.match(handler,/e\.defaultPrevented && !isCashierSaveShortcut/);
 const save=handler.indexOf('if (isCashierSaveShortcut) {');
 assert.ok(save>handler.indexOf('if (partyDialog || isQuickAddOpen || isDraftQueueOpen)'));
 assert.ok(save>handler.indexOf('if (newInvoiceConfirmation)'));
 assert.ok(save<handler.indexOf('const matchingBtn'));
 assert.match(handler,/if \(!e\.repeat && !posSaveUiInFlightRef\.current\) void handleSaveInvoice\('none', true\)/);
});
test('save shortcut recognizes English and Arabic keyboard layouts without accepting Alt or plain S',()=>{
 const key=(value:string,code:string,ctrlKey:boolean,altKey=false)=>({key:value,code,ctrlKey,altKey,shiftKey:false,metaKey:false,defaultPrevented:true}) as KeyboardEvent;
 assert.equal(matchKeyboardShortcut(key('s','KeyS',true),'Ctrl+S'),true);
 assert.equal(matchKeyboardShortcut(key('س','KeyS',true),'Ctrl+S'),true);
 assert.equal(matchKeyboardShortcut(key('س','',true),'Ctrl+S'),true);
 assert.equal(matchKeyboardShortcut(key('s','KeyS',false),'Ctrl+S'),false);
 assert.equal(matchKeyboardShortcut(key('s','KeyS',true,true),'Ctrl+S'),false);
});
