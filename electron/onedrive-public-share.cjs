'use strict';
/**
 * Download only anonymous OneDrive Personal XLSX sharing links.
 * No Microsoft login, no access token, no cookie forwarding, no file writes.
 * Never fetch arbitrary links: a strict host and URL scheme allowlist prevents
 * spreadsheet import from turning the privileged desktop into an SSRF proxy.
 */
const {createHash}=require('node:crypto');
const MAX_BYTES=20*1024*1024;
const MAX_REDIRECTS=7;
function error(code){return Object.assign(new Error(code),{code});}
function allowedHost(host){
 const h=host.toLowerCase();
 return h==='1drv.ms'||h==='onedrive.live.com'||h==='api.onedrive.com'||
  h==='storage.live.com'||h.endsWith('.storage.live.com')||
  h.endsWith('.files.1drv.com')||h.endsWith('.1drv.com')||
  h.endsWith('.my.microsoftpersonalcontent.com');
}
function checkUrl(url){
 let result;
 try{result=new URL(url);}catch{throw error('ONEDRIVE_SHARE_INVALID_URL');}
 if(result.protocol!=='https:'||result.username||result.password||
    result.port&&result.port!=='443'||!allowedHost(result.hostname))
   throw error('ONEDRIVE_SHARE_URL_NOT_ALLOWED');
 return result;
}
function parseShareUrl(input){
 if(typeof input!=='string'||input.length>4096)throw error('ONEDRIVE_SHARE_INVALID_URL');
 let original=checkUrl(input.trim());
 let source=original;
 if(original.hostname==='onedrive.live.com'&&original.searchParams.has('redeem')){
  try{
   const decoded=Buffer.from(original.searchParams.get('redeem'),'base64url').toString('utf8');
   const link=checkUrl(decoded);
   if(link.hostname==='1drv.ms'&&/^\/x\/c\/[a-f0-9]{16}\/[a-z0-9_-]{15,}$/i.test(link.pathname))source=link;
  }catch{} // A public share link can also work without a redeem field.
 }
 if(!['1drv.ms','onedrive.live.com'].includes(source.hostname))
  throw error('ONEDRIVE_SHARE_UNSUPPORTED_ORIGIN');
 if(source.hostname==='onedrive.live.com'&&!/^\/(?:personal\/|download|:x:)/i.test(source.pathname))
  throw error('ONEDRIVE_SHARE_UNSUPPORTED_PATH');
 const link=new URL(source);
 link.searchParams.set('download','1');
 // Remove session or edit-only parameters when an anonymous sharing link is
 // already available. Never persist ephemeral owner session references.
 for(const key of [...link.searchParams.keys()]){
  if(/^(?:wdenableroaming|wdorigin|wdinitialsession|wdrldsc|wdrldc|wdrldr|wdlcid|action)$/i.test(key))
   link.searchParams.delete(key);
 }
 const canonical=new URL(source);
 for(const key of [...canonical.searchParams.keys()]){
  if(/^(?:wdenableroaming|wdorigin|wdinitialsession|wdrldsc|wdrldc|wdrldr|wdlcid|action|download)$/i.test(key))
   canonical.searchParams.delete(key);
 }
 const fileId='share:'+createHash('sha256').update(canonical.toString()).digest('hex').slice(0,32);
 // OneDrive's legacy anonymous share endpoint can still serve some personal
 // links where ?download=1 is treated as the editor view. This is best-effort,
 // never a promise that all Microsoft share links support anonymous access.
 const shareToken='u!'+Buffer.from(canonical.toString(),'utf8').toString('base64url');
 const alternateUrl='https://api.onedrive.com/v1.0/shares/'+shareToken+'/root/content';
 return {downloadUrl:link.toString(),alternateUrl,fileId,shareToken,shareUrl:canonical.toString()};
}
async function fetchExcelFromTrustedMicrosoft(url,fileId,fetcher){
 let current=url,redirects=0;
 for(;;){
  checkUrl(current);
  const response=await fetcher(current,{
   method:'GET',redirect:'manual',headers:{
    accept:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/octet-stream;q=0.8,*/*;q=0.2'
   },signal:AbortSignal.timeout(30000)
  });
  if([301,302,303,307,308].includes(response.status)){
   const location=response.headers.get('location');
   if(!location||++redirects>MAX_REDIRECTS)throw error('ONEDRIVE_SHARE_REDIRECT_LIMIT');
   const next=new URL(location,current);
   if(['login.live.com','login.microsoftonline.com','account.live.com'].includes(next.hostname))
    throw error('ONEDRIVE_SHARE_AUTH_REQUIRED');
   checkUrl(next.toString());
   current=next.toString();
   continue;
  }
  if(!response.ok)throw error('ONEDRIVE_SHARE_HTTP_'+response.status);
  const declared=Number(response.headers.get('content-length')||0);
  if(declared>MAX_BYTES)throw error('ONEDRIVE_SHARE_FILE_TOO_LARGE');
  const chunks=[];let length=0;
  if(!response.body)throw error('ONEDRIVE_SHARE_EMPTY');
  const reader=response.body.getReader();
  try{
   while(true){
    const {done,value}=await reader.read();
    if(done)break;
    if(value){
     length+=value.length;
     if(length>MAX_BYTES)throw error('ONEDRIVE_SHARE_FILE_TOO_LARGE');
     chunks.push(Buffer.from(value));
    }
   }
  }finally{try{await reader.cancel();}catch{}}
  const bytes=Buffer.concat(chunks,length);
  const type=String(response.headers.get('content-type')||'').toLowerCase();
  const sample=bytes.subarray(0,150).toString('utf8').toLowerCase();
  if(type.includes('text/html')||sample.includes('<html')||sample.includes('<!doctype html'))
   throw error('ONEDRIVE_SHARE_RETURNED_HTML_NOT_XLSX');
  if(bytes.length<4||bytes[0]!==0x50||bytes[1]!==0x4b||
     ![0x03,0x05,0x07].includes(bytes[2]))
   throw error('ONEDRIVE_SHARE_NOT_EXCEL_FILE');
  const hash=createHash('sha256').update(bytes).digest('hex');
  return {fileId,eTag:'sha256:'+hash,bytes:bytes.length,dataBase64:bytes.toString('base64')};
 }
}
const anonymousDenied=err=>[
 'ONEDRIVE_SHARE_HTTP_401',
 'ONEDRIVE_SHARE_HTTP_403',
 'ONEDRIVE_SHARE_RETURNED_HTML_NOT_XLSX',
 'ONEDRIVE_SHARE_AUTH_REQUIRED'
].includes(err?.code);
async function requestPublicExcel(url,{fetcher=fetch}={}){
 const {downloadUrl,alternateUrl,fileId}=parseShareUrl(url);
 try{
  return await fetchExcelFromTrustedMicrosoft(downloadUrl,fileId,fetcher);
 }catch(initialError){
  if(!anonymousDenied(initialError))throw initialError;
  try{
   return await fetchExcelFromTrustedMicrosoft(alternateUrl,fileId,fetcher);
  }catch(altError){
   if(altError?.code==='ONEDRIVE_SHARE_URL_NOT_ALLOWED'||
      altError?.code==='ONEDRIVE_SHARE_FILE_TOO_LARGE')throw altError;
   // Both anonymous paths were denied; prompt for the official Microsoft
   // consent screen, never try reading the user's browser cookies.
   throw error('ONEDRIVE_SHARE_AUTH_REQUIRED');
  }
 }
}
module.exports={requestPublicExcel,parseShareUrl,checkUrl};
