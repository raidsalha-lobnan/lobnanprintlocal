import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {File} from 'node:buffer';
import {
  DirectGoogleDriveClient,isDirectDriveId,rawGoogleDriveId
} from '../src/services/googleDriveDirectCore';

const folderId='folderABCDEF1234567890';
const driveId='fileABCDEFGHIJKL1234567890';
const uploadUrl='https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=test-session';

function fakeDrive({mutate=false,wrongAccount=false,evilHost=false}={}){
  const seen:{url:string;method:string;authorization:string;body?:unknown}[]=[];
  let uploaded:Buffer|null=null;
  let created=false;
  const fetcher=async(input:RequestInfo|URL,init:RequestInit={})=>{
    const url=String(input),method=init.method||'GET';
    const auth=new Headers(init.headers).get('Authorization')||'';
    seen.push({url,method,authorization:auth,body:init.body});
    if(wrongAccount)return new Response('forbidden',{status:403});
    if(url.includes('/drive/v3/files/generateIds?')&&method==='GET'){
      return Response.json({ids:[driveId]});
    }
    if(url.includes('/drive/v3/files/'+folderId+'?')&&method==='GET'){
      return Response.json({id:folderId,mimeType:'application/vnd.google-apps.folder',trashed:false});
    }
    if(url.startsWith('https://www.googleapis.com/upload/drive/v3/files?')&&method==='POST'){
      const m=JSON.parse(String(init.body)) as {id:string,parents:string[],name:string};
      assert.equal(m.id,driveId);
      assert.deepEqual(m.parents,[folderId]);
      if(created)return new Response('',{status:400});
      created=true;
      assert.equal(m.name,'my-design.psd');
      return new Response('',{status:200,
        headers:{location:evilHost?'https://steal.example.org/receive':uploadUrl}});
    }
    if(url===uploadUrl&&method==='PUT'){
      uploaded=Buffer.from(await (init.body as Blob).arrayBuffer());
      return Response.json({id:driveId,size:String(uploaded.length)});
    }
    if(url.includes('/drive/v3/files/'+driveId+'?alt=media')){
      if(!uploaded)throw Error('uploaded bytes not present');
      const bytes=Buffer.from(uploaded);
      if(mutate)bytes[0]^=0xff;
      return new Response(bytes);
    }
    throw Error('unexpected external request '+url+' '+method);
  };
  return {fetcher:fetcher as typeof fetch,seen};
}

