import test from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {decodePdfSnapshot} from '../pdf-snapshot-transport.mjs';
import {buildInertPrintHtml,renderPrintSurfacePdf} from '../print-surface-pdf.mjs';
import fs from 'node:fs';
const node=(tag,attrs={},children=[])=>({tag,attrs,children});
const payload={tree:node('body',{},[node('table',{},Array.from({length:248},(_,i)=>node('tr',{class:'report-row'},[node('td',{},['Invoice '+i]),node('td',{},['100.00'])])))]),css:'@page{size:A4;margin:8mm} table{width:100%;border-collapse:collapse} td{border:1px solid #ccc;padding:4px}'+('/* fixture */\n'.repeat(20000)),htmlAttrs:{dir:'rtl'}};
const wrap=value=>({encoding:'gzip-base64-v1',data:gzipSync(JSON.stringify(value)).toString('base64')});
test('lossless transport preserves exact HTML and original data; legacy payloads still work',async()=>{
 const wire=wrap(payload),decoded=await decodePdfSnapshot(wire);
 assert.deepEqual(decoded,payload);assert.equal(await decodePdfSnapshot(payload),payload);
 assert.equal(buildInertPrintHtml(decoded),buildInertPrintHtml(payload));
 const before=Buffer.byteLength(JSON.stringify(payload)),after=Buffer.byteLength(JSON.stringify(wire));
 assert.ok(after<before*.1);
 console.log('PDF_TRANSPORT_FIXTURE '+JSON.stringify({before,after}));
});
test('invalid compression and executable HTML are rejected',async()=>{
 for(const bad of [{encoding:'other',data:'AAAA'},{encoding:'gzip-base64-v1',data:'AAAA'},wrap({encoding:'gzip-base64-v1',data:'AAAA'})])await assert.rejects(decodePdfSnapshot(bad),/PDF_SNAPSHOT_ENCODING_INVALID/);
 const decoded=await decodePdfSnapshot(wrap({...payload,tree:node('body',{},[node('script',{},['alert(1)'])])}));
 assert.throws(()=>buildInertPrintHtml(decoded),/PRINT_TAG_INVALID/);
});
test('compressed payload cannot expand past the original request limit',async()=>{
 const oversized={encoding:'gzip-base64-v1',data:gzipSync(Buffer.alloc(64_000_001,65)).toString('base64')};
 await assert.rejects(decodePdfSnapshot(oversized),/PDF_SNAPSHOT_TOO_LARGE/);
});
const chrome=process.env.LOBNAN_CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe';
test('real multi-page PDF render from decoded wire payload',{skip:!fs.existsSync(chrome),timeout:120000},async()=>{
 const start=Date.now();const pdf=await renderPrintSurfacePdf(await decodePdfSnapshot(wrap(payload)));
 assert.equal(pdf.subarray(0,5).toString(),'%PDF-');
 const pages=(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length;
 assert.ok(pages>1);
 console.log('PDF_TRANSPORT_RENDER '+JSON.stringify({ms:Date.now()-start,pages,pdfBytes:pdf.length}));
});
