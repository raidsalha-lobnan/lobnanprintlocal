import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=(file:string)=>readFileSync(new URL(file,import.meta.url),'utf8');

test('the POS shows a fixed top-left LED and never restores draggable position',()=>{
 const pos=source('../src/components/PosView.tsx');
 assert.ok(pos.includes('data-testid="pos-fixed-led-total"'));
 assert.ok(pos.includes('className="fixed left-0 top-0'));
 assert.ok(!pos.includes("localStorage.getItem('pos_digital_display_state')"));
 assert.ok(pos.includes('<CustomerDisplayControl'));
});

test('the customer page contains no account actions, customer info, or external resources',()=>{
 const page=source('../public/customer-display.html');
 assert.match(page,/<span>الصنف<\/span>/);
 assert.match(page,/الكمية/);
 assert.match(page,/سعر الوحدة/);
 assert.match(page,/المجموع النهائي/);
 assert.ok(!page.includes('fetch('));
 assert.ok(!page.includes('localStorage'));
 assert.ok(!page.includes('document.write'));
 assert.ok(!page.includes('innerHTML'));
 assert.ok(!page.includes('<script src='));
});

test('the Windows child preload grants no accounting, auth, storage, or printer capability',()=>{
 const child=source('../electron/customer-display-preload.cjs');
 assert.ok(child.includes('customerDisplayBridge'));
 assert.ok(!child.includes('lobnan:read-stores'));
 assert.ok(!child.includes('lobnan:sync-api-fetch'));
 assert.ok(!child.includes('lobnan:save-pdf-download'));
 assert.ok(!child.includes('lobnan:read-offline-auth'));
 assert.ok(!child.includes('openExternal'));
});

test('the Windows controller enumerates native displays and allows closing on user request',()=>{
 const main=source('../electron/main.cjs');
 const preload=source('../electron/preload.cjs');
 assert.ok(main.includes('screen.getAllDisplays()'));
 assert.ok(main.includes("ipcMain.handle('lobnan:customer-display-open'"));
 assert.ok(main.includes("ipcMain.handle('lobnan:customer-display-close'"));
 assert.ok(main.includes("preload:path.join(__dirname,'customer-display-preload.cjs')"));
 assert.ok(preload.includes('listCustomerDisplays'));
 assert.ok(preload.includes('openCustomerDisplay'));
 assert.ok(preload.includes('closeCustomerDisplay'));
});
