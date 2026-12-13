import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {parseRawTableToDraftRows} from '../src/services/liveSheetService';
import {
 mergeOneDriveDraftRows,cleanOneDriveRegistry,
 oneDriveSourceKey,recordCreatedOneDriveInvoice
} from '../src/services/oneDriveDraftImport';

const require=createRequire(import.meta.url);
const {OneDrivePersonalReader}=require('../electron/onedrive-personal.cjs');
const CLIENT_ID='0d3aefb7-70e7-4e89-96c2-8986fa653fe5';
const response=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
const store={
 isEncryptionAvailable:()=>true,
 encryptString:(text:string)=>Buffer.from('DPAPI:'+Buffer.from(text).toString('base64')),
 decryptString:(buf:Buffer)=>Buffer.from(buf.toString().slice(6),'base64').toString()
};
function setup(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'onedrive-desktop-test-'));
 const calls:string[]=[];
 let tokens=0;
 const fetcher=async(url:string,_options:any)=>{
  calls.push(url);
  if(url.endsWith('/devicecode'))return response({
   device_code:'private-device-code',user_code:'A1B2C3',interval:5,
   expires_in:900,verification_uri:'https://microsoft.com/devicelogin'
  });
  if(url.endsWith('/token')){
   tokens++;
   return response({
    access_token:'opaque-access-'+tokens,refresh_token:'opaque-refreshtoken-very-long-secret-value-'+tokens,
    expires_in:3600
   });
  }
  if(url.endsWith('/me/drive'))return response({driveType:'personal'});
  if(url.includes('/root/search('))return response({value:[
   {id:'ABC!123',name:'يومية.xlsx',file:{},eTag:'etag-1',size:10,lastModifiedDateTime:'2026-12-13'},
   {id:'ABC!456',name:'مصنف.xlsm',file:{},eTag:'etag-2',size:10}
  ]});
  if(url.includes('/items/ABC!123/content'))
   return new Response(new Uint8Array([0x50,0x4b,0x03,0x04,0x00,0x00,0x00,0x00,0x00,0x00]));
  if(url.includes('/items/ABC!123?'))
   return response({id:'ABC!123',name:'يومية.xlsx',file:{},eTag:'etag-1',size:10});
  return response({error:'unexpected path'},404);
 };
 return {reader:new OneDrivePersonalReader({dir,safeStorage:store,fetcher}),calls,dir};
}
test('a personal Microsoft account grants read-only access with tokens protected in Electron main',async()=>{
 const {reader,calls,dir}=setup();
 try{
  assert.equal(reader.state().configured,false);
  reader.configure(CLIENT_ID);
  const login=await reader.startAuthorization();
  assert.equal(login.userCode,'A1B2C3');
  assert.equal(reader.state().authorizationSaved,false);
  const ok=await reader.pollAuthorization();
  assert.equal(ok.status,'connected');
  assert.equal(reader.state().authorizationSaved,true);
  const tokenBytes=fs.readFileSync(reader.tokenFile(),'utf8');
  assert.ok(!tokenBytes.includes('opaque-refreshtoken'));
  const list=await reader.listFiles();
  assert.deepEqual(list.map((x:any)=>x.name),['يومية.xlsx']);
  const selected=await reader.selectFile(list[0].id);
  assert.equal(selected.name,'يومية.xlsx');
  const first=await reader.readSelected();
  assert.equal(first.changed,true);
  assert.ok(first.dataBase64);
  const next=await reader.readSelected({knownEtag:first.eTag});
  assert.equal(next.changed,false);
  assert.equal(next.dataBase64,undefined);
  assert.equal(calls.filter(x=>x.endsWith('/content')).length,1);
  assert.equal(calls.some(x=>x.includes('workbook')),false);
  assert.equal(calls.some(x=>x.includes('onedrive.live.com')),false);
  assert.equal(reader.disconnect().authorizationSaved,false);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('Graph connector rejects untrusted paths and never stores tokens before identity proof',async()=>{
 const {reader,dir}=setup();
 try{
  reader.configure(CLIENT_ID);
  await assert.rejects(reader.graph('https://evil.example.net/v1.0/me/drive/root'),/ONEDRIVE_GRAPH_URL_REJECTED/);
  await assert.rejects(reader.selectFile('https://evil.example.net/secrets'),/ONEDRIVE_INVALID_ITEM_ID/);
  assert.equal(reader.state().authorizationSaved,false);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('OneDrive row IDs remain stable after sorting and cannot duplicate already-imported or created invoices',()=>{
 const raw=[
  ['RowID','الزبون','البيان','المبلغ','التاريخ'],
  ['A-1','فوزي','جلد 50*70 عدد 8 + 100*100 عدد 5',120,'2026-12-08'],
  ['A-2','فوزي','مواصلات 15',15,'2026-12-08']
 ];
 const rows=parseRawTableToDraftRows(raw);
 assert.equal(rows.length,2);
 assert.equal(oneDriveSourceKey('ABC!123',rows[0]).stable,true);
 const opts={
  fileId:'ABC!123',fileEtag:'etag-1',rows,
  previous:[],ledger:cleanOneDriveRegistry(null),
  parties:[],inventory:[],treasuries:[],now:42
 };
 const first=mergeOneDriveDraftRows(opts);
 assert.equal(first.added,2);
 assert.equal(first.drafts.length,2);
 const again=mergeOneDriveDraftRows({...opts,previous:first.drafts,ledger:first.ledger});
 assert.equal(again.added,0);
 assert.equal(again.unchanged,2);
 const order=parseRawTableToDraftRows([raw[0],raw[2],raw[1]]);
 assert.equal(oneDriveSourceKey('ABC!123',order[1]).key,oneDriveSourceKey('ABC!123',rows[0]).key);
 const invoiced=recordCreatedOneDriveInvoice(first.ledger,first.drafts[0],'invoice-01',43);
 const after=mergeOneDriveDraftRows({...opts,previous:first.drafts,ledger:invoiced});
 assert.equal(after.skippedApproved,1);
 assert.equal(after.added,0);
 const edited=parseRawTableToDraftRows([raw[0],[...raw[1].slice(0,3),125,raw[1][4]],raw[2]]);
 const changed=mergeOneDriveDraftRows({...opts,previous:first.drafts,ledger:invoiced,rows:edited});
 assert.equal(changed.changedForReview,1);
 assert.equal(changed.added,0);
});
test('position-based rows do not silently overwrite prior imported drafts after a reorder',()=>{
 const raw=[
  ['الزبون','البيان','المبلغ'],
  ['فوزي','جلد 50*70 عدد 8',100],
  ['فوزي','جلد 100*100 عدد 5',200]
 ];
 const rows=parseRawTableToDraftRows(raw);
 const base={fileId:'ABC!123',fileEtag:'E1',rows,previous:[],ledger:cleanOneDriveRegistry(null),
  parties:[],inventory:[],treasuries:[]};
 const first=mergeOneDriveDraftRows(base);
 assert.equal(first.unstableRowIds,2);
 const reversed=parseRawTableToDraftRows([raw[0],raw[2],raw[1]]);
 const result=mergeOneDriveDraftRows({...base,rows:reversed,previous:first.drafts,ledger:first.ledger});
 assert.equal(result.added,0);
 assert.equal(result.changedForReview,2);
});

test('publisher-managed public Microsoft client enables sign-in without making users enter a Client ID',async()=>{
 const {reader,dir,calls}=setup();
 try{
  const managed=new OneDrivePersonalReader({
   dir,safeStorage:store,fetcher:reader.fetcher,applicationClientId:CLIENT_ID
  });
  const state=managed.state();
  assert.equal(state.configured,true);
  assert.equal(state.managedApp,true);
  assert.equal(state.authorizationSaved,false);
  const code=await managed.startAuthorization();
  assert.equal(code.verificationUri,'https://microsoft.com/devicelogin');
  assert.ok(calls.some(x=>x.endsWith('/devicecode')));
  assert.equal(fs.existsSync(managed.tokenFile()),false);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
