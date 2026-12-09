import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {scannerOriginCandidates} from '../src/utils/scannerHostConfig';

const source=(p:string)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');

test('Windows build supplies configurable HTTPS scanner host instead of blank file origin',()=>{
  const workflow=source('.github/workflows/desktop-windows-installer.yml');
  const hub=source('src/components/pos/RemoteBarcodeHub.tsx');
  assert.match(workflow,/VITE_PUBLIC_SCANNER_ORIGIN:\s*\$\{\{\s*vars\.SCANNER_PRODUCTION_ORIGIN/);
  assert.match(workflow,/VITE_PUBLIC_SCANNER_ORIGIN:.*https:\/\//);
  assert.match(hub,/function initialScannerOrigin\(\):string/);
  assert.match(hub,/useState\(initialScannerOrigin\)/);
  assert.match(hub,/const configured=String\(import\.meta\.env\.VITE_PUBLIC_SCANNER_ORIGIN\|\|''\)/);
  assert.match(hub,/findVerifiedScannerHost\(candidates\)/);
  assert.match(hub,/verifyAndSaveScannerOrigin/);
  assert.doesNotMatch(hub,/const PUBLIC_APP=/);
});

test('existing operator choice always takes precedence over installer default',()=>{
  const saved='https://new-installation.example.net',built='https://release-domain.example.com';
  assert.deepEqual(scannerOriginCandidates({
    saved,current:'',configured:built
  }),[saved,built]);
  assert.deepEqual(scannerOriginCandidates({
    saved:'',current:'',configured:built
  }),[built]);
  assert.deepEqual(scannerOriginCandidates({
    saved:'',current:'https://cashier.example.org',configured:built
  }),['https://cashier.example.org',built]);
});
