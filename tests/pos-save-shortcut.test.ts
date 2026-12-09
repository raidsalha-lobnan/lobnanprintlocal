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
 const save=handler.indexOf('const action = isCashierSaveShortcut');
 assert.ok(save>handler.indexOf('if (newInvoiceConfirmation || partyDialog || isQuickAddOpen || isDraftQueueOpen'));
 assert.ok(save>handler.indexOf('if (newInvoiceConfirmation ||'));
 assert.ok(save<handler.indexOf('const matchingBtn'));
 assert.match(handler,/if\(e.repeat \|\| posSaveUiInFlightRef.current \|\| heldOperationRef.current\)return;/);
 assert.match(handler,/if\(action==='save'\)void handleSaveInvoice\('none',true\)/);
});
test('save shortcut recognizes English and Arabic keyboard layouts without accepting Alt or plain S',()=>{
 const key=(value:string,code:string,ctrlKey:boolean,altKey=false)=>({key:value,code,ctrlKey,altKey,shiftKey:false,metaKey:false,defaultPrevented:true}) as KeyboardEvent;
 assert.equal(matchKeyboardShortcut(key('s','KeyS',true),'Ctrl+S'),true);
 assert.equal(matchKeyboardShortcut(key('س','KeyS',true),'Ctrl+S'),true);
 assert.equal(matchKeyboardShortcut(key('س','',true),'Ctrl+S'),true);
 assert.equal(matchKeyboardShortcut(key('s','KeyS',false),'Ctrl+S'),false);
 assert.equal(matchKeyboardShortcut(key('s','KeyS',true,true),'Ctrl+S'),false);
});

test('five fixed cashier shortcuts dispatch exact save and print modes',()=>{
 assert.match(source,/matchKeyboardShortcut\(e,'Ctrl\+D'\) \? 'print'/);
 assert.match(source,/matchKeyboardShortcut\(e,'Alt\+S'\) \? 'pay'/);
 assert.match(source,/matchKeyboardShortcut\(e,'Alt\+D'\) \? 'pay-print'/);
 assert.match(source,/action==='print'\)void handleSaveInvoice\('prompt',true\)/);
 assert.match(source,/action==='pay'\)handleQuickPayCash\('none'\)/);
 assert.match(source,/action==='pay-print'\)handleQuickPayCash\('thermal-direct'\)/);
 assert.match(source,/if\(!selectedInvoiceForPrint && pendingPrintFocusRef.current\)/);
 assert.match(source,/<PosLeaveDialog mode="new"/);
});

test('D printing shortcuts recognize both keyboard layouts and leave C available for copy',()=>{
 const key=(value:string,code:string,ctrlKey:boolean,altKey=false)=>({key:value,code,ctrlKey,altKey,shiftKey:false,metaKey:false,defaultPrevented:false}) as KeyboardEvent;
 for(const [value,code] of [['d','KeyD'],['ي','KeyD'],['ي','']]){
  assert.equal(matchKeyboardShortcut(key(value,code,true),'Ctrl+D'),true);
  assert.equal(matchKeyboardShortcut(key(value,code,false,true),'Alt+D'),true);
 }
 assert.equal(matchKeyboardShortcut(key('c','KeyC',true),'Ctrl+D'),false);
 assert.equal(matchKeyboardShortcut(key('c','KeyC',false,true),'Alt+D'),false);
 assert.equal(matchKeyboardShortcut(key('d','KeyD',true,true),'Ctrl+D'),false);
 const defaults=readFileSync(new URL('../src/types/posCustomizer.ts',import.meta.url),'utf8');
 assert.match(defaults,/save_and_print:'Ctrl\+D'/);
 assert.match(defaults,/pay_cash_and_print:'Alt\+D'/);
});

test('cashier labels stay clean while normalized shortcuts remain in hover tips',()=>{
 const renderer=readFileSync(new URL('../src/components/pos/PosCustomButtonRenderer.tsx',import.meta.url),'utf8');
 assert.match(renderer,/const button = normalizeCoreShortcut\(savedButton\)/);
 assert.match(renderer,/title=\{\`\$\{button\.subLabel \|\| button\.label\}/);
 assert.match(renderer,/button\.shortcut \?/);
 assert.doesNotMatch(renderer,/\{button\.shortcut && \(/);
 assert.match(source,/const newButtons = inputButtons\.map\(normalizeCoreShortcut\)/);
});
