import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {getCustomerDisplayWindowSize,CUSTOMER_DISPLAY_RESOLUTIONS} from '../src/components/pos/CustomerDisplayControl';
const read=(path:string)=>readFileSync(new URL(path,import.meta.url),'utf8');

test('customer display settings are transient portal overlay, not inline rows',()=>{
 const code=read('../src/components/pos/CustomerDisplayControl.tsx');
 assert.ok(code.includes('setConfigOpen(previous=>!previous)'));
 assert.ok(code.includes('configOpen&&!opened&&createPortal('));
 assert.ok(code.includes('data-testid="customer-display-setup-overlay"'));
 assert.ok(code.includes('fixed inset-0 z-[250]'));
 assert.ok(code.includes('role="dialog" aria-modal="true"'));
 assert.ok(code.includes('onClick={dismissSettings}'));
 assert.ok(code.includes("event.key==='Escape'"));
 assert.ok(code.includes('document.body)'));
 assert.ok(code.includes('setOpened(true);setConfigOpen(false)'));
 assert.ok(!code.includes('absolute left-0 top-full z-[90]'));
});
test('customer display resolutions include native, common and custom formats',()=>{
 assert.ok(CUSTOMER_DISPLAY_RESOLUTIONS.some(v=>v.id==='auto'));
 assert.ok(CUSTOMER_DISPLAY_RESOLUTIONS.some(v=>v.id==='1280x720'));
 assert.ok(CUSTOMER_DISPLAY_RESOLUTIONS.some(v=>v.id==='1920x1080'));
 assert.ok(CUSTOMER_DISPLAY_RESOLUTIONS.some(v=>v.id==='custom'));
 assert.equal(getCustomerDisplayWindowSize('auto',900,500),null);
 assert.deepEqual(getCustomerDisplayWindowSize('1920x1080',1,1),{width:1920,height:1080});
 assert.deepEqual(getCustomerDisplayWindowSize('custom',1200,800),{width:1200,height:800});
 assert.deepEqual(getCustomerDisplayWindowSize('custom',200,100),{width:640,height:360});
 assert.deepEqual(getCustomerDisplayWindowSize('custom',9999,9999),{width:3840,height:2160});
});
test('cashier price fills its header space with a single current customer-screen controller',()=>{
 const pos=read('../src/components/PosView.tsx');
 const panel=read('../src/components/pos/PosCustomerPricePanel.tsx');
 assert.match(pos,/data-testid="cashier-header-split"/);
 assert.match(pos,/data-testid="cashier-header-fields"/);
 assert.match(pos,/data-testid="pos-header-total-fill"/);
 assert.match(pos,/<PosCustomerPricePanel amount=\{calculatedTotalAmount\}/);
 assert.match(pos,/<DraggableDigitalDisplay embedded amount=\{calculatedTotalAmount\}/);
 assert.match(pos,/!posLayoutConfig\.showCustomerHeader && <DraggableDigitalDisplay/);
 assert.ok(pos.indexOf('data-testid="cashier-header-split"')<
  pos.indexOf('data-testid="pos-header-total-fill"'));
 assert.ok(!pos.includes('data-testid="customer-display-below-toolbar"'),
  'avoid mounting two independent customer-screen controllers');
 assert.ok(panel.includes('data-testid="customer-display-under-price"'));
 assert.ok(panel.includes('<CustomerDisplayControl'));
 assert.ok(panel.includes("from './CustomerDisplayControl'"));
 assert.ok(!panel.includes('nativeBridge'));
 assert.ok(!panel.includes('window.open('));
});

test('desktop display size is constrained to physical display bounds',()=>{
 const code=read('../electron/main.cjs');
 assert.match(code,/customer-display-open',async\(event,targetId,windowSize=null\)/);
 assert.match(code,/CUSTOMER_DISPLAY_WINDOW_SIZE_INVALID/);
 assert.match(code,/Math\.min\(bounds\.width,windowSize\.width\)/);
 assert.match(code,/Math\.min\(bounds\.height,windowSize\.height\)/);
 assert.match(code,/fullScreen=!configured&&isSecondary/);
 assert.ok(!code.includes('setDisplayMode('));
});
test('browser update button can be requested from any screen and applies safely',()=>{
 const app=read('../src/App.tsx');
 assert.ok(app.includes('setBuildUpdateRequested(true)'));
 assert.ok(app.includes('if(buildUpdateRequested && availableBuildVersion && mayApplyBuildUpdate)'));
 assert.ok(app.includes('window.setTimeout(reloadOnce,3500)'));
 assert.ok(app.includes('localWriteCount===0 && !isPrintModalActive'));
 assert.ok(!app.includes('disabled={!mayApplyBuildUpdate}'));
});
