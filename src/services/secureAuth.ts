import type {SystemUser} from '../types';
import {fetchWithSyncDeadline} from '../sync-next/requestDeadline';
import activeServer from '../../config/active-server.json';

const STORED_LOGIN_KEY='lobnan_offline_encrypted_login_v1';
export const AUTH_TOKEN_KEY='lobnan_postgres_user_session';
const TOKEN_EXPIRY_KEY='lobnan_postgres_user_session_expires';
const SESSION_ACTOR_KEY='lobnan_postgres_session_actor_id';
const SESSION_PROFILE_KEY='lobnan_postgres_session_profile_v1';
const LOCAL_CREDENTIAL_MAX_AGE=30*24*60*60*1000;
const encode=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes)));
const decode=value=>Uint8Array.from(atob(value),c=>c.charCodeAt(0));
type OfflineBridge={readOfflineAuth?:(key:string)=>Promise<string|null>;writeOfflineAuth?:(key:string,value:string)=>Promise<boolean>};
const offlineBridge=()=> (globalThis as unknown as {electronAPI?:OfflineBridge}).electronAPI;
const normalizeIdentity=(v:string)=>v.trim().toLowerCase();
async function offlineKey(identifier:string){const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(normalizeIdentity(identifier)));return 'offline:'+Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');}
async function writeOfflineEnvelope(identifier:string,serialized:string){const key=await offlineKey(identifier),bridge=offlineBridge();if(bridge?.writeOfflineAuth){if(await bridge.writeOfflineAuth(key,encode(new TextEncoder().encode(serialized)))!==true)throw Error('OFFLINE_SQLITE_WRITE_FAILED');}else localStorage.setItem(STORED_LOGIN_KEY+':'+key,serialized);}
async function readOfflineEnvelope(identifier:string){const key=await offlineKey(identifier),bridge=offlineBridge();if(bridge?.readOfflineAuth){const data=await bridge.readOfflineAuth(key);if(data)return new TextDecoder().decode(decode(data));}return localStorage.getItem(STORED_LOGIN_KEY+':'+key)||localStorage.getItem(STORED_LOGIN_KEY);}

export function secureLoginEnabled():boolean {
  return import.meta.env?.VITE_SYNC_LOGIN_MODE==='users';
}
export function publicSyncApiUrl():string {
  // The address is owned by one reviewed config file; screens and installers
  // never choose independent backends or fallback to a second hostname.
  const url=String(activeServer.apiOrigin||'');
  if(!/^https:\/\//.test(url))throw new Error('SECURE_SYNC_API_MUST_USE_HTTPS');
  return url;
}
export function accountCompatibilityStorageKey(){
  const base='alnoor_press_accounting_v1';
  return secureLoginEnabled()?base+'_account_'+encodeURIComponent(getCurrentSessionActorId()):base;
}
/** An advisory local outbox owner. PostgreSQL authenticates every request independently. */
export function getCurrentSessionActorId(): string {
  try{return sessionStorage.getItem(SESSION_ACTOR_KEY)||'';}catch{return '';}
}
/**
 * Public identity for this tab, supplied only by a successful PostgreSQL
 * login response (or the authenticated encrypted offline unlock). Never
 * infer identity from the last selected user in localStorage/IndexedDB.
 */
export function getCurrentSessionProfile():SystemUser|null {
  try {
    const id=getCurrentSessionActorId();
    if(!id || !getCurrentSessionToken())return null;
    const raw=sessionStorage.getItem(SESSION_PROFILE_KEY);
    if(!raw)return null;
    const profile=JSON.parse(raw) as SystemUser;
    if(!profile || profile.id!==id || profile.status!=='active' ||
       typeof profile.fullName!=='string' || typeof profile.roleId!=='string')
      return null;
    return profile;
  }catch{return null;}
}
function bindCurrentSessionProfile(user:SystemUser){
  if(!user?.id || getCurrentSessionActorId()!==user.id)
    throw new Error('POSTGRES_SESSION_ACTOR_MISMATCH');
  // The auth API strips passwordHash and other secrets; never cache passwords.
  const {password,...profile}=user;
  sessionStorage.setItem(SESSION_PROFILE_KEY,JSON.stringify(profile));
}
export function getCurrentSessionToken():string {
  try {
    const expiry=Number(sessionStorage.getItem(TOKEN_EXPIRY_KEY)||0);
    if(Date.now()>=expiry){sessionStorage.removeItem(AUTH_TOKEN_KEY);return '';}
    return sessionStorage.getItem(AUTH_TOKEN_KEY)||'';
  }catch{return '';}
}
export function isZrokApi(url:string):boolean{
  try{return new URL(url).hostname.endsWith('.shares.zrok.io');}catch{return false;}
}
export function authHeaders(url:string,token=getCurrentSessionToken()):Record<string,string> {
  return {
    ...(token?{Authorization:'Bearer '+token}:{}),
    ...(isZrokApi(url)?{'skip_zrok_interstitial':'1'}:{})
  };
}
function storeSession(token:string,expiresInSeconds:number) {
  if(!token||!Number.isFinite(expiresInSeconds)||expiresInSeconds<=0)throw Error('INVALID_AUTH_SESSION');
  sessionStorage.setItem(AUTH_TOKEN_KEY,token);
  sessionStorage.setItem(TOKEN_EXPIRY_KEY,String(Date.now()+expiresInSeconds*1000));
}
async function makeAesKey(password:string,salt:Uint8Array){
  const imported=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),
    'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',salt:new Uint8Array(salt),iterations:250000,hash:'SHA-256'},
    imported,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
