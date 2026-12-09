/** Scanner-only local state. Never store staff login or ledger data. */
export const PHONE_TRUST_KEY='lobnan_scanner_trusted_phone_v1';
export const PHONE_QUEUE_KEY='lobnan_scanner_pending_v1';
export const MAX_OFFLINE_SCANS=120;
const token=/^[A-Za-z0-9_-]{20,110}$/;
const safeApi=(value:unknown):value is string=>{
  if(typeof value!=='string')return false;
  try{
    const u=new URL(value);
    return u.protocol==='https:'&&u.origin===value&&!u.username&&!u.password&&
      u.pathname==='/'&&!u.search&&!u.hash;
  }catch{return false;}
};
export type PhoneTrust={api:string;trustedDeviceId:string;trustedDeviceToken:string};
export type StoredScan={
  id:string;code:string;createdAt:number;phase:'queued'|'sent';
  sessionId?:string;deviceId?:string;attemptAt?:number;
};
type StorageLike=Pick<Storage,'getItem'|'setItem'|'removeItem'>;
const defaultStore=():StorageLike|null=>{
  try{return typeof localStorage!=='undefined'?localStorage:null;}catch{return null;}
};
export function readPhoneTrust(store:StorageLike|null=defaultStore()):PhoneTrust|null{
  try{
    const saved=JSON.parse(store?.getItem(PHONE_TRUST_KEY)||'null');
    if(!saved||!safeApi(saved.api)||!token.test(saved.trustedDeviceId)||
       !token.test(saved.trustedDeviceToken)||saved.trustedDeviceToken.length<40)return null;
    return {api:saved.api,trustedDeviceId:saved.trustedDeviceId,trustedDeviceToken:saved.trustedDeviceToken};
  }catch{return null;}
}
export function savePhoneTrust(value:PhoneTrust,store:StorageLike|null=defaultStore()):boolean{
  if(!safeApi(value.api)||!token.test(value.trustedDeviceId)||
     !token.test(value.trustedDeviceToken)||value.trustedDeviceToken.length<40)return false;
  try{store?.setItem(PHONE_TRUST_KEY,JSON.stringify(value));return Boolean(store);}
  catch{return false;}
}
export function forgetPhoneTrust(store:StorageLike|null=defaultStore()):void{
  try{store?.removeItem(PHONE_TRUST_KEY);}catch{}
}
export function readPendingScans(trustedDeviceId:string,store:StorageLike|null=defaultStore()):StoredScan[]{
  try{
    if(!token.test(trustedDeviceId))return [];
    const value=JSON.parse(store?.getItem(PHONE_QUEUE_KEY)||'null');
    if(!value||value.trustedDeviceId!==trustedDeviceId||!Array.isArray(value.scans))return [];
    return value.scans.slice(0,MAX_OFFLINE_SCANS).filter((s:StoredScan)=>
      s&&typeof s.id==='string'&&token.test(s.id)&&
      typeof s.code==='string'&&s.code.length>0&&s.code.length<=128&&
      !/[\x00-\x1f\x7f]/.test(s.code)&&
      Number.isFinite(s.createdAt)&&
      (s.phase==='queued'||s.phase==='sent')
    );
  }catch{return [];}
}
export function savePendingScans(trustedDeviceId:string,scans:StoredScan[],store:StorageLike|null=defaultStore()):boolean{
  if(!token.test(trustedDeviceId)||scans.length>MAX_OFFLINE_SCANS)return false;
  try{store?.setItem(PHONE_QUEUE_KEY,JSON.stringify({trustedDeviceId,scans}));return Boolean(store);}
  catch{return false;}
}
/** Do not silently reapply an uncertain scan to another cashier session/device. */
export function canAutoSendScan(scan:StoredScan,sessionId:string,deviceId:string,now=Date.now()):boolean{
  if(scan.phase==='sent')
    return scan.sessionId===sessionId&&scan.deviceId===deviceId&&
      now-Number(scan.attemptAt||0)>=4500;
  return now-scan.createdAt<=30*60*1000;
}
