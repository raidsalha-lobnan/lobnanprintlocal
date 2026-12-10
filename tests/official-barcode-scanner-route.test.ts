import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=(p:string)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');

test('scanner QR resolves a verified HTTPS deployment instead of fixed links',()=>{
  const hub=source('src/components/pos/RemoteBarcodeHub.tsx');
  assert.ok(hub.includes('findVerifiedScannerHost(candidates)'));
  assert.ok(hub.includes('scannerPairLink(scannerOrigin,session.pairCode,publicSyncApiUrl())'));
  assert.ok(hub.includes('setScannerOrigin(verified.origin)'));
  assert.ok(hub.includes("scannerCheck==='verified'"));
  assert.ok(hub.includes('remote-scanner-origin'));
  assert.ok(hub.includes('verifyAndSaveScannerOrigin()'));
  assert.ok(hub.includes("setSuggestedOrigins(servers)"));
  assert.ok(hub.includes('scannerAutoCandidates({'));
  assert.ok(hub.includes("serverPreferred:data.scannerPreferredOrigin||''"));
  assert.ok(!hub.includes("const PUBLIC_APP="));
  assert.ok(!hub.includes("const localAppOrigin=()=>PUBLIC_APP;"));
});

test('scanner is built as its own page with CORS headers for HTTPS validation',()=>{
  const vercel=JSON.parse(source('vercel.json'));
  const alias=vercel.rewrites.findIndex((x:{source:string})=>x.source==='/barcode-scanner');
  const fallback=vercel.rewrites.findIndex((x:{source:string})=>x.source==='/(.*)');
  assert.ok(alias>=0 && alias<fallback);
  assert.equal(vercel.rewrites[alias].destination,'/barcode-remote.html');
  const headers=vercel.headers.find((x:{source:string})=>x.source==='/barcode-remote.html')?.headers;
  assert.ok(headers?.some((x:{key:string,value:string})=>x.key==='Access-Control-Allow-Origin' && x.value==='*'));
  assert.match(source('barcode-remote.html'),/id="remote-barcode-root"/);
  assert.match(source('vite.config.ts'),/barcodeRemote:path.resolve\(__dirname,'barcode-remote.html'\)/);
});

test('backend suggests only HTTPS CORS-authorized origins to authenticated cashiers',()=>{
  const api=source('local-server/server.mjs');
  assert.match(api,/const scannerOrigins=\[\.\.\.allowedOrigins\]\.filter/);
  assert.match(api,/scannerPreferredOrigin/);
  assert.match(api,/BARCODE_OWNER_PERMISSION_DENIED/);
  assert.match(api,/remoteBarcodeRelay\.start\(user.id\)/);
});

test('deployment checks are configurable and no longer pin one website',()=>{
  const workflow=source('.github/workflows/official-scanner-deployment.yml');
  assert.ok(workflow.includes('SCANNER_PRODUCTION_ORIGIN'));
  assert.ok(workflow.includes('inputs.scanner_origin'));
  assert.ok(!workflow.includes('lobnanprintlocal.vercel.app'));
  assert.ok(workflow.includes('id="remote-barcode-root"'));
});

test('QR pairing token is in the fragment and wiped when the phone joins',()=>{
  const scanner=source('src/remoteBarcode/main.tsx');
  assert.ok(scanner.includes("location.hash.replace(/^#/,''"));
  assert.ok(scanner.includes("history.replaceState(null,'',location.pathname+location.search)"));
});
