import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=(p:string)=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('integrated web export requires no localhost service or pairing configuration',()=>{
 const code=read('src/utils/browserPrintSurfacePdf.ts'),settings=read('src/components/SettingsView.tsx');
 assert.doesNotMatch(code,/localPdfKey|renderPairedLocalPdf|127\.0\.0\.1/);
 assert.doesNotMatch(settings,/LocalPdfSettings/);
 assert.match(code,/packPdfSnapshot\(snapshot\)/);
 assert.match(read('src/utils/reportPdfEngine.ts'),/return api.renderPrintPdf/);
});
