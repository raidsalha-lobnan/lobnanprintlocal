import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import http from 'node:http';
import {
 encodeSyncTransportJson,requestAcceptsGzip,sendSyncTransportJson
} from '../optional-sync-json-gzip.mjs';

const makeInvoiceEvent=()=>({
 events:[{
  cursor:{sequence:3812,seconds:0,nanoseconds:0,eventId:'sample'},
  changes:[{
   entity:'invoices',id:'same-original-invoice-id',version:8,
   value:{id:'same-original-invoice-id',invoiceNumber:'INV-002314',
    status:'partial',paidAmount:100,remainingAmount:50,
    items:[{itemId:'item-1',quantity:1,price:150,
     // A JPEG-like base64 payload must survive without even one changed byte.
     image:'data:image/jpeg;base64,'+randomBytes(135000).toString('base64')}]}
  },{
   entity:'journalEntries',id:'je-receipt-original',version:1,
   value:{lines:[{accountCode:'1201',debit:0,credit:100},
    {accountCode:'1101',debit:100,credit:0}]}
  }]
 }]
});

test('no changed invoice or file bytes when gzip is explicitly enabled',async()=>{
 const original=makeInvoiceEvent();
 const raw=Buffer.from(JSON.stringify(original),'utf8');
 const result=await encodeSyncTransportJson(original,{
  enabled:true,acceptEncoding:'br, gzip;q=1, deflate'
 });
 assert.equal(result.encoding,'gzip');
 assert.ok(result.wireBytes<result.originalBytes);
 assert.equal(result.originalBytes,raw.length);
 assert.deepEqual(gunzipSync(result.body),raw);
 assert.deepEqual(JSON.parse(gunzipSync(result.body).toString('utf8')),original);
 const single=original.events[0].changes[0];
 assert.equal(single.value.invoiceNumber,'INV-002314',
  'the canonical invoice and its business keys are never mutated');
});

test('default OFF and old clients continue receiving unchanged plain JSON',async()=>{
 const original=makeInvoiceEvent();
 for(const options of [
  {},
  {enabled:true,acceptEncoding:''},
  {enabled:true,acceptEncoding:'gzip;q=0'},
  {enabled:true,acceptEncoding:'deflate, br'},
  {enabled:true,acceptEncoding:'gzip',minBytes:9999999}
 ]){
  const result=await encodeSyncTransportJson(original,options);
  assert.equal(result.encoding,null);
  assert.deepEqual(result.body,Buffer.from(JSON.stringify(original)));
 }
 assert.equal(requestAcceptsGzip('gzip;q=0'),false);
 assert.equal(requestAcceptsGzip('GZIP; q=1'),true);
 assert.equal(requestAcceptsGzip('gzip;q=0.5'),true);
});

test('server reply declares exact gzip length and keeps the origin- and codec-vary headers',async()=>{
 const original=makeInvoiceEvent();
 const res={
  status:null,headers:null,body:null,
  writeHead(status,headers){this.status=status;this.headers=headers;},
  end(data){this.body=data;}
 };
 const result=await sendSyncTransportJson(res,200,original,
  'https://safe.example',{headers:{'accept-encoding':'gzip'}},{enabled:true});
 assert.equal(res.status,200);
 assert.equal(res.headers['content-encoding'],'gzip');
 assert.equal(res.headers['content-length'],res.body.length);
 assert.equal(res.headers['cache-control'],'no-store');
 assert.equal(res.headers.vary,'Origin, Accept-Encoding');
 assert.equal(res.headers['access-control-allow-origin'],'https://safe.example');
 assert.equal(res.headers['access-control-expose-headers'],
  'Content-Encoding, Content-Length');
 assert.equal(result.wireBytes,res.body.length);
 assert.deepEqual(JSON.parse(gunzipSync(res.body).toString('utf8')),original);
});

test('native HTTP fetch decodes the compressed event with no client protocol change',async()=>{
 const original=makeInvoiceEvent();
 const server=http.createServer((req,res)=>{
  void sendSyncTransportJson(res,200,original,undefined,req,{enabled:true})
    .catch(error=>{res.destroy(error);});
 });
 await new Promise((resolve,reject)=>{
  server.once('error',reject);
  server.listen(0,'127.0.0.1',resolve);
 });
 try{
  const url='http://127.0.0.1:'+server.address().port+'/api/v1/events';
  const res=await fetch(url,{headers:{'accept-encoding':'gzip'}});
  assert.equal(res.status,200);
  assert.equal(res.headers.get('content-encoding'),'gzip');
  assert.deepEqual(await res.json(),original);
 }finally{
  await new Promise((resolve,reject)=>server.close(error=>
    error?reject(error):resolve()));
 }
});

test('large authorized settings images and single invoice read roundtrip losslessly',async()=>{
 const header='data:image/png;base64,'+randomBytes(370000).toString('base64');
 const stamp='data:image/png;base64,'+randomBytes(270000).toString('base64');
 const settings={id:'workspace-settings',version:19,
  record:{id:'workspace-settings',headerImageUrl:header,stampUrl:stamp}};
 const invoice={record:{
  entity:'invoices',id:'inv-original',version:14,
  value:{id:'inv-original',invoiceNumber:'INV-000123',paidAmount:12,
   items:[{itemId:'sku-original',quantity:2,
    photos:[{id:'photo-original',dataUrl:'data:image/jpeg;base64,'+
      randomBytes(230000).toString('base64')}]}]}
 }};
 for(const data of [settings,invoice]){
  const encoded=await encodeSyncTransportJson(data,{
   enabled:true,acceptEncoding:'gzip'
  });
  assert.equal(encoded.encoding,'gzip');
  assert.ok(encoded.wireBytes<encoded.originalBytes*0.92);
  assert.deepEqual(gunzipSync(encoded.body),Buffer.from(JSON.stringify(data)));
  assert.deepEqual(JSON.parse(gunzipSync(encoded.body).toString('utf8')),data);
 }
});

test('production route wiring keeps permissions, scope and default-off gzip',async()=>{
 const source=(await import('node:fs')).readFileSync(
  new URL('../server.mjs',import.meta.url),'utf8');
 assert.match(source,/SYNC_ENABLE_GZIP_READS==='1'/);
 for(const path of [
  '/api/v1/settings/current','/api/v1/bootstrap',
  '/api/v1/records/resolve','/api/v1/events','/api/v1/invoices/record'
 ]){
  const marker="url.pathname==='"+path+"'";
  const at=source.indexOf(marker);
  assert.ok(at>0,'read endpoint exists: '+path);
  const next=source.indexOf("if(req.method===",at+marker.length);
  const segment=source.slice(at,next>at?next:at+2100);
  assert.match(segment,/sendSyncTransportJson\(/,
   'read endpoint is gzip-aware: '+path);
  assert.match(segment,/enabled:SYNC_GZIP_READS/,
   'route cannot force compression on in normal running mode: '+path);
 }
 assert.match(source,/settingsVisibleToUser\(/);
 assert.match(source,/access\?\.canRead\('invoices'/);
});
