import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=(p:string)=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('paired browser export runs before internet and central token checks, never falls back silently',()=>{
 const code=read('src/utils/browserPrintSurfacePdf.ts'),start=code.indexOf(' const pairedKey=localPdfKey();'),end=code.indexOf(' const token=getCurrentSessionToken();',start);
 assert.ok(start>0&&end>start);
 const local=code.slice(start,end);
 assert.match(local,/return renderPairedLocalPdf\(body,pairedKey\)/);
 assert.doesNotMatch(local,/publicSyncApiUrl\(|navigator.onLine|authHeaders\(/);
 const helper=read('src/utils/localPdfBridge.ts');
 assert.match(helper,/http:\/\/127.0.0.1:4578/);
 assert.match(helper,/credentials:'omit',redirect:'error'/);
 assert.doesNotMatch(helper,/getCurrentSessionToken|Authorization/);
});
