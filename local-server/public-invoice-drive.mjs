import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawn} from 'node:child_process';

const MAX_PDF_BYTES=49*1024*1024;
const PUBLIC_FOLDER='Lobnan_Invoice_QR_Downloads';
const API='https://www.googleapis.com/drive/v3';
const UPLOAD='https://www.googleapis.com/upload/drive/v3';
const PDF_NAME=/^invoice-[0-9a-f-]{36}\.pdf$/;
const DRIVE_ID=/^[A-Za-z0-9_-]{12,180}$/;
const sha256=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const md5=bytes=>crypto.createHash('md5').update(bytes).digest('hex');
export function validateInvoicePdf(bytes){
 if(!Buffer.isBuffer(bytes)||bytes.length<100||bytes.length>MAX_PDF_BYTES||
    bytes.subarray(0,5).toString('ascii')!=='%PDF-'||
    !bytes.subarray(-1024).toString('ascii').includes('%%EOF'))
   throw Error('PUBLIC_INVOICE_PDF_INVALID');
}
export function invoiceDownloadUrl(shareLink){
 const url=new URL(String(shareLink).trim());
 if(url.protocol!=='https:'||url.hostname!=='drive.google.com'||url.username||url.password||url.hash)
   throw Error('PUBLIC_INVOICE_UNTRUSTED_DRIVE_LINK');
 let id=null;
 if(url.pathname==='/open')id=url.searchParams.get('id');
 if(url.pathname==='/uc'&&url.searchParams.get('export')==='download')
   id=url.searchParams.get('id');
 const match=url.pathname.match(/^\/file\/d\/([A-Za-z0-9_-]{12,180})\/view\/?$/);
 if(match)id=match[1];
 if(!id||!DRIVE_ID.test(id))throw Error('PUBLIC_INVOICE_DRIVE_FILE_ID_INVALID');
 return 'https://drive.google.com/uc?export=download&id='+encodeURIComponent(id);
}
export function fileIdFromDownloadUrl(url){
 const normalized=invoiceDownloadUrl(url);
 return new URL(normalized).searchParams.get('id');
}
export function runRcloneCommand(executable,args,input=null,maxBytes=1024*1024,spawnProcess=spawn){
 return new Promise((resolve,reject)=>{
  const child=spawnProcess(executable,[...args,'--log-level','ERROR'],{
   stdio:['pipe','pipe','pipe'],windowsHide:true
  });
  let size=0,finished=false;
  const chunks=[];
  const fail=()=>{
   if(finished)return;
   finished=true;child.kill?.();reject(Error('PUBLIC_INVOICE_RCLONE_OPERATION_FAILED'));
  };
  child.stdout.on('data',part=>{
   size+=part.length;
   if(size>maxBytes){fail();return;}
   chunks.push(part);
  });
  child.stderr.on('data',()=>{});
  child.on('error',fail);
  child.on('close',code=>{
   if(finished)return;
   finished=true;
   if(code!==0)reject(Error('PUBLIC_INVOICE_RCLONE_OPERATION_FAILED'));
   else resolve(Buffer.concat(chunks));
  });
  child.stdin.on('error',()=>{});
  child.stdin.end(input??undefined);
 });
}
export function readRcloneGoogleToken(config){
 const section=String(config).split(/\r?\n(?=\[)/).find(s=>s.startsWith('[lobnan-gdrive]'));
 const row=section?.split(/\r?\n/).find(line=>/^\s*token\s*=/.test(line));
 if(!row)throw Error('PUBLIC_INVOICE_GOOGLE_AUTH_UNAVAILABLE');
 let token;
 try{token=JSON.parse(row.replace(/^\s*token\s*=\s*/,''));}
 catch{throw Error('PUBLIC_INVOICE_GOOGLE_AUTH_INVALID');}
 if(!token?.access_token||typeof token.access_token!=='string'||
    !/^[A-Za-z0-9_.-]+$/.test(token.access_token))
   throw Error('PUBLIC_INVOICE_GOOGLE_AUTH_INVALID');
 return token;
}
export class PublicInvoiceDrive {
 constructor({env=process.env,runner=runRcloneCommand,fetcher=fetch,tokenSource=null}={}){
  this.executable=env.LOBNAN_RCLONE_PATH||
   (process.platform==='win32'?'D:\\LobnanData\\tools\\rclone\\rclone.exe':'rclone');
  this.configPath=env.RCLONE_CONFIG||
   path.join(env.APPDATA||path.join(os.homedir(),'.config'),'rclone','rclone.conf');
  this.runner=runner;this.fetcher=fetcher;this.tokenSource=tokenSource;
  this.folderId=null;
 }
 configured(){return this.executable==='rclone'||fs.existsSync(this.executable);}
 filename(publicationId){
  if(!/^[0-9a-f-]{36}$/.test(publicationId))throw Error('PUBLIC_INVOICE_INVALID_PUBLICATION');
  return 'invoice-'+publicationId+'.pdf';
 }
 async accessToken(){
  if(this.tokenSource)return this.tokenSource();
  const read=async()=>readRcloneGoogleToken(await fsp.readFile(this.configPath,'utf8'));
  let token=await read();
  if(!token.expiry||Date.parse(token.expiry)-Date.now()<90_000){
   if(!this.configured())throw Error('PUBLIC_INVOICE_RCLONE_UNAVAILABLE');
   await this.runner(this.executable,['lsf','lobnan-gdrive:',
      '--max-depth','1'],null,512*1024);
   token=await read();
  }
  if(token.expiry&&Date.parse(token.expiry)<Date.now())
   throw Error('PUBLIC_INVOICE_GOOGLE_AUTH_EXPIRED');
  return token.access_token;
 }
 async request(url,{method='GET',headers={},body,accept404=false}={}){
  const u=new URL(url);
  if(u.protocol!=='https:'||u.hostname!=='www.googleapis.com'||
     (!u.pathname.startsWith('/drive/v3/')&&!u.pathname.startsWith('/upload/drive/v3/')))
   throw Error('PUBLIC_INVOICE_INVALID_GOOGLE_ENDPOINT');
  let response;
  try{
   const token=await this.accessToken();
   response=await this.fetcher(url,{method,headers:{
    Authorization:'Bearer '+token,...headers
   },body,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(90_000)});
  }catch{throw Error('PUBLIC_INVOICE_GOOGLE_NETWORK_UNAVAILABLE');}
  if(accept404&&response.status===404)return null;
  if(!response.ok){
   const err=Error('PUBLIC_INVOICE_GOOGLE_HTTP_'+response.status);
   err.status=response.status;
   throw err;
  }
  return response.json();
 }
 downloadUrl(id){
  if(!DRIVE_ID.test(id))throw Error('PUBLIC_INVOICE_DRIVE_FILE_ID_INVALID');
  return invoiceDownloadUrl('https://drive.google.com/open?id='+id);
 }
 /** One lightweight Drive generateIds request. No file upload, so printing
  * can proceed while the PDF is rendered and uploaded later. */
 async reserve(filename){
  if(!PDF_NAME.test(filename))throw Error('PUBLIC_INVOICE_INVALID_FILE_NAME');
  const result=await this.request(API+'/files/generateIds?count=1&space=drive&type=files');
  const id=result?.ids?.[0];
  if(!DRIVE_ID.test(id))throw Error('PUBLIC_INVOICE_GENERATED_ID_INVALID');
  return this.downloadUrl(id);
 }
 async folder(){
  if(this.folderId)return this.folderId;
  const q="name='"+PUBLIC_FOLDER+"' and mimeType='application/vnd.google-apps.folder' and trashed=false";
  const data=await this.request(API+'/files?'+new URLSearchParams({
   q,fields:'nextPageToken,files(id,name,mimeType,trashed)',pageSize:'50'
  }));
  if(data.nextPageToken||data.files?.length>1)
   throw Error('PUBLIC_INVOICE_MULTIPLE_FOLDERS');
  let id=data.files?.[0]?.id;
  if(!id){
   const created=await this.request(API+'/files?fields=id,mimeType',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({name:PUBLIC_FOLDER,mimeType:'application/vnd.google-apps.folder'})
   });
   id=created.id;
  }
  if(!DRIVE_ID.test(id))throw Error('PUBLIC_INVOICE_FOLDER_INVALID');
  const permissionList=await this.request(API+'/files/'+encodeURIComponent(id)+
   '/permissions?fields=permissions(type,role),nextPageToken');
  if(permissionList.nextPageToken||permissionList.permissions?.some(p=>p.type==='anyone'))
   throw Error('PUBLIC_INVOICE_FOLDER_MUST_BE_PRIVATE');
  this.folderId=id;
  return id;
 }
 async metadata(id){
  return this.request(API+'/files/'+encodeURIComponent(id)+
   '?fields=id,name,mimeType,parents,size,md5Checksum,trashed', {accept404:true});
 }
 async uploadResumable(filename,bytes,id,parent,update=false){
  const endpoint=UPLOAD+(update?'/files/'+encodeURIComponent(id):'/files')+
    '?uploadType=resumable&fields=id,name,mimeType,parents,size,md5Checksum';
  const metadata=update?{name:filename,mimeType:'application/pdf'}:
    {id,name:filename,mimeType:'application/pdf',parents:[parent],
     description:'Lobnan customer PDF invoice - individual file'};
  const token=await this.accessToken();
  const response=await this.fetcher(endpoint,{
   method:update?'PATCH':'POST',
   headers:{Authorization:'Bearer '+token,'Content-Type':'application/json; charset=UTF-8',
    'X-Upload-Content-Type':'application/pdf','X-Upload-Content-Length':String(bytes.length)},
   body:JSON.stringify(metadata),cache:'no-store',redirect:'error',
   signal:AbortSignal.timeout(90_000)
  });
  if(!response.ok){
   const err=Error('PUBLIC_INVOICE_RESUMABLE_INIT_'+response.status);
   err.status=response.status;throw err;
  }
  const location=response.headers.get('location');
  const u=new URL(location||'https://invalid.invalid');
  if(u.protocol!=='https:'||
    !['www.googleapis.com','content.googleapis.com'].includes(u.hostname)||
    !u.pathname.startsWith('/upload/drive/v3/files')||u.username||u.password||u.hash)
   throw Error('PUBLIC_INVOICE_RESUMABLE_LOCATION_INVALID');
  const uploaded=await this.fetcher(u.toString(),{
   method:'PUT',headers:{Authorization:'Bearer '+token,
    'Content-Type':'application/pdf','Content-Length':String(bytes.length)},
   body:bytes,cache:'no-store',redirect:'error',signal:AbortSignal.timeout(150_000)
  });
  if(!uploaded.ok){
   const err=Error('PUBLIC_INVOICE_RESUMABLE_UPLOAD_'+uploaded.status);
   err.status=uploaded.status;throw err;
  }
  return uploaded.json();
 }
 async publish(filename,bytes,expectedUrl){
  validateInvoicePdf(bytes);
  if(!PDF_NAME.test(filename))throw Error('PUBLIC_INVOICE_INVALID_FILE_NAME');
  const id=fileIdFromDownloadUrl(expectedUrl),parent=await this.folder();
  let metadata=await this.metadata(id);
  if(metadata){
   if(metadata.trashed||metadata.name!==filename||metadata.mimeType!=='application/pdf'||
       !metadata.parents?.includes(parent))
    throw Error('PUBLIC_INVOICE_EXISTING_FILE_NOT_OWNED');
   if(metadata.md5Checksum!==md5(bytes)){
    metadata=bytes.length>5*1024*1024
      ?await this.uploadResumable(filename,bytes,id,parent,true)
      :await this.request(UPLOAD+'/files/'+encodeURIComponent(id)+
       '?uploadType=media&fields=id,name,mimeType,parents,size,md5Checksum',{
        method:'PATCH',headers:{'Content-Type':'application/pdf'},body:bytes
       });
   }
  }else{
   const boundary='lobnan_'+crypto.randomBytes(12).toString('hex');
   const meta=JSON.stringify({id,name:filename,mimeType:'application/pdf',
     parents:[parent],description:'Lobnan customer PDF invoice - individual file'});
   const head=Buffer.from('--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+
     meta+'\r\n--'+boundary+'\r\nContent-Type: application/pdf\r\n\r\n');
   const tail=Buffer.from('\r\n--'+boundary+'--\r\n');
   try{
    metadata=bytes.length>5*1024*1024
      ?await this.uploadResumable(filename,bytes,id,parent)
      :await this.request(UPLOAD+'/files?uploadType=multipart&fields=id,name,mimeType,parents,size,md5Checksum',{
       method:'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},
       body:Buffer.concat([head,bytes,tail])
      });
   }catch(err){
    if(err?.status!==409)throw err;
    metadata=await this.metadata(id);
   }
  }
  if(metadata?.id!==id||metadata.name!==filename||
     metadata.mimeType!=='application/pdf'||!metadata.parents?.includes(parent)||
     Number(metadata.size)!==bytes.length||metadata.md5Checksum!==md5(bytes))
   throw Error('PUBLIC_INVOICE_PDF_UPLOAD_NOT_VERIFIED');
  // Permission is granted on the single PDF only, never on any folder.
  const url=API+'/files/'+encodeURIComponent(id)+'/permissions';
  let grants=await this.request(url+'?fields=permissions(id,type,role),nextPageToken');
  if(grants.nextPageToken)throw Error('PUBLIC_INVOICE_PERMISSIONS_UNVERIFIED');
  if(!grants.permissions?.some(p=>p.type==='anyone'&&p.role==='reader')){
   await this.request(url+'?fields=id,type,role',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({type:'anyone',role:'reader',allowFileDiscovery:false})
   });
   grants=await this.request(url+'?fields=permissions(id,type,role),nextPageToken');
   if(grants.nextPageToken||!grants.permissions?.some(p=>p.type==='anyone'&&p.role==='reader'))
    throw Error('PUBLIC_INVOICE_LINK_PERMISSION_NOT_VERIFIED');
  }
  return this.downloadUrl(id);
 }
}
