'use strict';
// Delegated read-only OneDrive Personal connector for the Electron main process.
// Access and refresh tokens never cross the preload bridge or enter renderer storage.
const fs=require('node:fs');
const path=require('node:path');
const {randomBytes,createHash}=require('node:crypto');
const {parseShareUrl}=require('./onedrive-public-share.cjs');
const BASE='https://login.microsoftonline.com/consumers/oauth2/v2.0';
const GRAPH='https://graph.microsoft.com/v1.0';
const SCOPES='offline_access Files.Read';
const MAX_EXCEL_BYTES=20*1024*1024;
const GUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const safeError=code=>Object.assign(new Error(code),{code});
const validatedId=id=>{
 if(typeof id!=='string'||!id||id.length>300||/[\s\/\\?#]/.test(id))throw safeError('ONEDRIVE_INVALID_ITEM_ID');
 return id;
};
const checkedFile=item=>{
 if(!item||!item.file||!item.id||!/^.{1,200}\.xlsx$/i.test(item.name||''))
  throw safeError('ONEDRIVE_XLSX_REQUIRED');
 if(!Number.isFinite(item.size)||item.size<=0||item.size>MAX_EXCEL_BYTES)
  throw safeError('ONEDRIVE_EXCEL_SIZE_NOT_SUPPORTED');
 return {id:String(item.id),name:String(item.name),eTag:String(item.eTag||''),
  size:Number(item.size),modifiedAt:item.lastModifiedDateTime||null};
};
async function jsonResponse(response,code){
 if(!response.ok)throw safeError(code+'_'+response.status);
 const data=await response.json();
 if(!data||typeof data!=='object')throw safeError(code+'_INVALID_BODY');
 return data;
}
function atomicWrite(file,bytes){
 fs.mkdirSync(path.dirname(file),{recursive:true});
 const tmp=file+'.'+randomBytes(6).toString('hex')+'.tmp';
 try{
  fs.writeFileSync(tmp,bytes,{mode:0o600,flag:'wx'});
  fs.renameSync(tmp,file);
 }finally{fs.rmSync(tmp,{force:true});}
}
class OneDrivePersonalReader {
 constructor({dir,safeStorage,fetcher=fetch,applicationClientId=''}){
  this.dir=dir;this.safeStorage=safeStorage;this.fetcher=fetcher;
  this.applicationClientId=GUID.test(applicationClientId)?applicationClientId.toLowerCase():'';
  this.pending=null;this.accessToken=null;this.expiresAt=0;this.inflight=null;
 }
 configFile(){return path.join(this.dir,'onedrive-personal-config.json');}
 tokenFile(){return path.join(this.dir,'onedrive-personal-grant.dpapi');}
 secure(){
  if(!this.safeStorage?.isEncryptionAvailable?.())
   throw safeError('ONEDRIVE_WINDOWS_ENCRYPTION_UNAVAILABLE');
 }
 config(){
  try{
   const c=JSON.parse(fs.readFileSync(this.configFile(),'utf8'));
   if(!GUID.test(c.clientId))return this.applicationClientId?
    {clientId:this.applicationClientId,selected:null,managedApp:true}:{};
   const selected=c.selected&&typeof c.selected.id==='string'&&
    /^.{1,200}\.xlsx$/i.test(c.selected.name||'')?c.selected:null;
   return {clientId:c.clientId,selected};
  }catch{
   // Publisher-managed public application ID enables one-click Microsoft
   // device login after an anonymous sharing link is denied.
   return this.applicationClientId?{clientId:this.applicationClientId,selected:null,managedApp:true}:{};
  }
 }
 state(){
  const c=this.config();
  return {configured:Boolean(c.clientId),
   managedApp:Boolean(c.managedApp),
   authorizationSaved:Boolean(c.clientId&&fs.existsSync(this.tokenFile())),
   secureAvailable:Boolean(this.safeStorage?.isEncryptionAvailable?.()),
   selected:c.selected||null};
 }
 configure(clientId){
  this.secure();
  if(typeof clientId!=='string'||!GUID.test(clientId.trim()))
   throw safeError('ONEDRIVE_CLIENT_ID_INVALID');
  const old=this.config(),id=clientId.trim().toLowerCase();
  if(old.clientId!==id){
   fs.rmSync(this.tokenFile(),{force:true});
   this.accessToken=null;this.expiresAt=0;this.pending=null;
  }
  atomicWrite(this.configFile(),Buffer.from(JSON.stringify({
   clientId:id,selected:old.clientId===id?old.selected:null
  })));
  return this.state();
 }
 saveToken(refreshToken){
  this.secure();
  if(typeof refreshToken!=='string'||refreshToken.length<30)
   throw safeError('ONEDRIVE_REFRESH_TOKEN_MISSING');
  const clientId=this.config().clientId;
  const blob=this.safeStorage.encryptString(JSON.stringify({clientId,refreshToken}));
  atomicWrite(this.tokenFile(),blob);
 }
 readToken(){
  this.secure();
  let parsed;
  try{
   parsed=JSON.parse(this.safeStorage.decryptString(fs.readFileSync(this.tokenFile())));
  }catch{throw safeError('ONEDRIVE_REAUTHORIZE_REQUIRED');}
  if(parsed.clientId!==this.config().clientId||typeof parsed.refreshToken!=='string')
   throw safeError('ONEDRIVE_REAUTHORIZE_REQUIRED');
  return parsed.refreshToken;
 }
 async startAuthorization(){
  this.secure();
  const {clientId}=this.config();
  if(!clientId)throw safeError('ONEDRIVE_CLIENT_ID_REQUIRED');
  if(this.pending&&Date.now()<this.pending.expiry)throw safeError('ONEDRIVE_LOGIN_ALREADY_PENDING');
  const response=await this.fetcher(BASE+'/devicecode',{
   method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},
   body:new URLSearchParams({client_id:clientId,scope:SCOPES}),
   redirect:'error',signal:AbortSignal.timeout(15000)
  });
  const data=await jsonResponse(response,'ONEDRIVE_DEVICE_CODE');
  if(!data.device_code||!data.user_code||!Number.isFinite(Number(data.expires_in)))
   throw safeError('ONEDRIVE_DEVICE_CODE_INVALID');
  const origin=new URL(String(data.verification_uri||'https://microsoft.com/devicelogin'));
  if(!['microsoft.com','www.microsoft.com'].includes(origin.hostname)||origin.protocol!=='https:')
   throw safeError('ONEDRIVE_LOGIN_URL_INVALID');
  const interval=Math.max(5,Math.min(20,Number(data.interval)||5))*1000;
  const expiry=Date.now()+Math.max(30,Number(data.expires_in))*1000;
  this.pending={code:data.device_code,interval,expiry,lastPoll:0,clientId};
  // User code is deliberately shown only for user-entered Microsoft consent.
  return {userCode:String(data.user_code),
   verificationUri:origin.origin+origin.pathname,expiresAt:expiry,intervalMs:interval};
 }
 async pollAuthorization(){
  const p=this.pending;
  if(!p)throw safeError('ONEDRIVE_LOGIN_NOT_STARTED');
  if(Date.now()>=p.expiry){this.pending=null;return {status:'expired'};}
  if(Date.now()-p.lastPoll<p.interval)return {status:'pending',retryAfterMs:p.interval};
  p.lastPoll=Date.now();
  const response=await this.fetcher(BASE+'/token',{
   method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},
   body:new URLSearchParams({client_id:p.clientId,grant_type:'urn:ietf:params:oauth:grant-type:device_code',
    device_code:p.code}),redirect:'error',signal:AbortSignal.timeout(15000)
  });
  const data=await response.json().catch(()=>({}));
  if(!response.ok){
   if(data.error==='authorization_pending')return {status:'pending'};
   if(data.error==='slow_down'){p.interval+=5000;return {status:'pending',retryAfterMs:p.interval};}
   this.pending=null;
   if(data.error==='authorization_declined'||data.error==='expired_token')
    return {status:'expired'};
   throw safeError('ONEDRIVE_CONSENT_FAILED');
  }
  if(!data.access_token||!data.refresh_token||!Number.isFinite(Number(data.expires_in)))
   throw safeError('ONEDRIVE_TOKEN_INVALID');
  // Confirm the account is a OneDrive Personal account before storing a grant.
  const drive=await jsonResponse(await this.fetcher(GRAPH+'/me/drive',{
   headers:{Authorization:'Bearer '+data.access_token,Accept:'application/json'},
   signal:AbortSignal.timeout(15000),redirect:'error'
  }),'ONEDRIVE_IDENTITY');
  if(drive.driveType!=='personal')throw safeError('ONEDRIVE_PERSONAL_ACCOUNT_REQUIRED');
  this.saveToken(data.refresh_token);
  this.accessToken=data.access_token;
  this.expiresAt=Date.now()+Number(data.expires_in)*1000;
  this.pending=null;
  return {status:'connected'};
 }
 async token(){
  if(this.accessToken&&Date.now()<this.expiresAt-90000)return this.accessToken;
  if(this.inflight)return this.inflight;
  this.inflight=(async()=>{
   const clientId=this.config().clientId,refreshToken=this.readToken();
   const response=await this.fetcher(BASE+'/token',{
    method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({client_id:clientId,refresh_token:refreshToken,
     grant_type:'refresh_token',scope:SCOPES}),
    redirect:'error',signal:AbortSignal.timeout(15000)
   });
   const data=await jsonResponse(response,'ONEDRIVE_TOKEN_REFRESH');
   if(!data.access_token||!Number.isFinite(Number(data.expires_in)))
    throw safeError('ONEDRIVE_TOKEN_REFRESH_INVALID');
   if(data.refresh_token)this.saveToken(data.refresh_token);
   this.accessToken=data.access_token;
   this.expiresAt=Date.now()+Number(data.expires_in)*1000;
   return this.accessToken;
  })();
  try{return await this.inflight;}finally{this.inflight=null;}
 }
 async graph(url){
  const value=new URL(/^https:\/\//i.test(url)?url:GRAPH+(url.startsWith('/')?url:'/'+url));
  if(value.origin!=='https://graph.microsoft.com'||!value.pathname.startsWith('/v1.0/me/drive/'))
   throw safeError('ONEDRIVE_GRAPH_URL_REJECTED');
  return this.fetcher(value.toString(),{
   headers:{Authorization:'Bearer '+await this.token(),Accept:'application/json'},
   signal:AbortSignal.timeout(20000),redirect:'error'
  });
 }
 async listFiles(search='.xlsx'){
  const q=String(search||'.xlsx').trim();
  if(q.length>70||/['"\r\n]/.test(q))throw safeError('ONEDRIVE_INVALID_SEARCH');
  const path='/me/drive/root/search(q='+encodeURIComponent("'"+q+"'")+')?$top=100';
  let next=GRAPH+path;
  const files=[];
  for(let page=0;page<4&&next;page++){
   const data=await jsonResponse(await this.graph(next),'ONEDRIVE_LIST');
   for(const x of data.value||[]){
    if(!x.file||!/^.{1,200}\.xlsx$/i.test(x.name||''))continue;
    if(Number(x.size)>MAX_EXCEL_BYTES)continue;
    try{files.push(checkedFile(x));}catch{}
   }
   next=typeof data['@odata.nextLink']==='string'?data['@odata.nextLink']:null;
  }
  return files.sort((a,b)=>a.name.localeCompare(b.name,'ar')).slice(0,250);
 }
 async selectFile(itemId){
  const id=validatedId(itemId);
  const meta=checkedFile(await jsonResponse(await this.graph('/me/drive/items/'+encodeURIComponent(id)+'?$select=id,name,eTag,size,file,lastModifiedDateTime'),
   'ONEDRIVE_METADATA'));
  const config=this.config();
  atomicWrite(this.configFile(),Buffer.from(JSON.stringify({clientId:config.clientId,selected:{id:meta.id,name:meta.name}})));
  return meta;
 }

 /**
  * Import the EXACT OneDrive Personal share URL entered in the Excel drafts
  * screen after delegated Microsoft Files.Read consent. The owner never needs
  * to search for or re-select their file. This uses file-content Graph,
  * deliberately not the unsupported consumer Excel workbook range API.
  *
  * The file is streamed into memory with a strict cap, never saved to
  * Downloads or to the OneDrive source, and no token crosses the IPC bridge.
  */
 async readShareLink({url,knownEtag=''}={}){
  const {fileId,shareToken}=parseShareUrl(url);
  const source=GRAPH+'/shares/'+shareToken+'/driveItem/content';
  let response=await this.fetcher(source,{
   method:'GET',
   headers:{Authorization:'Bearer '+await this.token(),
    Accept:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/octet-stream'},
   redirect:'manual',signal:AbortSignal.timeout(45000)
  });
  // Graph responds 302 to a short-lived pre-authenticated content URL.
  // Do not forward the bearer token or browser cookies to that URL.
  let current=source,redirects=0;
  while([301,302,303,307,308].includes(response.status)){
   const location=response.headers.get('location');
   if(!location||++redirects>5)throw safeError('ONEDRIVE_SHARE_GRAPH_REDIRECT_FAILED');
   const dest=new URL(location,current);
   const hostname=dest.hostname.toLowerCase();
   const validHost=hostname==='api.onedrive.com'||
     hostname==='storage.live.com'||hostname.endsWith('.storage.live.com')||
     hostname.endsWith('.files.1drv.com')||
     hostname.endsWith('.my.microsoftpersonalcontent.com')||
     hostname.endsWith('.sharepoint.com')||
     hostname.endsWith('.blob.core.windows.net');
   if(dest.protocol!=='https:'||dest.username||dest.password||
      (dest.port&&dest.port!=='443')||!validHost)
    throw safeError('ONEDRIVE_SHARE_GRAPH_UNTRUSTED_REDIRECT');
   current=dest.toString();
   response=await this.fetcher(current,{
    method:'GET',redirect:'manual',signal:AbortSignal.timeout(45000)
   });
  }
  if(!response.ok)throw safeError('ONEDRIVE_SHARE_GRAPH_HTTP_'+response.status);
  if(Number(response.headers.get('content-length')||0)>MAX_EXCEL_BYTES)
   throw safeError('ONEDRIVE_EXCEL_TOO_LARGE');
  if(!response.body)throw safeError('ONEDRIVE_SHARE_GRAPH_EMPTY_FILE');
  let total=0;
  const chunks=[];
  const reader=response.body.getReader();
  try{
   while(true){
    const {done,value}=await reader.read();
    if(done)break;
    if(value){
     total+=value.byteLength;
     if(total>MAX_EXCEL_BYTES)throw safeError('ONEDRIVE_EXCEL_TOO_LARGE');
     chunks.push(Buffer.from(value));
    }
   }
  }finally{try{await reader.cancel();}catch{}}
  const bytes=Buffer.concat(chunks,total);
  const type=String(response.headers.get('content-type')||'').toLowerCase();
  const sample=bytes.subarray(0,160).toString('utf8').toLowerCase();
  if(type.includes('text/html')||sample.includes('<html')||sample.includes('<!doctype html'))
   throw safeError('ONEDRIVE_SHARE_GRAPH_LOGIN_PAGE_NOT_EXCEL');
  if(bytes.length<4||bytes[0]!==0x50||bytes[1]!==0x4b||
     ![0x03,0x05,0x07].includes(bytes[2]))
   throw safeError('ONEDRIVE_SHARE_GRAPH_INVALID_XLSX');
  const eTag='sha256:'+createHash('sha256').update(bytes).digest('hex');
  const meta={id:fileId,name:'ملف Excel من رابط OneDrive.xlsx',
   size:bytes.length,eTag,modifiedAt:null};
  if(knownEtag===eTag)return {...meta,changed:false};
  return {...meta,changed:true,dataBase64:bytes.toString('base64')};
 }

 async readSelected({knownEtag='',checkOnly=false}={}){
  const id=this.config().selected?.id;
  if(!id)throw safeError('ONEDRIVE_FILE_NOT_SELECTED');
  const meta=checkedFile(await jsonResponse(await this.graph('/me/drive/items/'+encodeURIComponent(validatedId(id))+
   '?$select=id,name,eTag,size,file,lastModifiedDateTime'),'ONEDRIVE_METADATA'));
  if(checkOnly||knownEtag&&knownEtag===meta.eTag)return {...meta,changed:knownEtag!==meta.eTag};
  // This is the file-content API, not the unsupported workbook REST API.
  const res=await this.fetcher(GRAPH+'/me/drive/items/'+encodeURIComponent(id)+'/content',{
   headers:{Authorization:'Bearer '+await this.token()},
   redirect:'follow',signal:AbortSignal.timeout(45000)
  });
  if(!res.ok)throw safeError('ONEDRIVE_DOWNLOAD_'+res.status);
  if(Number(res.headers.get('content-length')||0)>MAX_EXCEL_BYTES)
   throw safeError('ONEDRIVE_EXCEL_TOO_LARGE');
  const bytes=Buffer.from(await res.arrayBuffer());
  if(bytes.length>MAX_EXCEL_BYTES||bytes.length<4||bytes[0]!==0x50||bytes[1]!==0x4b)
   throw safeError('ONEDRIVE_XLSX_INVALID_BYTES');
  return {...meta,changed:true,dataBase64:bytes.toString('base64')};
 }
 disconnect(){
  this.pending=null;this.accessToken=null;this.expiresAt=0;
  fs.rmSync(this.tokenFile(),{force:true});
  return this.state();
 }
}
module.exports={OneDrivePersonalReader,checkedFile,validatedId,MAX_EXCEL_BYTES};
