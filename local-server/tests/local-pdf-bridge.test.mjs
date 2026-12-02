import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import fs from 'node:fs';
import {createLocalPdfBridge,PDF_LOCAL_ORIGINS} from '../local-pdf-bridge.mjs';
import {renderPrintSurfacePdf} from '../print-surface-pdf.mjs';
const origin=PDF_LOCAL_ORIGINS[0];
const fixture={tree:{tag:'body',attrs:{dir:'rtl'},children:[{tag:'p',attrs:{},children:['Test statement 125.50']}]},css:'@page{size:A4;margin:8mm}',htmlAttrs:{dir:'rtl'}};
async function serve(render,fn){
 const key=randomBytes(32).toString('hex');
 // Reserve a loopback port, then use its exact Host for the policy.
 const port=4589;
 const server=createLocalPdfBridge({key,render,port});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});
 const url='http://127.0.0.1:'+port;
 const headers={'Origin':origin,'X-Lobnan-Pdf-Key':key,'Content-Type':'application/json'};
 try{return await fn(url,headers);}finally{await new Promise(resolve=>server.close(resolve));}
}
test('local bridge denies unrelated origins and missing keys, accepts only paired inert snapshots',async()=>{
 let count=0;
 await serve(async payload=>{count++;assert.deepEqual(payload,fixture);return Buffer.from('%PDF-'+'.'.repeat(101));},async(url,headers)=>{
  const preflight=await fetch(url+'/v1/render',{method:'OPTIONS',headers:{Origin:origin,'Access-Control-Request-Private-Network':'true'}});
  assert.equal(preflight.status,204);assert.equal(preflight.headers.get('access-control-allow-private-network'),'true');
  const request=(h)=>fetch(url+'/v1/render',{method:'POST',headers:h,body:JSON.stringify(fixture)});
  assert.equal((await request({'Content-Type':'application/json',Origin:origin})).status,403);
  assert.equal((await request({...headers,Origin:'https://unrelated.example'})).status,403);
  assert.equal((await request({...headers,'X-Lobnan-Pdf-Key':'0'.repeat(64)})).status,403);
  assert.equal(count,0);
  const checked=await fetch(url+'/v1/check',{method:'POST',headers});
  assert.equal((await checked.json()).protocol,'lobnan-local-pdf-v1');
  const reply=await request(headers);
  assert.equal(reply.status,200);assert.equal(reply.headers.get('access-control-allow-origin'),origin);
  assert.match(await reply.text(),/^%PDF-/);assert.equal(count,1);
 });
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
test('actual large snapshot via loopback uses Chromium 152 and retains full image dimensions',{skip:!exe||!fs.existsSync(exe),timeout:120000},async()=>{
 const source='data:image/png;base64,'+png(1024,690).toString('base64');
 const payload={...fixture,tree:{tag:'body',attrs:{},children:[{tag:'table',attrs:{},children:Array.from({length:248},(_,i)=>({tag:'tr',attrs:{},children:[{tag:'td',attrs:{},children:['Invoice '+i]},{tag:'td',attrs:{},children:['125.50']}]}))},...Array.from({length:3},()=>({tag:'img',attrs:{src:source,style:'width:100px;height:auto'},children:[]}))]},css:'@page{size:A4;margin:8mm}table{width:100%;border-collapse:collapse}td{border:1px solid #aaa;padding:4px}'};
 const body=JSON.stringify(payload);
 await serve(renderPrintSurfacePdf,async(url,headers)=>{
  const start=performance.now();
  const response=await fetch(url+'/v1/render',{method:'POST',headers,body});
  assert.equal(response.status,200);
  const pdf=Buffer.from(await response.arrayBuffer()),raw=pdf.toString('latin1');
  const ms=Math.round(performance.now()-start);
  assert.match(raw,/Chromium/);assert.doesNotMatch(raw,/HeadlessChrome/);
  assert.match(raw,/\/Width\s+1024\b/);assert.match(raw,/\/Height\s+690\b/);
  console.log('LOCAL_PDF_BENCHMARK '+JSON.stringify({wireBytes:Buffer.byteLength(body),pdfBytes:pdf.length,ms,pages:(raw.match(/\/Type\s*\/Page\b/g)||[]).length}));
 });
});
