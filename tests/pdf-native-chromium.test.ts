import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {renderTrustedPrintHtml,renderPrintSurfacePdf} from '../local-server/print-surface-pdf.mjs';
const exe=process.env.LOBNAN_PDF_ELECTRON_PATH;
const read=(p:string)=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('native runtime is explicitly pinned and production Windows config cannot silently fall back',()=>{
 assert.match(read('local-server/electron-pdf-worker.cjs'),/process\.versions\.electron!=='44\.0\.0'/);
 assert.match(read('scripts/start-secure-sync.ps1'),/LOBNAN_PDF_ELECTRON_PATH/);
 assert.match(read('local-server/print-surface-pdf.mjs'),/if\(process.env.LOBNAN_PDF_ELECTRON_PATH\)return renderElectronPdf/);
 assert.match(read('local-server/electron-pdf-worker.cjs'),/sandbox:true,nodeIntegration:false/);
});
test('configured native Chromium exports the inert report with no page-sized images',{skip:!exe||!fs.existsSync(exe),timeout:120000},async()=>{
 const tree={tag:'body',attrs:{dir:'rtl'},children:[{tag:'table',attrs:{},children:Array.from({length:248},(_,i)=>({tag:'tr',attrs:{},children:[{tag:'td',attrs:{},children:['Invoice '+i,' / 100*200']},{tag:'td',attrs:{},children:['125.50']}]}))}]};
 const pdf=await renderPrintSurfacePdf({tree,css:'@page{size:A4;margin:8mm}table{border-collapse:collapse;width:100%}td{border:1px solid #aaa;padding:4px}',htmlAttrs:{dir:'rtl'}});
 const raw=pdf.toString('latin1');
 assert.match(raw,/Chromium/);
 assert.doesNotMatch(raw,/HeadlessChrome|StructTreeRoot|\/Subtype\s*\/Image\b/);
 assert.ok((raw.match(/\/Type\s*\/Page\b/g)||[]).length>1);
 console.log('NATIVE_CHROMIUM_PDF '+JSON.stringify({bytes:pdf.length,pages:(raw.match(/\/Type\s*\/Page\b/g)||[]).length}));
});
test('native Chromium supports trusted official report readiness and landscape paper',{skip:!exe||!fs.existsSync(exe),timeout:120000},async()=>{
 const pdf=await renderTrustedPrintHtml('<!doctype html><html><head><style>@page{size:A4 landscape;margin:8mm}</style></head><body>125.50<script>document.documentElement.dataset.printReady="true"</script></body></html>',{trustedScripts:true,waitForReady:true});
 const raw=pdf.toString('latin1');
 assert.match(raw,/Chromium/);assert.doesNotMatch(raw,/HeadlessChrome/);
 const size=raw.match(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/);
 assert.ok(size);assert.ok(+size[1]>+size[2]);
});
