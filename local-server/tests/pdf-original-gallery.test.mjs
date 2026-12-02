import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {deflateSync} from 'node:zlib';
import {renderTrustedPrintHtml} from '../print-surface-pdf.mjs';
function png(width,height){
 const crc32=b=>{let c=0xffffffff;for(const v of b){c^=v;for(let j=0;j<8;j++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;};
 const chunk=(type,data)=>{
  const label=Buffer.from(type),len=Buffer.alloc(4),crc=Buffer.alloc(4);
  len.writeUInt32BE(data.length);crc.writeUInt32BE(crc32(Buffer.concat([label,data])));
  return Buffer.concat([len,label,data,crc]);
 };
 const header=Buffer.alloc(13);header.writeUInt32BE(width,0);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;
 const raw=Buffer.alloc(height*(1+width*3));let rng=123456789;
 for(let y=0;y<height;y++)for(let x=1;x<=width*3;x++){
  rng=(Math.imul(rng,1664525)+1013904223)>>>0;
  raw[y*(1+width*3)+x]=rng>>>24;
 }
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
const chrome=process.env.LOBNAN_CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe';
test('original Chromium keeps gallery resolution and produces valid untagged PDF without a compression pass',{skip:!fs.existsSync(chrome),timeout:120000},async()=>{
 const data='data:image/png;base64,'+png(800,600).toString('base64');
 const html='<!doctype html><html><head><meta charset="utf-8"><style>@page{size:A4;margin:10mm} .gallery{width:100px;height:100px;object-fit:contain}</style></head><body><h1>Statement 2026-11</h1><table><tr><td>Invoice 79.00</td></tr></table><img class="gallery" data-statement-photo-status="original" src="'+data+'"><img class="gallery" data-statement-photo-status="original" src="'+data+'"></body></html>';
 const started=performance.now();
 const pdf=await renderTrustedPrintHtml(html,{trustedScripts:true});
 const ms=Math.round(performance.now()-started),raw=pdf.toString('latin1');
 assert.equal(raw.slice(0,5),'%PDF-');
 assert.doesNotMatch(raw,/\/StructTreeRoot\b/);
 assert.match(raw,/\/Subtype\s*\/Image\b/);
 assert.match(raw,/\/Width\s+800\b/);
 assert.match(raw,/\/Height\s+600\b/);
 assert.ok((raw.match(/\/Type\s*\/Page\b/g)||[]).length>0);
 console.log('ORIGINAL_GALLERY_RENDER '+JSON.stringify({bytes:pdf.length,ms}));
});
