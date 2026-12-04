'use strict';
// Owner-only, per-device Google Drive authorization. Never copies the rclone
// refresh token or installs account sessions from another Windows computer.
const {createServer}=require('node:http');
const crypto=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');

const OWNER_EMAIL='lobnanprint@gmail.com';
const OAUTH_SCOPE='https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email';
const GOOGLE_AUTH_URL='https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL='https://oauth2.googleapis.com/token';
const USERINFO_URL='https://www.googleapis.com/oauth2/v3/userinfo';
const CALLBACK_PATH='/oauth/owner-google-drive';
const EXPIRY_GUARD_MS=90*1000;
function safeError(code){const e=new Error(code);e.code=code;return e;}
function validClient(id){return typeof id==='string'&&/^[A-Za-z0-9_-]{15,}\.apps\.googleusercontent\.com$/.test(id);}
async function googleToken(response){
 if(!response.ok)throw safeError('GOOGLE_OWNER_TOKEN_REQUEST_FAILED');
 const obj=await response.json();
 if(!obj.access_token||!Number.isFinite(Number(obj.expires_in)))
  throw safeError('GOOGLE_OWNER_TOKEN_RESPONSE_INVALID');
 return obj;
}
async function verifyOwner(accessToken,fetcher){
 const response=await fetcher(USERINFO_URL,{
  headers:{Authorization:'Bearer '+accessToken},redirect:'error',
  signal:AbortSignal.timeout(12000)
 });
 if(!response.ok)throw safeError('GOOGLE_OWNER_IDENTITY_CHECK_FAILED');
 const data=await response.json();
 if(data.email_verified!==true||String(data.email||'').toLowerCase()!==OWNER_EMAIL)
  throw safeError('GOOGLE_OWNER_WRONG_ACCOUNT');
}
async function interactiveOwnerGrant({clientId,clientSecret,openExternal,fetcher=fetch,
 timeoutMs=180000,serverFactory=createServer}){
 if(!validClient(clientId)||typeof clientSecret!=='string'||clientSecret.length<8)
  throw safeError('GOOGLE_DESKTOP_OAUTH_CLIENT_NOT_CONFIGURED');
 const verifier=crypto.randomBytes(48).toString('base64url');
 const challenge=crypto.createHash('sha256').update(verifier).digest('base64url');
 const state=crypto.randomBytes(32).toString('base64url');
 let resolveCode,rejectCode,completed=false,guard;
 const codeResult=new Promise((resolve,reject)=>{resolveCode=resolve;rejectCode=reject;});
 const server=serverFactory((request,response)=>{
  const url=new URL(request.url,'http://127.0.0.1');
  const code=url.searchParams.get('code')||'';
  const incomingState=url.searchParams.get('state')||'';
  if(request.method!=='GET'||url.pathname!==CALLBACK_PATH||
     request.headers.host?.split(':')[0]!=='127.0.0.1'||
     incomingState!==state){
   response.writeHead(403,{'content-type':'text/plain','cache-control':'no-store'});
   response.end('Rejected');
   return;
  }
  response.writeHead(200,{'content-type':'text/html; charset=utf-8',
   'cache-control':'no-store','referrer-policy':'no-referrer'});
  response.end('<!doctype html><meta charset="UTF-8"><p>You can return to LobnanPrint now.</p>');
  if(completed)return;
  completed=true;
  if(!code||code.length>2048)rejectCode(safeError('GOOGLE_OWNER_CONSENT_DENIED'));
  else resolveCode(code);
 });
 try{
  await new Promise((resolve,reject)=>{
   server.once('error',()=>reject(safeError('GOOGLE_OWNER_LOOPBACK_UNAVAILABLE')));
   server.listen(0,'127.0.0.1',resolve);
  });
  const port=server.address().port;
  const redirectUri='http://127.0.0.1:'+port+CALLBACK_PATH;
  const authUrl=new URL(GOOGLE_AUTH_URL);
  for(const [k,v] of Object.entries({
   client_id:clientId,response_type:'code',scope:OAUTH_SCOPE,
   redirect_uri:redirectUri,code_challenge:challenge,code_challenge_method:'S256',
   state,access_type:'offline',prompt:'consent',login_hint:OWNER_EMAIL
  }))authUrl.searchParams.set(k,v);
  // openExternal opens only Google's verified origin; never print the URL/code.
  await openExternal(authUrl.toString());
  guard=setTimeout(()=>{
   if(!completed){completed=true;rejectCode(safeError('GOOGLE_OWNER_CONSENT_TIMEOUT'));}
  },timeoutMs);
  guard.unref?.();
  const code=await codeResult;
  const result=await googleToken(await fetcher(TOKEN_URL,{
   method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},
   body:new URLSearchParams({
    client_id:clientId,client_secret:clientSecret,code,
    code_verifier:verifier,redirect_uri:redirectUri,
    grant_type:'authorization_code'
   }),redirect:'error',signal:AbortSignal.timeout(20000)
  }));
  await verifyOwner(result.access_token,fetcher);
  return {
   token:result.access_token,refreshToken:result.refresh_token||null,
   expiresAt:Date.now()+Number(result.expires_in)*1000
  };
 }finally{
  clearTimeout(guard);
  server.close();
 }
}
class OwnerGoogleDesktopGrant {
 constructor({clientId,openExternal,safeStorage,dir,fetcher=fetch}){
  this.clientId=clientId;
  this.openExternal=openExternal;
  this.safeStorage=safeStorage;
  this.dir=dir;
  this.fetcher=fetcher;
  this.token=null;
  this.expiresAt=0;
  this.inFlight=null;
 }
 canProvision(){
  return validClient(this.clientId)&&this.safeStorage?.isEncryptionAvailable?.()===true;
 }
 clientFile(){return path.join(this.dir,'google-owner-desktop-client.dpapi');}
 available(){
  return this.canProvision()&&fs.existsSync(this.clientFile());
 }
 clientSecret(){
  if(!this.available())throw safeError('GOOGLE_OWNER_DESKTOP_CLIENT_NOT_PROVISIONED');
  try{
   const data=JSON.parse(this.safeStorage.decryptString(
     fs.readFileSync(this.clientFile())));
   if(data.clientId!==this.clientId||typeof data.clientSecret!=='string'||
      data.clientSecret.length<8)throw Error('invalid local OAuth client');
   return data.clientSecret;
  }catch{throw safeError('GOOGLE_OWNER_DESKTOP_CLIENT_CORRUPTED');}
 }
 provisionFromFile(filePath){
  if(!this.canProvision())throw safeError('GOOGLE_OWNER_SECURE_STORAGE_UNAVAILABLE');
  const name=path.resolve(String(filePath||''));
  if(path.extname(name).toLowerCase()!=='.json')throw safeError('GOOGLE_OWNER_CLIENT_JSON_REQUIRED');
  const info=fs.statSync(name);
  if(!info.isFile()||info.size<100||info.size>16384)
   throw safeError('GOOGLE_OWNER_CLIENT_JSON_INVALID');
  let client;
  try{client=JSON.parse(fs.readFileSync(name,'utf8')).installed;}
  catch{throw safeError('GOOGLE_OWNER_CLIENT_JSON_INVALID');}
  if(client?.client_id!==this.clientId||
     typeof client.client_secret!=='string'||client.client_secret.length<8)
    throw safeError('GOOGLE_OWNER_DESKTOP_CLIENT_MISMATCH');
  fs.mkdirSync(this.dir,{recursive:true});
  const bytes=this.safeStorage.encryptString(JSON.stringify({
   clientId:this.clientId,clientSecret:client.client_secret
  }));
  const tmp=this.clientFile()+'.new';
  fs.writeFileSync(tmp,bytes,{mode:0o600});
  fs.renameSync(tmp,this.clientFile());
  return {configured:true};
 }
 file(){return path.join(this.dir,'google-owner-drive-authorization.dpapi');}
 async refresh(){
  if(!this.available())throw safeError('GOOGLE_OWNER_WINDOWS_SECURE_STORAGE_UNAVAILABLE');
  if(!fs.existsSync(this.file()))return null;
  let state;
  try{
   state=JSON.parse(this.safeStorage.decryptString(fs.readFileSync(this.file())));
   if(state.owner!==OWNER_EMAIL||!state.refreshToken||state.clientId!==this.clientId)
    throw Error('wrong token owner/client');
  }catch{throw safeError('GOOGLE_OWNER_STORED_GRANT_INVALID');}
  const result=await googleToken(await this.fetcher(TOKEN_URL,{
   method:'POST',
   headers:{'content-type':'application/x-www-form-urlencoded'},
   body:new URLSearchParams({client_id:this.clientId,
    client_secret:this.clientSecret(),refresh_token:state.refreshToken,grant_type:'refresh_token'}),
   redirect:'error',signal:AbortSignal.timeout(20000)
  }));
  await verifyOwner(result.access_token,this.fetcher);
  this.token=result.access_token;
  this.expiresAt=Date.now()+Number(result.expires_in)*1000;
  return {accessToken:this.token,expiresAt:this.expiresAt};
 }
 async authorize(interactive=false){
  if(!this.available())throw safeError('GOOGLE_OWNER_DESKTOP_OAUTH_UNAVAILABLE');
  if(this.token && this.expiresAt>Date.now()+EXPIRY_GUARD_MS)
   return {accessToken:this.token,expiresAt:this.expiresAt};
  if(this.inFlight)return this.inFlight;
  this.inFlight=(async()=>{
   try{
    const restored=await this.refresh();
    if(restored)return restored;
   }catch{
    if(!interactive)return null;
   }
   if(!interactive)return null;
   const result=await interactiveOwnerGrant({
    clientId:this.clientId,clientSecret:this.clientSecret(),
    openExternal:this.openExternal,fetcher:this.fetcher
   });
   if(!result.refreshToken)throw safeError('GOOGLE_OWNER_REFRESH_GRANT_MISSING');
   fs.mkdirSync(this.dir,{recursive:true});
   const bytes=this.safeStorage.encryptString(JSON.stringify({
    owner:OWNER_EMAIL,clientId:this.clientId,
    refreshToken:result.refreshToken
   }));
   const tmp=this.file()+'.new';
   fs.writeFileSync(tmp,bytes,{mode:0o600});
   fs.renameSync(tmp,this.file());
   this.token=result.token;
   this.expiresAt=result.expiresAt;
   return {accessToken:this.token,expiresAt:this.expiresAt};
  })();
  try{return await this.inFlight;}
  finally{this.inFlight=null;}
 }
}
module.exports={OwnerGoogleDesktopGrant,interactiveOwnerGrant,verifyOwner,validClient};
