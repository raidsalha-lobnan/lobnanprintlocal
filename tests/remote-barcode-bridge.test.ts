import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=(p:string)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');

test('phone scanner is a public Vite entry isolated from accounting and login',()=>{
  const vite=source('vite.config.ts'),html=source('barcode-remote.html');
  const scanner=source('src/remoteBarcode/main.tsx');
  assert.match(vite,/barcodeRemote:path\.resolve\(__dirname,'barcode-remote\.html'\)/);
  assert.match(html,/src\/remoteBarcode\/main\.tsx/);
  assert.match(scanner,/Html5Qrcode/);
  assert.match(scanner,/CameraBarcodeGate/);
  assert.match(scanner,/new RTCPeerConnection\(\{iceServers:\[\]\}\)/);
  assert.match(scanner,/localRef\.current/);
  assert.doesNotMatch(scanner,/useAccounting|postPosSaleOnline|updateInvoice|unifiedRepository/);
});

test('cashier can pair phone by short-lived QR without sharing its auth token',()=>{
  const hub=source('src/components/pos/RemoteBarcodeHub.tsx');
  assert.match(hub,/QRCode\.toDataURL/);
  assert.match(hub,/scannerPairLink\(scannerOrigin,session\.pairCode,publicSyncApiUrl\(\)\)/);
  assert.match(hub,/findVerifiedScannerHost\(candidates\)/);
  assert.match(hub,/scannerCheck==='verified'/);
  assert.match(hub,/getCurrentSessionToken\(\)/);
  assert.match(hub,/owner\/[']/);
  assert.match(hub,/MAX_SEEN/);
  assert.match(hub,/new RTCPeerConnection\(\{iceServers:\[\]\}\)/);
  assert.match(hub,/ownerApi\('close'/);
  assert.match(hub,/onScanRef\.current\(code\)/);
});

test('remote scans only add catalogue items through the existing cashier handler',()=>{
  const pos=source('src/components/PosView.tsx');
  assert.match(pos,/<RemoteBarcodeHub/);
  assert.match(pos,/matchItemByBarcode\(i,barcode\)/);
  assert.match(pos,/handleAddItemToTable\(item\)/);
  assert.match(pos,/operation!=='sale'/);
  assert.match(pos,/!hasPermission\('add'\)/);
  assert.match(pos,/!isPostingCloudInvoice/);
});

test('server guards staff-only owner endpoints and one capability-scoped device route group',()=>{
  const server=source('local-server/server.mjs');
  const relay=source('local-server/barcode-remote-relay.mjs');
  assert.match(server,/const barcodeDeviceRoutes=new Set/);
  assert.match(server,/barcodeDeviceRequest=STRICT_AUTH&&req\.method==='POST'/);
  assert.match(server,/!isOauthCallback && !barcodeDeviceRequest/);
  assert.match(server,/BARCODE_OWNER_PERMISSION_DENIED/);
  assert.match(server,/remoteBarcodeRelay\.ownerEvents/);
  assert.match(server,/remoteBarcodeRelay\.scan/);
  assert.match(relay,/timingSafeEqual/);
  assert.match(relay,/PAIR_LIFETIME=3\*60\*1000/);
  assert.match(relay,/MAX_DEVICES=8/);
  assert.match(relay,/BARCODE_SCAN_RATE_LIMIT/);
  assert.doesNotMatch(relay,/password|creditCard|customerData|invoiceId/);
});
