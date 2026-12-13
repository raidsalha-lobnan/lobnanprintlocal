import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {parseShareUrl,requestPublicExcel,checkUrl}=require('../electron/onedrive-public-share.cjs');

const publicUrl='https://1drv.ms/x/c/2C6421372CD957A5/IQA5UtDwvisnTb-S6rJ0rvplAXISiz68tZtnqdV-TrsvJGE';
const docLink='https://onedrive.live.com/personal/2C6421372CD957A5/_layouts/15/doc2.aspx?sourcedoc=%7Bf0d05239-2bbe-4d27-bf92-eab274aefa65%7D&action=edit&redeem='+Buffer.from(publicUrl).toString('base64url')+'&wdinitialsession=abc';
const bytes=new Uint8Array([0x50,0x4b,0x03,0x04,0x14,0x00,0x01,0x02,0x03]);
test('existing owner edit link resolves to its anonymous sharing URL without owner session fields',()=>{
 const a=parseShareUrl(docLink),b=parseShareUrl(publicUrl);
 assert.equal(a.fileId,b.fileId);
 assert.ok(a.downloadUrl.startsWith(publicUrl+'?download=1'));
 assert.ok(!a.downloadUrl.includes('wdinitialsession'));
 assert.ok(!a.downloadUrl.includes('doc2.aspx'));
});
test('only Microsoft OneDrive share links allowed; deny SSRF and unsafe credentials',()=>{
 for(const url of ['http://127.0.0.1:4577/admin',
  'https://onedrive.live.com.evil.org/file',
  'https://evil.com/',
  'file:///etc/passwd',
  'https://localhost:8080/something',
  'https://user:pass@onedrive.live.com/foo']){
  assert.throws(()=>checkUrl(url),/ONEDRIVE_SHARE/);
 }
});
test('download accepts verified XLSX ZIP signature and returns deterministic content hash',async()=>{
 const observed:string[]=[];
 const fetcher=async(url:string)=>{
  observed.push(url);
  return new Response(bytes,{headers:{'content-type':'application/octet-stream'}});
 };
 const a=await requestPublicExcel(docLink,{fetcher});
 const b=await requestPublicExcel(publicUrl,{fetcher});
 assert.equal(a.fileId,b.fileId);
 assert.equal(a.eTag,b.eTag);
 assert.equal(a.bytes,bytes.length);
 assert.equal(Buffer.from(a.dataBase64,'base64').equals(Buffer.from(bytes)),true);
 assert.equal(observed.length,2);
});
test('rejects OneDrive HTML page rather than importing login/editor as Excel',async()=>{
 await assert.rejects(requestPublicExcel(docLink,{
  fetcher:async()=>new Response('<!doctype html><html><head></head></html>',{
   headers:{'content-type':'text/html'}
  })
 }),/ONEDRIVE_SHARE_RETURNED_HTML_NOT_XLSX/);
});
test('redirects outside OneDrive origin are rejected even if Microsoft returns them',async()=>{
 let requests=0;
 const fetcher=async()=>{
  requests++;
  return new Response(null,{status:302,headers:{location:'https://127.0.0.1:4577/secret'}});
 };
 await assert.rejects(requestPublicExcel(publicUrl,{fetcher}),/ONEDRIVE_SHARE_URL_NOT_ALLOWED/);
 assert.equal(requests,1);
});
test('refuses excessively large XLSX before consuming response body',async()=>{
 await assert.rejects(requestPublicExcel(publicUrl,{
  fetcher:async()=>new Response(bytes,{
   headers:{'content-length':String(30*1024*1024)}
  })
 }),/ONEDRIVE_SHARE_FILE_TOO_LARGE/);
});
