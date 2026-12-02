import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=(p:string)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('original Chromium export uses loaded source images without recompression',()=>{
 const engine=read('src/utils/reportPdfEngine.ts'),snapshot=read('src/utils/browserPrintSurfacePdf.ts');
 assert.doesNotMatch(engine+snapshot,/preparePdfGallery|renderCompactScopedPdf|encodePdfGalleryBitmap/);
 assert.match(engine,/return api.renderPrintPdf/);
 assert.match(snapshot,/if\(imgData.test\(url\)\)return url/);
 assert.match(snapshot,/return await asData\(blob\)/);
 assert.doesNotMatch(snapshot,/img\.(?:src\s*=|setAttribute\(|removeAttribute\()/);
 assert.match(engine,/await api.savePdfDownload\(\{filename,bytes\}\)/);
});
test('server PDF uses the original direct Chromium path, with optional tagging disabled',()=>{
 const server=read('local-server/print-surface-pdf.mjs');
 assert.match(read('local-server/pdf-render-policy.cjs'),/generateTaggedPDF:false,generateDocumentOutline:false/);
 assert.doesNotMatch(server,/preparePdfGallery|encodePdfGalleryBitmap|PRINT_GALLERY_OPTIMIZATION_FAILED/);
 assert.match(server,/call\('Page.printToPDF',serverPdfOptions\(\)\)/);
 assert.match(server,/setScriptExecutionDisabled/);
});
test('flat report colors and no decorative shadows remain in print',()=>{
 const css=read('src/index.css');
 assert.match(css,/background: #DCE8F2 !important;/);
 assert.match(css,/@media print\s*\{\s*\.report-a4-container, \.report-a4-container \*,[\s\S]*?box-shadow: none !important/);
});
