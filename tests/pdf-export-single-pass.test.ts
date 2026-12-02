import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=(p:string)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('native print uses original source; browser compresses once when serializing rather than changing the live preview',()=>{
 const engine=read('src/utils/reportPdfEngine.ts'),snapshot=read('src/utils/browserPrintSurfacePdf.ts');
 assert.doesNotMatch(engine,/preparePdfGallery|renderCompactScopedPdf/);
 assert.match(engine,/return api.renderPrintPdf/);
 assert.match(snapshot,/encodePdfGalleryBitmap\(img,bytes\)/);
 assert.match(snapshot,/return compress\(blob.size\)\|\|\{src:await asData\(blob\)\}/);
 assert.doesNotMatch(snapshot,/img\.(?:src\s*=|setAttribute\(|removeAttribute\()/);
 assert.match(snapshot,/img.hasAttribute\('data-statement-photo-status'\)/);
});
test('server PDF disables optional tagging without altering print layout, and untrusted snapshots never execute scripts',()=>{
 const server=read('local-server/print-surface-pdf.mjs');
 assert.match(read('local-server/pdf-render-policy.cjs'),/generateTaggedPDF:false,generateDocumentOutline:false/);
 assert.match(server,/if\(trustedScripts&&process.env.LOBNAN_PDF_GALLERY_OPTIMIZE/);
 assert.match(server,/call\('Page.printToPDF',serverPdfOptions\(\)\)/);
});
