import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=(file:string)=>readFileSync(new URL(file,import.meta.url),'utf8');

test('cashier LED keeps its original saved position but never becomes draggable',()=>{
 const pos=source('../src/components/PosView.tsx');
 assert.ok(pos.includes('data-testid="pos-fixed-led-total"'));
 assert.ok(pos.includes("embedded?'relative h-full w-full min-h-[100px]"));
 assert.ok(pos.includes('data-testid="cashier-header-split"'));
 assert.ok(pos.includes('data-testid="cashier-header-fields"'));
 assert.ok(pos.includes('data-testid="pos-header-total-fill"'));
 const panel=source('../src/components/pos/PosCustomerPricePanel.tsx');
 assert.ok(pos.includes('<PosCustomerPricePanel amount={calculatedTotalAmount}'));
 assert.ok(panel.includes('data-testid="customer-display-under-price"'));
 assert.ok(panel.includes('<CustomerDisplayControl'));
 assert.ok(!panel.includes('openCustomerDisplay?:(options:'),
  'the price panel must not use a legacy Electron bridge');
 assert.ok(pos.includes('<DraggableDigitalDisplay embedded amount={calculatedTotalAmount} />'));
 assert.ok(pos.includes('!posLayoutConfig.showCustomerHeader && <DraggableDigitalDisplay amount={calculatedTotalAmount} />'));
 assert.ok(pos.includes('new ResizeObserver(update)'));
 assert.ok(pos.includes("localStorage.getItem('pos_digital_display_state')"));
 assert.ok(!pos.includes('className="fixed left-0 top-0'));
 assert.ok(pos.includes('context.measureText(formatted)'));
 assert.ok(pos.includes('setFontSize(cashierLedTextSize(amount,frame.width,frame.height,{'));
 assert.ok(pos.includes('fontFamily:ledFontFamily'));
 assert.ok(pos.includes('fontSize,'));
 assert.ok(!pos.includes('onMouseDown={handleMouseDown}'));
 assert.ok(!pos.includes("localStorage.setItem('pos_digital_display_state')"));
 assert.ok(pos.includes('<CustomerDisplayControl'));
});

test('integrated cashier price box displays only auto-fitted digits with no title or currency',()=>{
 const panel=source('../src/components/pos/PosCustomerPricePanel.tsx');
 const blackBox=panel.slice(panel.indexOf('data-testid="pos-price-box"'),
   panel.indexOf('data-testid="customer-display-under-price"'));
 assert.ok(blackBox.includes('data-testid="pos-price-total"'));
 assert.ok(!blackBox.includes('إجمالي الفاتورة'));
 assert.ok(!blackBox.includes('{currencyLabel}'));
 assert.ok(!blackBox.includes('truncate'));
 assert.ok(!blackBox.includes('text-[clamp('));
 assert.ok(panel.includes('fitPosPriceFontSize(width,height'));
 assert.ok(panel.includes('new ResizeObserver(fit)'));
 assert.ok(panel.includes('getBoundingClientRect()'));
 assert.ok(panel.includes('className="relative min-h-[90px]'));
 assert.ok(panel.includes('currency={currencyLabel}'),
  'currency must remain available to the separate customer screen');
});

test('customer screen settings are temporary, overlay the POS, and close after activation',()=>{
 const control=source('../src/components/pos/CustomerDisplayControl.tsx');
 assert.ok(control.includes('createPortal('));
 assert.ok(control.includes('data-testid="customer-display-setup-overlay"'));
 assert.ok(control.includes('fixed inset-0 z-[250]'));
 assert.ok(control.includes('role="dialog" aria-modal="true"'));
 assert.ok(control.includes('setConfigOpen(false)'));
 assert.ok(control.includes('if(event.key===\'Escape\''));
 assert.ok(control.includes('onClick={dismissSettings}'));
 assert.ok(control.includes('onClick={()=>void open()}'));
 assert.ok(control.includes('document.body)'));
 assert.ok(!control.includes('absolute left-0 top-full z-[90]'));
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
 // Retain the requested text sizes; reduce vertical whitespace, not fonts.
 assert.ok(page.includes('font-size:clamp(18px,2.55vw,35px)'));
 assert.ok(page.includes('padding:7px 20px'));
 assert.ok(page.includes('min-height:0;line-height:1.18'));
 assert.ok(page.includes('id="item-count"'));
 assert.ok(page.includes('id="piece-count"'));
 assert.ok(page.includes('id="close-screen"'));
 assert.ok(page.includes('if(desktop?.close)desktop.close();else window.close()'));
 assert.ok(page.includes('.summary{flex:0 0 auto;padding:9px'));
 assert.ok(!page.includes('min-height:29vh'));
 assert.ok(!page.includes('min-height:24vh'));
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
 assert.ok(main.includes('show:false,frame:false,fullscreen:fullScreen'));
 assert.ok(main.includes("ipcMain.on('lobnan:customer-display-request-close'"));
 assert.ok(source('../electron/customer-display-preload.cjs').includes("close:()=>ipcRenderer.send('lobnan:customer-display-request-close')"));
});
