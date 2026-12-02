import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {deflateSync} from 'node:zlib';
import {preparePdfGallery} from '../pdf-gallery-optimization.mjs';
import {renderTrustedPrintHtml,buildInertPrintHtml} from '../print-surface-pdf.mjs';

test('shared gallery policy preserves layout, excludes other images, and restores sources',async()=>{
 const original='data:image/jpeg;base64,'+'A'.repeat(10000);
 const small='data:image/jpeg;base64,'+'B'.repeat(100);
 let canvasCount=0;
 const doc={createElement:()=>{
  canvasCount++;
  return {width:0,height:0,getContext:()=>({
   drawImage(){},getImageData:()=>({data:new Uint8ClampedArray([255,255,255,255])})
  }),toDataURL:(mime,q)=>{assert.equal(mime,'image/jpeg');assert.equal(q,.72);return small;}};
 }};
 function photo(src=original,w=640,h=480){
  const attrs=new Map([['src',src],['srcset','old srcset'],['sizes','old sizes']]);
  return {ownerDocument:doc,complete:true,naturalWidth:w,naturalHeight:h,
   get currentSrc(){return attrs.get('src')},get src(){return attrs.get('src')},
   closest:()=>null,decode:async()=>{},
   getAttribute:k=>attrs.get(k)??null,hasAttribute:k=>attrs.has(k),
   setAttribute:(k,v)=>attrs.set(k,v),removeAttribute:k=>attrs.delete(k)};
 }
 const a=photo(),b=photo(),tiny=photo(original,120,90),logo=photo();
 const root={querySelectorAll:selector=>{
  assert.equal(selector,'img[data-statement-photo-status]');
  return [a,b,tiny];
 }};
 const prepared=await preparePdfGallery(root);
 assert.equal(prepared.stats.changed,2);assert.equal(canvasCount,1);
 assert.equal(a.src,small);assert.equal(b.src,small);
 assert.equal(a.getAttribute('width'),'640');assert.equal(a.getAttribute('height'),'480');
 assert.equal(tiny.src,original);assert.equal(logo.src,original);
 await prepared.restore();
 assert.equal(a.src,original);assert.equal(b.src,original);
 assert.equal(a.getAttribute('srcset'),'old srcset');
 assert.equal(a.getAttribute('sizes'),'old sizes');
 assert.equal(a.getAttribute('width'),null);
 assert.equal(a.getAttribute('height'),null);
});

test('a transparent gallery image is never converted to an opaque JPEG',async()=>{
 const original='data:image/png;base64,'+'A'.repeat(10000),small='data:image/png;base64,'+'B'.repeat(100);
 const attrs=new Map([['src',original]]);
 const photo={complete:true,naturalWidth:640,naturalHeight:480,get currentSrc(){return attrs.get('src')},get src(){return attrs.get('src')},
  ownerDocument:{createElement:()=>({width:0,height:0,getContext:()=>({drawImage(){},getImageData:()=>({data:new Uint8ClampedArray([10,20,30,0])})}),toDataURL:mime=>{assert.equal(mime,'image/png');return small;}})},
  closest:()=>null,decode:async()=>{},getAttribute:k=>attrs.get(k)??null,hasAttribute:k=>attrs.has(k),setAttribute:(k,v)=>attrs.set(k,v),removeAttribute:k=>attrs.delete(k)};
 const ready=await preparePdfGallery({querySelectorAll:()=>[photo]});
 assert.equal(photo.src,small);await ready.restore();assert.equal(photo.src,original);
});
test('untrusted print HTML remains inert and does not activate a server script',()=>{
 const payload={tree:{tag:'body',attrs:{},children:[{tag:'img',attrs:{src:'data:image/jpeg;base64,AAAA','data-statement-photo-status':'original'},children:[]}]},css:'',htmlAttrs:{}};
 assert.match(buildInertPrintHtml(payload),/script-src 'none'/);
});

// Deterministic synthetic image: no customer records, original files or external services.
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
test('actual Chromium PDF export reduces gallery bitmap size and keeps pages; rollback works',
 {skip:!fs.existsSync(chrome),timeout:120000},async()=>{
 const data='data:image/png;base64,'+png(800,600).toString('base64');
 const html='<!doctype html><html><head><meta charset="utf-8"><style>@page{size:A4;margin:10mm} .gallery{width:100px;height:100px;object-fit:contain}</style></head><body><h1>Statement 2026-11</h1><table><tr><td>Invoice 79.00</td></tr></table><img class="gallery" data-statement-photo-status="original" src="'+data+'"><img class="gallery" data-statement-photo-status="original" src="'+data+'"></body></html>';
 const prior=process.env.LOBNAN_PDF_GALLERY_OPTIMIZE;
 try{
  process.env.LOBNAN_PDF_GALLERY_OPTIMIZE='0';let start=performance.now();
  const baseline=await renderTrustedPrintHtml(html,{trustedScripts:true});const baselineMs=Math.round(performance.now()-start);
  process.env.LOBNAN_PDF_GALLERY_OPTIMIZE='1';start=performance.now();
  const compact=await renderTrustedPrintHtml(html,{trustedScripts:true});const compactMs=Math.round(performance.now()-start);
  assert.equal(compact.subarray(0,5).toString(),'%PDF-');
  assert.doesNotMatch(compact.toString('latin1'),/\/StructTreeRoot\b/);
  assert.doesNotMatch(baseline.toString('latin1'),/\/StructTreeRoot\b/);
  const count=pdf=>(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)||[]).length;
  assert.ok(count(baseline)>0);assert.equal(count(compact),count(baseline));
  assert.ok(compact.length<baseline.length*.7,'expected useful reduction');
  console.log('PDF_GALLERY_BENCHMARK '+JSON.stringify({baselineBytes:baseline.length,compactBytes:compact.length,baselineMs,compactMs,pages:count(compact)}));
 }finally{if(prior===undefined)delete process.env.LOBNAN_PDF_GALLERY_OPTIMIZE;else process.env.LOBNAN_PDF_GALLERY_OPTIMIZE=prior;}
});