async function cacheOfflineLogin(password:string,user:SystemUser,token:string,expiresInSeconds:number){
  if(!crypto?.subtle || !password)return;
  const salt=crypto.getRandomValues(new Uint8Array(16));
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const key=await makeAesKey(password,salt);
  if(getCurrentSessionToken()!==token)return;
  const expiresAt=Math.min(Number(sessionStorage.getItem(TOKEN_EXPIRY_KEY)),Date.now()+Math.min(LOCAL_CREDENTIAL_MAX_AGE,expiresInSeconds*1000));
  const {password:_password,...safeUser}=user;
  const body=JSON.stringify({user:safeUser,token,expiresAt});
  const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,
    new TextEncoder().encode(body));
  const serialized=JSON.stringify({salt:encode(salt),iv:encode(iv),data:encode(encrypted),lastVerified:Date.now()});
  for(const identity of new Set([user.username,user.email].filter(Boolean).map(x=>normalizeIdentity(String(x))))){
    if(getCurrentSessionToken()!==token)return;
    await writeOfflineEnvelope(identity,serialized);
  }
}
export async function loginOnline(identifier:string,password:string,expected?:{user:SystemUser;generation:number}):Promise<SystemUser>{
  const base=publicSyncApiUrl();
  const response=await fetchWithSyncDeadline(base+'/api/v1/auth/login',{
    method:'POST',
    headers:{'Content-Type':'application/json',...authHeaders(base,'')},
    body:JSON.stringify({identifier,password}),
    cache:'no-store'
  },12000);
  if(!response.ok){
    if(response.status===429)throw Error('AUTH_RATE_LIMIT');
    if(response.status===401)throw Error('BAD_USERNAME_OR_PASSWORD');
    throw Error('AUTH_HTTP_'+response.status);
  }
  const payload=await response.json();
  if(!payload?.user?.id||typeof payload.token!=='string')throw Error('INVALID_AUTH_REPLY');
  const user=payload.user as SystemUser;
  if(user.status!=='active'||typeof user.id!=='string'||typeof user.roleId!=='string'||!user.roleId||
     typeof user.fullName!=='string'||(user.allowedBranchIds!==undefined&&!Array.isArray(user.allowedBranchIds)))
    throw Error('INVALID_AUTH_REPLY');
  if(expected){
    if(expected.generation!==generation||!getCurrentSessionToken())throw Error('SESSION_SUPERSEDED');
    if(!sameAccess(expected.user,user))throw Error('SESSION_ACCESS_CHANGED');
  }else{generation++;recheck=undefined;}
  const expires=Number(payload.expiresInSeconds||0);
  storeSession(payload.token,expires);
  sessionStorage.setItem(SESSION_ACTOR_KEY,user.id);
  bindCurrentSessionProfile(user);
  try{localStorage.removeItem(blockKey(user.id));}catch{}
  // Offline unlock is available only AFTER this successful server login.
  // The opaque server token is encrypted at rest using this device's password.
  try{await cacheOfflineLogin(password,user,payload.token,expires);}
  catch(err){console.warn('Secure offline sign-in unavailable on this device',err);}
  return user;
}
/** A tunnel may remain reachable while the actual PostgreSQL host is offline.
 * Only transport failures permit a previously enrolled local unlock.
 * Never treat authentication denial, rate limiting or unexpected replies as offline.
 */
