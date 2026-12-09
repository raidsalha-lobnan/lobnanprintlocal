import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=(p:string)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const OFFICIAL='https://lobnanprintlocal.vercel.app';

test('phone pairing QR points to the single official Vercel domain',()=>{
  const hub=source('src/components/pos/RemoteBarcodeHub.tsx');
  assert.ok(hub.includes("const PUBLIC_APP='"+OFFICIAL+"'"));
  assert.ok(hub.includes('const localAppOrigin=()=>PUBLIC_APP;'));
  assert.ok(hub.includes("return localAppOrigin()+'/barcode-remote.html#'+fragment.toString();"));
  assert.ok(!hub.includes('VITE_PUBLIC_SCANNER_ORIGIN'));
});

test('Vercel serves the isolated scanner page instead of the accounting SPA',()=>{
  const cfg=JSON.parse(source('vercel.json'));
  const rewrites=cfg.rewrites;
  const alias=rewrites.findIndex((r:{source:string})=>r.source==='/barcode-scanner');
  const fallback=rewrites.findIndex((r:{source:string})=>r.source==='/(.*)');
  assert.ok(alias>=0 && fallback>alias);
  assert.equal(rewrites[alias].destination,'/barcode-remote.html');
  assert.equal(rewrites[fallback].destination,'/index.html');
  assert.match(source('barcode-remote.html'),/id="remote-barcode-root"/);
  assert.match(source('vite.config.ts'),/barcodeRemote:path.resolve\(__dirname,'barcode-remote.html'\)/);
});

test('QR token remains in fragment, never in a browser query or login URL',()=>{
  const hub=source('src/components/pos/RemoteBarcodeHub.tsx');
  const scanner=source('src/remoteBarcode/main.tsx');
  assert.ok(hub.includes("'/barcode-remote.html#'"));
  assert.ok(scanner.includes("location.hash.replace(/^#/,''"));
  assert.ok(scanner.includes("history.replaceState(null,'',location.pathname+location.search)"));
});