test('resumable Drive upload and exact SHA256 roundtrip use Google only, not local server',async()=>{
  const f=fakeDrive();
  const client=new DirectGoogleDriveClient('test-token',f.fetcher);
  const original=new File([Buffer.from([0,15,24,254,255,120])],
    'my-design.psd',{type:'application/octet-stream'});
  const receipt=await client.upload(original,folderId);
  assert.equal(receipt.fileId,'gd3_'+driveId);
  assert.equal(receipt.size,original.size);
  assert.equal(receipt.storageType,'drive');
  assert.ok(isDirectDriveId(receipt.fileId));
  assert.equal(rawGoogleDriveId(receipt.fileId),driveId);
  assert.ok(f.seen.some(x=>x.url===uploadUrl&&x.method==='PUT'));
  assert.ok(f.seen.some(x=>x.url.includes('?alt=media')));
  assert.ok(f.seen.every(x=>x.url.startsWith('https://www.googleapis.com/')));
  assert.ok(f.seen.every(x=>x.authorization==='Bearer test-token'));
  assert.equal((await (await client.download(receipt.fileId)).arrayBuffer()).byteLength,6);
});
test('modified remote bytes fail verification and never produce a success receipt',async()=>{
  const f=fakeDrive({mutate:true});
  const client=new DirectGoogleDriveClient('test-token',f.fetcher);
  const original=new File([Buffer.from('a protected illustration')],
    'my-design.psd',{type:'application/octet-stream'});
  await assert.rejects(client.upload(original,folderId),/DIRECT_DRIVE_ORIGINAL_HASH_MISMATCH/);
});
test('rejects hostile upload session URLs before submitting original content',async()=>{
  const f=fakeDrive({evilHost:true});
  const client=new DirectGoogleDriveClient('test-token',f.fetcher);
  const original=new File(['original'], 'my-design.psd');
  await assert.rejects(client.upload(original,folderId),/UNTRUSTED_DRIVE_UPLOAD_SESSION/);
  assert.equal(f.seen.some(x=>x.method==='PUT'),false);
});
test('Google permission failure does not create a false cloud receipt',async()=>{
  const client=new DirectGoogleDriveClient('expired-token',fakeDrive({wrongAccount:true}).fetcher);
  await assert.rejects(client.upload(new File(['test'],'my-design.psd'),folderId),
    /DIRECT_DRIVE_PERMISSION_OR_TOKEN_EXPIRED/);
});
test('retry with a reserved Google ID checks original bytes and creates no duplicate',async()=>{
  const f=fakeDrive();
  const client=new DirectGoogleDriveClient('test-token',f.fetcher);
  const first=new File([Buffer.from('same original data')],'my-design.psd');
  assert.equal((await client.upload(first,folderId)).fileId,'gd3_'+driveId);
  assert.equal((await client.upload(first,folderId,driveId)).fileId,'gd3_'+driveId);
  assert.equal(f.seen.filter(x=>x.url===uploadUrl&&x.method==='PUT').length,1);
  await assert.rejects(client.upload(new File(['changed'],'my-design.psd'),folderId,driveId),
    /DIRECT_DRIVE_ORIGINAL_(?:SIZE|HASH)_MISMATCH/);
});
test('client refuses an unspecified owner folder',async()=>{
  const client=new DirectGoogleDriveClient('test-token',fakeDrive().fetcher);
  await assert.rejects(client.upload(new File(['original'],'my-design.psd')),
    /LOBNAN_OWNER_DRIVE_FOLDER_NOT_CONFIGURED/);
});
test('direct and legacy references are not confused',()=>{
  assert.equal(isDirectDriveId('att_123e4567-e89b-12d3-a456-426614174000'),false);
  assert.equal(isDirectDriveId('gd3_'+driveId),true);
  assert.equal(isDirectDriveId('gd3_%2F..'),false);
  assert.throws(()=>rawGoogleDriveId('att_123e4567-e89b-12d3-a456-426614174000'),
    /INVALID_DIRECT_DRIVE_FILE_ID/);
});
test('direct mode is strict while legacy encrypted mode remains safe until activation',()=>{
  const central=readFileSync(new URL('../src/services/centralAttachmentApi.ts',import.meta.url),'utf8');
  assert.match(central,/return uploadOriginalDirectlyToGoogle\(file,stagedAttachmentId\)/);
  assert.match(central,/\/api\/v1\/attachments\/upload\?/);
  assert.match(central,/if\(isDirectOwnerUploadEnabled\(\)\)/);
  assert.match(central,/GOOGLE_DRIVE_OWNER_CONSENT_REQUIRED/);
  assert.match(central,/if\(isDirectDriveId\(fileId\)\)/);
  const workshop=readFileSync(new URL('../src/components/workshop/WorkshopAttachmentModal.tsx',import.meta.url),'utf8');
  assert.doesNotMatch(workshop,/Fallback info file|const sampleBlob = new Blob/);
  assert.match(workshop,/الملف الأصلي غير متاح/);
  assert.match(workshop,/onAddAttachment\(itemIndex,newAtt\)/);
  const pos=readFileSync(new URL('../src/components/pos/LineAttachmentsModal.tsx',import.meta.url),'utf8');
  assert.match(pos,/The invoice can be saved and closed with pending attachments/);
  assert.doesNotMatch(pos,/Await the Drive receipt BEFORE persisting metadata/);
  const context=readFileSync(new URL('../src/context/AccountingContext.tsx',import.meta.url),'utf8');
  assert.match(context,/window.addEventListener\('lobnan-direct-drive-connected',uploadPending\)/);
  assert.match(context,/getBinaryAttachment\(attachment.localBlobId \|\| attachment.id\)/);
  assert.ok(/localBlobId:\s*undefined,\s*data:\s*undefined/.test(context),
    'completed Drive metadata drops the local pointer and thumbnail');
  assert.match(context,/for\(const order of printOrders\)/);
});