export function isOfflineLoginTransportFailure(error:unknown):boolean{
  return error instanceof TypeError || (error instanceof Error&& /^(?:Error invoking remote method 'lobnan:sync-api-fetch': (?:Error: )?DESKTOP_API_TRANSPORT_UNAVAILABLE|Error invoking remote method 'lobnan:sync-api-fetch': TypeError: fetch failed|Error invoking remote method 'lobnan:sync-api-fetch': TimeoutError: The operation was aborted due to timeout|DESKTOP_API_TRANSPORT_UNAVAILABLE)$/.test(error.message)) ||
    (error instanceof Error && /^(LOCAL_SYNC_HTTP_TIMEOUT|AUTH_HTTP_(502|503|504))$/.test(error.message));
}
export async function loginOffline(identifier:string,password:string):Promise<SystemUser>{
  if(!globalThis.crypto?.subtle)throw Error('OFFLINE_CRYPTO_UNAVAILABLE');
  let serialized;try{serialized=await readOfflineEnvelope(identifier);}catch{throw Error("OFFLINE_LOCAL_STORAGE_UNAVAILABLE");}
  if(!serialized)throw Error('OFFLINE_LOGIN_NOT_ENROLLED');
  let cached;try{cached=JSON.parse(serialized);}catch{throw Error("OFFLINE_CACHE_INVALID");}
  if(!Number.isFinite(cached.lastVerified)||Date.now()-cached.lastVerified>LOCAL_CREDENTIAL_MAX_AGE)
    throw Error('OFFLINE_LOGIN_EXPIRED');
  if(!crypto?.subtle)throw Error('OFFLINE_CRYPTO_UNAVAILABLE');
  let decrypted;
  try{
    const key=await makeAesKey(password,decode(cached.salt));
    decrypted=await crypto.subtle.decrypt({name:'AES-GCM',iv:decode(cached.iv)},key,
      decode(cached.data));
  }catch{throw Error('BAD_USERNAME_OR_PASSWORD');}
  const payload=JSON.parse(new TextDecoder().decode(decrypted));
  const user=payload.user as SystemUser;
  const identities=[user.username,user.email].filter(Boolean).map(x=>String(x).trim().toLowerCase());
  if(user.status!=='active'||!identities.includes(identifier.trim().toLowerCase()))
    throw Error('BAD_USERNAME_OR_PASSWORD');
  if(!user.id||!user.roleId||typeof user.fullName!=='string'||typeof payload.token!=='string'||
     !Number.isFinite(payload.expiresAt)||payload.expiresAt<=Date.now()||
     cached.lastVerified>Date.now()||localStorage.getItem(blockKey(user.id)))
    throw Error('OFFLINE_LOGIN_EXPIRED');
  const seconds=Math.floor((payload.expiresAt-Date.now())/1000);
  if(seconds<=0||!payload.token)throw Error("OFFLINE_LOGIN_EXPIRED");
  if(seconds>0 && payload.token){
    generation++;
    storeSession(payload.token,seconds);
    sessionStorage.setItem(SESSION_ACTOR_KEY,user.id);
    bindCurrentSessionProfile(user);
  }
  // Do not rewrite the encrypted cache on unlock or extend its expiry.
  return user;
}
export function clearSession(){
  sessionStorage.removeItem(SESSION_ACTOR_KEY);
  generation++;
  recheck=undefined;
  sessionStorage.removeItem(SESSION_PROFILE_KEY);
  sessionStorage.removeItem(AUTH_TOKEN_KEY);
  sessionStorage.removeItem(TOKEN_EXPIRY_KEY);
}

