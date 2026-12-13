import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';

const require=createRequire(import.meta.url);
const {OneDrivePersonalReader}=require('../electron/onedrive-personal.cjs');
const {parseShareUrl}=require('../electron/onedrive-public-share.cjs');
const publicUrl='https://1drv.ms/x/c/2C6421372CD957A5/IQA5UtDwvisnTb-S6rJ0rvplAXISiz68tZtnqdV-TrsvJGE';
const ownerDoc='https://onedrive.live.com/personal/2C6421372CD957A5/_layouts/15/doc2.aspx?'+
 'sourcedoc=%7Bf0d05239-2bbe-4d27-bf92-eab274aefa65%7D&action=edit&redeem='+
 Buffer.from(publicUrl).toString('base64url')+'&wdinitialsession=owner-session-secret';
const clientId='0d3aefb7-70e7-4e89-96c2-8986fa653fe5';
const excel=new Uint8Array([0x50,0x4b,0x03,0x04,0x14,0,1,2,3,4,5,6]);
const json=(body:unknown)=>new Response(JSON.stringify(body),{
 headers:{'content-type':'application/json'}
});
const secure={
 isEncryptionAvailable:()=>true,
 encryptString:(x:string)=>Buffer.from('ENC'+Buffer.from(x).toString('base64')),
 decryptString:(v:Buffer)=>Buffer.from(v.toString().slice(3),'base64').toString()
};
const setup=(share: (url:string,init:any)=>Response|Promise<Response>)=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ayham-link-direct-'));
 const calls:{url:string;auth:boolean}[]=[];
 const fetcher=async(url:string,init:any)=>{
  calls.push({url,auth:Boolean(init?.headers?.Authorization)});
  if(url.endsWith('/devicecode'))return json({
   device_code:'private-device-code',user_code:'AABBCC',interval:5,
   expires_in:900,verification_uri:'https://microsoft.com/devicelogin'
  });
  if(url.endsWith('/token'))return json({
   access_token:'private-access',refresh_token:'very-long-refresh-token-not-visible-to-react-'+Date.now(),
   expires_in:3600
  });
  if(url.endsWith('/me/drive'))return json({driveType:'personal'});
  return share(url,init);
 };
 const reader=new OneDrivePersonalReader({dir,fetcher,safeStorage:secure});
 return {reader,dir,calls};
};
async function authorize(reader:any){
 reader.configure(clientId);
 await reader.startAuthorization();
 assert.equal((await reader.pollAuthorization()).status,'connected');
}
test('public link and owner doc share resolve to the same stable row identity after OAuth',async()=>{
 const {reader,dir,calls}=setup(async(url)=>{
  if(url.includes('graph.microsoft.com/v1.0/shares/'))
   return new Response(null,{status:302,
    headers:{location:'https://public.dm.files.1drv.com/file?short-lived=1'}});
  if(url.startsWith('https://public.dm.files.1drv.com/'))
   return new Response(excel,{headers:{'content-type':'application/octet-stream'}});
  return new Response(null,{status:404});
 });
 try{
  await authorize(reader);
  const fromDoc=await reader.readShareLink({url:ownerDoc});
  const short=await reader.readShareLink({url:publicUrl,knownEtag:fromDoc.eTag});
  assert.equal(fromDoc.id,parseShareUrl(ownerDoc).fileId);
  assert.equal(short.id,fromDoc.id);
  assert.equal(fromDoc.changed,true);
  assert.equal(short.changed,false);
  assert.equal(short.dataBase64,undefined);
  assert.deepEqual(Buffer.from(fromDoc.dataBase64,'base64'),Buffer.from(excel));
  const graphCalls=calls.filter(x=>x.url.includes('/v1.0/shares/'));
  assert.equal(graphCalls.length,2);
  assert.ok(graphCalls.every(c=>c.auth));
  assert.ok(calls.filter(x=>x.url.startsWith('https://public.dm.files.1drv.com/'))
    .every(c=>!c.auth));
  assert.ok(!fs.existsSync(path.join(dir,'download.xlsx')));
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('Graph refuses unauthorized shares clearly and cannot use a different host or fake Excel page',async()=>{
 for(const response of [
  new Response(null,{status:403}),
  new Response(null,{status:302,headers:{location:'http://127.0.0.1:4577/secret'}}),
  new Response('<!doctype html><html>Login</html>',{headers:{'content-type':'text/html'}})
 ]){
  const {reader,dir,calls}=setup(async()=>response);
  try{
   await authorize(reader);
   await assert.rejects(reader.readShareLink({url:publicUrl}),
    /ONEDRIVE_SHARE_GRAPH_/);
   assert.equal(calls.filter(c=>c.url.includes('/v1.0/shares/')).length,1);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
 }
});
test('oversize download fails before consuming data and source URL cannot become an SSRF fetch',async()=>{
 const {reader,dir,calls}=setup(async()=>new Response(excel,{
  headers:{'content-length':String(30*1024*1024)}
 }));
 try{
  await authorize(reader);
  await assert.rejects(reader.readShareLink({url:publicUrl}),/EXCEL_TOO_LARGE/);
  const before=calls.length;
  await assert.rejects(reader.readShareLink({
   url:'https://evil.example.com/secret'
  }),/ONEDRIVE_SHARE_URL_NOT_ALLOWED/);
  assert.equal(calls.length,before);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('UI returns to the exact link after consent, not another file picker',()=>{
 const screen=readFileSync(new URL('../src/components/ExcelOneDriveDraftsView.tsx',import.meta.url),'utf8');
 const panel=readFileSync(new URL('../src/components/OneDrivePersonalImportPanel.tsx',import.meta.url),'utf8');
 const preload=readFileSync(new URL('../electron/preload.cjs',import.meta.url),'utf8');
 const electron=readFileSync(new URL('../electron/main.cjs',import.meta.url),'utf8');
 assert.match(screen,/directShareUrl=\{sheetUrl\.trim\(\)\}/);
 assert.match(screen,/parseExcelRowSelection\(sheetRowsSpec\)/);
 assert.match(panel,/oneDrivePersonalReadLink\(\{url:directShareUrl,knownEtag\}\)/);
 assert.match(panel,/await onImport\(bytes\.buffer,result\)/);
 assert.match(panel,/writeExcelPreference\(ONEDRIVE_CURSOR_KEY/);
 assert.match(preload,/oneDrivePersonalReadLink/);
 assert.match(electron,/lobnan:onedrive-personal-read-link/);
});
