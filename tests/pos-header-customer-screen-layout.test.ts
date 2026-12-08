import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {getCustomerDisplayWindowSize,CUSTOMER_DISPLAY_RESOLUTIONS} from '../src/components/pos/CustomerDisplayControl';
const read=(path:string)=>readFileSync(new URL(path,import.meta.url),'utf8');

test('customer screen opens a size selector only after pressing the activation button',()=>{
 const code=read('../src/components/pos/CustomerDisplayControl.tsx');
 assert.ok(code.includes('aria-label="تفعيل شاشة الزبون"')||
  code.includes("'تفعيل شاشة الزبون'"));
 assert.match(code,/configOpen&&!opened/);
 assert.match(code,/setConfigOpen\(previous=>!previous\)/);
 assert.match(code,/إعداد شاشة الزبون/);
 assert.match(code,/تفعيل العرض الآن/);
 assert.match(code,/الدقة \/ مقاس نافذة العرض/);
 assert.match(code,/أين تظهر؟/);
 assert.ok(!code.includes('!opened&&(\n        <>'));
});
test('screen presets include monitor native, HD, FHD and custom inputs',()=>{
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
test('real cashier price panel stretches to the full header, never overlays invoice fields',()=>{
 const pos=read('../src/components/PosView.tsx');
 assert.match(pos,/data-testid="cashier-header-split"/);
 assert.match(pos,/data-testid="cashier-header-fields"/);
 assert.match(pos,/data-testid="pos-header-total-fill"/);
 assert.match(pos,/data-testid="customer-display-below-toolbar"/);
 assert.match(pos,/<DraggableDigitalDisplay embedded amount=\{calculatedTotalAmount\}/);
 assert.match(pos,/!posLayoutConfig\.showCustomerHeader && <DraggableDigitalDisplay/);
 assert.ok(pos.indexOf('data-testid="cashier-header-split"')<
  pos.indexOf('data-testid="customer-display-below-toolbar"'));
 assert.ok(pos.indexOf('data-testid="customer-display-below-toolbar"')<
  pos.indexOf('data-testid="pos-header-total-fill"'));
});
test('desktop resizing stays inside selected display bounds and never alters monitor resolution',()=>{
 const code=read('../electron/main.cjs');
 assert.match(code,/customer-display-open',async\(event,targetId,windowSize=null\)/);
 assert.match(code,/CUSTOMER_DISPLAY_WINDOW_SIZE_INVALID/);
 assert.match(code,/Math\.min\(bounds\.width,windowSize\.width\)/);
 assert.match(code,/Math\.min\(bounds\.height,windowSize\.height\)/);
 assert.match(code,/fullScreen=!configured&&isSecondary/);
 assert.ok(!code.includes('setDisplayMode('));
});
test('browser/mobile update button is live, but waits for a safe financial state',()=>{
 const app=read('../src/App.tsx');
 assert.ok(app.includes('setBuildUpdateRequested(true)'));
 assert.ok(app.includes('if(buildUpdateRequested && availableBuildVersion && mayApplyBuildUpdate)'));
 assert.ok(app.includes('window.setTimeout(reloadOnce,3500)'));
 assert.ok(app.includes('localWriteCount===0 && !isPrintModalActive'));
 assert.ok(!app.includes('disabled={!mayApplyBuildUpdate}'));
 assert.ok(app.includes('تحديث إلزامي'));
});
