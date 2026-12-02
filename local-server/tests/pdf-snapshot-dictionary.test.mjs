import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {gzipSync,deflateSync} from 'node:zlib';
import fs from 'node:fs';
import {packPdfSnapshot,unpackPdfSnapshot} from '../pdf-snapshot-dictionary.mjs';
import {decodePdfSnapshot} from '../pdf-snapshot-transport.mjs';
import {buildInertPrintHtml,renderPrintSurfacePdf} from '../print-surface-pdf.mjs';
const source='data:image/jpeg;base64,'+randomBytes(438679).toString('base64');
const fixture={tree:{tag:'body',attrs:{dir:'rtl'},children:Array.from({length:12},()=>({tag:'img',attrs:{src:source,style:'width:100px'},children:[]}))},css:'@page{size:A4}',htmlAttrs:{dir:'rtl'}};
const wire=v=>({encoding:'gzip-base64-v1',data:gzipSync(JSON.stringify(v)).toString('base64')});
test('dictionary keeps identical print HTML and original images, with or without gzip',async()=>{
 const packed=packPdfSnapshot(fixture);
 assert.equal(packed.assets.length,1);
 assert.deepEqual(await decodePdfSnapshot(packed),fixture);
 assert.deepEqual(await decodePdfSnapshot(wire(packed)),fixture);
 assert.ok(buildInertPrintHtml(await decodePdfSnapshot(wire(packed)))===buildInertPrintHtml(fixture),'inert HTML must match exactly');
 const prior=Buffer.byteLength(JSON.stringify(wire(fixture))),next=Buffer.byteLength(JSON.stringify(wire(packed)));
 assert.ok(next<prior*.15);
 console.log('PDF_DICTIONARY_BENCHMARK '+JSON.stringify({previousWireBytes:prior,optimizedWireBytes:next}));
});
test('dictionary refuses invalid references and limits expanded payload',()=>{
 const packed=packPdfSnapshot(fixture);
 assert.throws(()=>unpackPdfSnapshot({...packed,assets:[]}),/PDF_SNAPSHOT_ENCODING_INVALID/);
 assert.throws(()=>unpackPdfSnapshot({...packed,assets:['https://example.com/x']}),/PDF_SNAPSHOT_ENCODING_INVALID/);
 const oversized={...packed,snapshot:{...packed.snapshot,tree:{...packed.snapshot.tree,children:Array.from({length:150},()=>packed.snapshot.tree.children[0])}}};
 assert.throws(()=>unpackPdfSnapshot(oversized),/PDF_SNAPSHOT_TOO_LARGE/);
});

function png(width,height){
 const crc32=b=>{let c=0xffffffff;for(const v of b){c^=v;for(let j=0;j<8;j++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;};
 const chunk=(type,data)=>{const label=Buffer.from(type),len=Buffer.alloc(4),crc=Buffer.alloc(4);len.writeUInt32BE(data.length);crc.writeUInt32BE(crc32(Buffer.concat([label,data])));return Buffer.concat([len,label,data,crc]);};
 const header=Buffer.alloc(13);header.writeUInt32BE(width,0);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;
 const raw=Buffer.alloc(height*(1+width*3));let rng=123456789;
 for(let y=0;y<height;y++)for(let x=1;x<=width*3;x++){rng=(Math.imul(rng,1664525)+1013904223)>>>0;raw[y*(1+width*3)+x]=rng>>>24;}
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}

const exe=process.env.LOBNAN_PDF_ELECTRON_PATH;
test('real Chromium render from dictionary maintains paper, original image dimensions and output size',{skip:!exe||!fs.existsSync(exe),timeout:120000},async()=>{
 const data='data:image/png;base64,'+png(900,180).toString('base64');
 const node=(tag,attrs={},children=[])=>({tag,attrs,children});
 const sheet=i=>node('section',{style:'break-after:page'},[node('img',{src:data,style:'width:180mm;height:36mm'},[]),node('p',{},['Statement '+i+' 125.50'])]);
 const payload={tree:node('body',{dir:'rtl'},Array.from({length:12},(_,i)=>sheet(i+1))),css:'@page{size:A4;margin:8mm}',htmlAttrs:{dir:'rtl'}};
 const packed=wire(packPdfSnapshot(payload)),old=wire(payload);
 const start=performance.now();const before=await renderPrintSurfacePdf(await decodePdfSnapshot(old));const beforeMs=Math.round(performance.now()-start);
 const next=performance.now();const after=await renderPrintSurfacePdf(await decodePdfSnapshot(packed));const afterMs=Math.round(performance.now()-next);
 const raw=pdf=>pdf.toString('latin1');
 const pages=pdf=>(raw(pdf).match(/\/Type\s*\/Page\b/g)||[]).length;
 assert.equal(pages(before),12);assert.equal(pages(after),12);
 for(const pdf of [before,after]){
  assert.match(raw(pdf),/Chromium/);assert.match(raw(pdf),/\/Width\s+900\b/);assert.match(raw(pdf),/\/Height\s+180\b/);
 }
 assert.ok(Math.abs(before.length-after.length)<100);
 console.log('PDF_DICTIONARY_REAL_RENDER '+JSON.stringify({previousWireBytes:Buffer.byteLength(JSON.stringify(old)),optimizedWireBytes:Buffer.byteLength(JSON.stringify(packed)),beforePdfBytes:before.length,afterPdfBytes:after.length,beforeMs,afterMs,pages:pages(after)}));
});