let generation=0;
let recheck:Promise<void>|undefined;
const blockKey=(id:string)=>'lobnan_offline_denied_v1_'+id;
export const sessionInvalidated='lobnan-session-invalidated';
export function sameAccess(a:SystemUser,b:SystemUser):boolean{
  if(!a||!b||a.status!=='active'||b.status!=='active')return false;
  const fields=(u:SystemUser)=>[u.id,u.username,u.email,u.roleId,u.companyId,u.employeeId,
    u.defaultBranchId,[...(u.allowedBranchIds||[])].sort(),u.allowedPriceTier,u.defaultPriceTier,
    u.shareDriveAttachments,Object.entries(u.customPermissions||{}).sort(([x],[y])=>x.localeCompare(y))];
  return JSON.stringify(fields(a))===JSON.stringify(fields(b));
}
export function sameRoleAccess(a:any,b:any):boolean{
  if(!a||!b||a.id!==b.id||a.code!==b.code||!a.permissions||!b.permissions)return false;
  const sorted=(v:Record<string,unknown>)=>Object.entries(v).sort(([x],[y])=>x.localeCompare(y));
  return JSON.stringify(sorted(a.permissions))===JSON.stringify(sorted(b.permissions));
}
export function invalidateSession(token:string){
  if(!token||token!==sessionStorage.getItem(AUTH_TOKEN_KEY))return;
  const user=getCurrentSessionProfile();
  if(user){
    try{localStorage.setItem(blockKey(user.id),'1');}catch{}
    // Also invalidate the native cache across a renderer profile reset.
    for(const alias of [user.username,user.email]){
      if(alias)void writeOfflineEnvelope(alias,'{"revoked":true}').catch(()=>{});
    }
  }
  clearSession();
  if(typeof window!=='undefined')window.dispatchEvent(new Event(sessionInvalidated));
}
export class OfflineUnlockUnavailable extends Error {
  readonly name='OfflineUnlockUnavailable';
  constructor(public readonly localError:Error,public readonly serverError:unknown){
    super(localError.message,{cause:serverError});
  }
}
export function waitForLoginCheck(){return recheck??Promise.resolve();}
export async function loginLocalFirst(identifier:string,password:string,
  verifiedCache:(user:SystemUser)=>Promise<boolean> = async user=>{
    const {verifyLocalLoginCache}=await import('../data/dataRuntime');
    return verifyLocalLoginCache(user);
  }):Promise<SystemUser>{
  let user:SystemUser;
  try{
    user=await loginOffline(identifier,password);
    let verified:boolean;
    try{verified=await verifiedCache(user);}
    catch(cause){
      if(cause instanceof Error&&cause.message==='OFFLINE_ACCOUNT_SETUP_REQUIRED')throw cause;
      throw Error('OFFLINE_LOCAL_STORAGE_UNAVAILABLE',{cause});
    }
    if(!verified||getCurrentSessionProfile()?.id!==user.id)throw Error('OFFLINE_CACHE_INVALID');
  }catch(error){
    clearSession();
    if(typeof navigator!=='undefined'&&navigator.onLine===false)throw error;
    // Only a fresh successful server login can enroll a device or renew an expired session.
    // If the gateway is unavailable, report WHY the local unlock failed instead
    // of hiding that failure behind an unrelated HTTP 502.
    try{return await loginOnline(identifier,password);}
    catch(serverError){
      if(isOfflineLoginTransportFailure(serverError)&&error instanceof Error)
        throw new OfflineUnlockUnavailable(error,serverError);
      throw serverError;
    }
  }
  if(typeof navigator==='undefined'||navigator.onLine!==false){
    // A deliberate logout can invalidate the old bearer. Renew from this
    // submission only. Never retain the password for an automatic retry.
    const started=generation;
    recheck=loginOnline(identifier,password,{user,generation:started}).then(()=>{},error=>{
      if(started!==generation||isOfflineLoginTransportFailure(error))return;
      invalidateSession(getCurrentSessionToken());
    });
  }
  return user;
}
