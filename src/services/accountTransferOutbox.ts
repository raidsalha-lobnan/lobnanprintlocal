import type {AccountTransferPartyType,AccountTransferBalanceSide,DebtClearingRecord,ExpenseItem} from '../types';
import type {ClearingSaveAction} from '../utils/clearingActions';
import {authHeaders,getCurrentSessionActorId,getCurrentSessionToken,publicSyncApiUrl} from './secureAuth';
import {CASH_SUPPLIER_ID} from '../utils/cashSupplier';
import {durableWriteTransaction} from '../sync-next/durableWriteTransaction';

export type TransferEndpoint={type:AccountTransferPartyType;id:string;subCustomerId?:string};
export type TransferRequest={requestId:string;date:string;discountContract?:1;sourceDiscount?:number;targetDiscount?:number;source:TransferEndpoint;target:TransferEndpoint;amount:number;balanceSide:AccountTransferBalanceSide;reason:string;notes:string;replacesId?:string;newExpense?:Omit<ExpenseItem,'id'|'createdAt'>}|{requestId:string;date:string;discountContract?:1;reversesId:string;reason:string;notes:string};
export type TransferJob={
 actor:string;request:TransferRequest;action:ClearingSaveAction;createdAt:number;
 state:'queued'|'retry'|'review'|'confirmed';attempts:number;nextAttemptAt:number;
 lease?:{id:string;until:number};error?:string;record?:DebtClearingRecord;confirmedAt?:number;dismissed?:boolean;cashSupplierRecoveryTried?:boolean;
};
export const transferQueueEvent='lobnan:account-transfer-outbox';
const DB='lobnan-account-transfer-outbox-v1',STORE='requests';
const idOk=(id:unknown)=>typeof id==='string'&&/^[-a-zA-Z0-9_]{12,100}$/.test(id);
const legacyKey=(actor:string)=>'lobnan_account_transfer_pending_v2:'+actor;
export const legacyTransferKey=legacyKey;
function notify(){if(typeof window!=='undefined')window.dispatchEvent(new Event(transferQueueEvent));}
function requireRequest(request:TransferRequest){
 const endpoint=(p:TransferEndpoint)=>p&&typeof p.id==='string'&&['customer','supplier','employee','expense'].includes(p.type);
 if(!request||!idOk(request.requestId)||typeof request.date!=='string'||typeof request.reason!=='string'||typeof request.notes!=='string'||
   ('reversesId' in request?typeof request.reversesId!=='string':!endpoint(request.source)||!endpoint(request.target)||!Number.isFinite(request.amount)||!['debit','credit'].includes(request.balanceSide)))throw Error('TRANSFER_REQUEST_INVALID');
}
function stable(value:unknown):string{
 if(value===null||typeof value!=='object')return JSON.stringify(value)??'null';
 if(Array.isArray(value))return '['+value.map(stable).join(',')+']';
 const obj=value as Record<string,unknown>;
 return '{'+Object.keys(obj).sort().filter(k=>obj[k]!==undefined).map(k=>JSON.stringify(k)+':'+stable(obj[k])).join(',')+'}';
}
function intent(request:TransferRequest){const {requestId,...rest}=request;return stable(rest);}
export function transferOriginal(request:TransferRequest){return 'reversesId' in request?request.reversesId:request.replacesId;}
export function isTransferUnconfirmed(row:TransferJob){return row.state!=='confirmed';}
function open():Promise<IDBDatabase>{
 return new Promise((resolve,reject)=>{
  const request=indexedDB.open(DB,1);let timedOut=false;
  const timer=setTimeout(()=>{timedOut=true;reject(Error('TRANSFER_STORAGE_TIMEOUT'));},5000);
  request.onupgradeneeded=()=>{const s=request.result.createObjectStore(STORE,{keyPath:['actor','request.requestId']});s.createIndex('actor','actor');};
  request.onsuccess=()=>{clearTimeout(timer);if(timedOut)request.result.close();else resolve(request.result);};
  request.onerror=()=>{clearTimeout(timer);reject(request.error??Error('TRANSFER_STORAGE_FAILED'));};
  request.onblocked=()=>{clearTimeout(timer);timedOut=true;reject(Error('TRANSFER_STORAGE_BLOCKED'));};
 });
}
const req=<T>(r:IDBRequest<T>)=>new Promise<T>((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
async function transact<T>(write:boolean,fn:(store:IDBObjectStore)=>Promise<T>):Promise<T>{
 const db=await open();
 try{
  const tx=write?durableWriteTransaction(db,STORE):db.transaction(STORE,'readonly');
  const done=new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error??Error('TRANSFER_STORAGE_ABORTED'));tx.onerror=()=>reject(tx.error??Error('TRANSFER_STORAGE_FAILED'));});
  // Observe immediately if an IDB request aborts before fn awaits the transaction.
  void done.catch(()=>{});
  try{const result=await fn(tx.objectStore(STORE));await done;return result;}
  catch(e){try{tx.abort();}catch{}await done.catch(()=>{});throw e;}
 }finally{db.close();}
}
const rows=(s:IDBObjectStore,actor:string)=>req(s.index('actor').getAll(actor)) as Promise<TransferJob[]>;
const oldest=(a:TransferJob,b:TransferJob)=>a.createdAt-b.createdAt||a.request.requestId.localeCompare(b.request.requestId);
export async function listAccountTransfers(actor:string):Promise<TransferJob[]>{
 if(!actor)return [];
 return (await transact(false,s=>rows(s,actor))).sort(oldest);
}
export async function enqueueAccountTransfer(actor:string,request:TransferRequest,action:ClearingSaveAction,legacy=false):Promise<TransferJob>{
 if(!actor||actor==='session-not-verified')throw Error('SESSION_LOGIN_REQUIRED');
 requireRequest(request);
 // Store the exact JSON that will be sent; ID and fields never change on retry.
 const wire=JSON.parse(JSON.stringify(request)) as TransferRequest;
 const row=await transact(true,async s=>{
  const prior=await rows(s,actor);
  const same=prior.find(x=>x.request.requestId===wire.requestId);
  if(same){if(stable(same.request)!==stable(wire))throw Error('TRANSFER_REQUEST_ID_REUSED');return same;}
  if(!legacy){
   const duplicate=prior.find(x=>isTransferUnconfirmed(x)&&intent(x.request)===intent(wire));
   if(duplicate)return duplicate;
   const original=transferOriginal(wire);
   if(original&&prior.some(x=>transferOriginal(x.request)===original))throw Error('TRANSFER_ORIGINAL_ALREADY_QUEUED');
  }
  const createdAt=prior.reduce((latest,x)=>Math.max(latest,x.createdAt+1),Date.now());
  const job:TransferJob={actor,request:wire,action,createdAt,state:'queued',attempts:0,nextAttemptAt:0};
  await req(s.add(job));return job;
 });
 notify();return row;
}
/** Copy the pre-upgrade single pending entry before removing its localStorage
 * key. Never deduplicate a legacy ID by its content; it may already be committed. */
export async function migrateLegacyTransfer(actor:string,storage:Pick<Storage,'getItem'|'removeItem'>=localStorage){
 if(!actor||actor==='session-not-verified')return;
 const key=legacyKey(actor),raw=storage.getItem(key);
 if(raw===null)return;
 let request:TransferRequest;
 try{request=JSON.parse(raw);requireRequest(request);}catch{throw Error('TRANSFER_LEGACY_REQUEST_UNREADABLE');}
 await enqueueAccountTransfer(actor,request,'save',true);
 if(storage.getItem(key)===raw)storage.removeItem(key);
}
export async function claimAccountTransfer(actor:string,now=Date.now()):Promise<TransferJob|undefined>{
 const row=await transact(true,async s=>{
  const all=(await rows(s,actor)).sort(oldest);
  // One in-flight operation per actor across windows. A crashed worker's
  // expired lease is reclaimable; PostgreSQL also enforces the immutable ID.
  if(all.some(x=>isTransferUnconfirmed(x)&&x.lease&&x.lease.until>now))return;
  const first=all.find(x=>x.state==='queued'||x.state==='retry');
  if(!first||first.nextAttemptAt>now)return;
  const job:TransferJob={...first,attempts:first.attempts+1,lease:{id:crypto.randomUUID(),until:now+120000}};
  await req(s.put(job));return job;
 });
 if(row)notify();return row;
}
export type TransferOutcome={state:'confirmed';record:DebtClearingRecord}|{state:'retry'|'review';error:string};
export function transferBackoff(attempts:number){return Math.min(120000,3000*2**Math.min(Math.max(0,attempts-1),6));}
export async function finishAccountTransfer(job:TransferJob,outcome:TransferOutcome,now=Date.now()):Promise<boolean>{
 if(outcome.state==='confirmed'&&!verifiedTransferReceipt(job.request,{commandId:'account-transfer-'+job.request.requestId,record:outcome.record}))outcome={state:'retry',error:'ACCOUNT_TRANSFER_RECEIPT_MISMATCH'};
 const changed=await transact(true,async s=>{
  const current=await req(s.get([job.actor,job.request.requestId])) as TransferJob|undefined;
  if(!current||current.lease?.id!==job.lease?.id||!job.lease||current.state==='confirmed')return false;
  const next:TransferJob=outcome.state==='confirmed'
   ?{...current,state:'confirmed',record:outcome.record,confirmedAt:now,lease:undefined,error:undefined,nextAttemptAt:0}
   :{...current,state:outcome.state,error:outcome.error,lease:undefined,nextAttemptAt:now+transferBackoff(current.attempts)};
  await req(s.put(next));return true;
 });
 if(changed)notify();return changed;
}
export async function retryAccountTransfer(actor:string,id:string){
 await transact(true,async s=>{
  const row=await req(s.get([actor,id])) as TransferJob|undefined;
  if(row&&row.state!=='confirmed'&&(!row.lease||row.lease.until<=Date.now()))await req(s.put({...row,state:'queued',nextAttemptAt:0,lease:undefined}));
 });
 notify();
}
// V1.1.777 could misclassify this dedicated supplier as the protected cash
// customer. Reopen only matching immutable requests, once, after the actual
// server advertises the new narrow accounting contract. Other reviews stay put.
const cashSupplierReview=(row:TransferJob)=>row.state==='review'&&!row.cashSupplierRecoveryTried&&
 ['CASH_CUSTOMER_IMMUTABLE','CASH_SUPPLIER_IMMUTABLE'].includes(row.error||'')&&
 'source' in row.request&&[row.request.source,row.request.target].some(p=>p.type==='supplier'&&p.id===CASH_SUPPLIER_ID);
export async function recoverCashSupplierReviews(actor:string,serverSupports:boolean){
 if(!actor||!serverSupports)return 0;
 const changed=await transact(true,async s=>{
  let count=0;
  for(const row of await rows(s,actor)){
   if(!cashSupplierReview(row)||row.lease&&row.lease.until>Date.now())continue;
   await req(s.put({...row,cashSupplierRecoveryTried:true,state:'queued',nextAttemptAt:0,lease:undefined,error:undefined}));
   count++;
  }
  return count;
 });
 if(changed)notify();
 return changed;
}
export async function dismissConfirmedTransfer(actor:string,id:string){
 await transact(true,async s=>{
  const row=await req(s.get([actor,id])) as TransferJob|undefined;
  if(row?.state==='confirmed')await req(s.put({...row,dismissed:true})); // retain ID / receipt as a tombstone
 });
 notify();
}
export function verifiedTransferReceipt(request:TransferRequest,result:unknown):DebtClearingRecord|undefined{
 if(!result||typeof result!=='object')return;
 const reply=result as {commandId?:string;record?:DebtClearingRecord},r=reply.record;
 if(reply.commandId!=='account-transfer-'+request.requestId||r?.id!=='clr-transfer-'+request.requestId||
  ![2,3].includes(r.transferVersion??0)||r.journalEntryId!=='entry-'+r.id||!r.clearingNumber||r.date!==request.date)return;
 if('reversesId' in request){if(r.reversesId!==request.reversesId)return;}
 else if(r.sourceId!==request.source.id||r.sourceType!==request.source.type||
  r.targetType!==request.target.type||(!r.targetId||(request.target.id!=='new-expense'&&r.targetId!==request.target.id))||
  (r.sourceSubCustomerId??'')!==(request.source.subCustomerId??'')||
  (r.targetSubCustomerId??'')!==(request.target.subCustomerId??'')||
  r.balanceSide!==request.balanceSide||(r.replacesId??'')!==(request.replacesId??'')||
  (request.target.type==='expense'?r.expenseNativeAmount:r.amount)!==Math.round(request.amount*100)/100||
  (r.sourceDiscount??0)!==Math.round((request.sourceDiscount??0)*100)/100||(r.targetDiscount??0)!==Math.round((request.targetDiscount??0)*100)/100)return;
 return r;
}
export function classifyTransferFailure(status:number,code:string):TransferOutcome{
 const error=code==='NOT_FOUND'&&status===404?'ACCOUNT_TRANSFER_ROUTE_UNAVAILABLE':code||'HTTP_'+status;
 // Only explicit permanent rejections require review. Unknown network failures,
 // overload, expired sessions and missing upgraded routes keep retrying.
 const review=status>=400&&status<500&&![401,404,408,425,429].includes(status);
 return {state:review?'review':'retry',error};
}
const sessionMatches=(actor:string)=>getCurrentSessionActorId()===actor&&!!getCurrentSessionToken();
async function send(job:TransferJob):Promise<TransferOutcome>{
 if(!sessionMatches(job.actor))return {state:'retry',error:'SESSION_LOGIN_REQUIRED'};
 const controller=new AbortController();let timedOut=false;
 const timer=setTimeout(()=>{timedOut=true;controller.abort();},25000);
 try{
  const base=publicSyncApiUrl(),token=getCurrentSessionToken();
  if(!token||getCurrentSessionActorId()!==job.actor)return {state:'retry',error:'SESSION_LOGIN_REQUIRED'};
  const response=await fetch(base+'/api/v1/account-transfers'+(job.request.discountContract===1?'/discounts-v1':''),{
   method:'POST',headers:{...authHeaders(base,token),'Content-Type':'application/json'},body:JSON.stringify(job.request),cache:'no-store',signal:controller.signal
  });
  const value=await response.json().catch(()=>null);
  if(!response.ok)return classifyTransferFailure(response.status,typeof value?.code==='string'?value.code.slice(0,200):'');
  const record=verifiedTransferReceipt(job.request,value);
  return record?{state:'confirmed',record}:{state:'retry',error:'ACCOUNT_TRANSFER_RECEIPT_MISMATCH'};
 }catch(e){
  return {state:'retry',error:timedOut?'LOCAL_SYNC_HTTP_TIMEOUT':e instanceof Error?e.message.slice(0,200):'TRANSFER_NETWORK_ERROR'};
 }finally{clearTimeout(timer);}
}
type DrainOptions={canSend:()=>boolean;send:(job:TransferJob)=>Promise<TransferOutcome>;onConfirmed?:()=>void;limit?:number};
/** Small serial batches. A review item no longer blocks other operations.
 * No local financial balance changes are made; the canonical sync pulls them. */
export async function drainAccountTransfers(actor:string,options:DrainOptions){
 for(let i=0;i<(options.limit??3)&&options.canSend();i++){
  const job=await claimAccountTransfer(actor);
  if(!job)return;
  let outcome:TransferOutcome;
  try{outcome=options.canSend()?await options.send(job):{state:'retry',error:'SESSION_LOGIN_REQUIRED'};}
  catch{outcome={state:'retry',error:'TRANSFER_NETWORK_ERROR'};}
  if(outcome.state==='confirmed'&&!verifiedTransferReceipt(job.request,{commandId:'account-transfer-'+job.request.requestId,record:outcome.record}))outcome={state:'retry',error:'ACCOUNT_TRANSFER_RECEIPT_MISMATCH'};
  if(await finishAccountTransfer(job,outcome)&&outcome.state==='confirmed')options.onConfirmed?.();
  if(outcome.state==='retry')return;
 }
}
const active=new Map<string,Promise<void>>();
export function startAccountTransferRecovery(actor:string,onConfirmed:()=>void){
 let stopped=false,nextCapabilityCheck=0;
 const canSend=()=>!stopped&&sessionMatches(actor)&&navigator.onLine!==false;
 const recoverUpgradedCashSupplier=async()=>{
  if(!canSend()||Date.now()<nextCapabilityCheck)return;
  nextCapabilityCheck=Date.now()+30000;
  if(!(await listAccountTransfers(actor)).some(cashSupplierReview))return;
  const base=publicSyncApiUrl(),token=getCurrentSessionToken();
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),3500);
  try{
   const response=await fetch(base+'/api/v1/health',{headers:authHeaders(base,token),cache:'no-store',signal:controller.signal});
   const value=response.ok?await response.json():null;
   if(canSend()&&value?.features?.cashSupplierClearingV1===true)await recoverCashSupplierReviews(actor,true);
  }finally{clearTimeout(timer);}
 };
 const kick=()=>{
  if(stopped||active.has(actor)||getCurrentSessionActorId()!==actor)return;
  const run=(async()=>{
   // A malformed old record remains intact for manual inspection. It must
   // not block other already-durable requests from reaching PostgreSQL.
   await migrateLegacyTransfer(actor).catch(()=>{});
   if(canSend())await recoverUpgradedCashSupplier().catch(()=>{});
   if(canSend())await drainAccountTransfers(actor,{canSend,send,onConfirmed:()=>{if(!stopped&&sessionMatches(actor))onConfirmed();}});
  })().catch(()=>{}).finally(()=>{active.delete(actor);});
  active.set(actor,run);
 };
 kick();
 const timer=window.setInterval(kick,5000);
 window.addEventListener('online',kick);window.addEventListener(transferQueueEvent,kick);
 return ()=>{stopped=true;window.clearInterval(timer);window.removeEventListener('online',kick);window.removeEventListener(transferQueueEvent,kick);};
}
export function transferQueueError(code?:string){
 if(!code)return '';
 if(code==='CASH_CUSTOMER_IMMUTABLE'||code==='CASH_SUPPLIER_IMMUTABLE')return 'حساب نقدي محمي؛ يبقى الطلب محفوظاً. المقاصات المطابقة للمورد النقدي تُعاد بعد التحقق من دعم السيرفر.';
 if(code==='ACCOUNT_TRANSFER_ROUTE_UNAVAILABLE')return 'مسار المقاصة غير متاح؛ تحقق من تحديث السيرفر.';
 if(code==='LOCAL_SYNC_HTTP_TIMEOUT'||code==='ACCOUNT_TRANSFER_RECEIPT_MISMATCH')return 'لم يصل تأكيد الاعتماد؛ ستتم إعادة المحاولة بنفس المعرّف.';
 if(code==='SESSION_LOGIN_REQUIRED'||/401|UNAUTHORIZED|SESSION/.test(code))return 'بانتظار جلسة دخول صالحة لصاحب الطلب.';
 if(/PERMISSION_DENIED|403/.test(code))return 'رفض السيرفر الصلاحية؛ الطلب محفوظ للمراجعة.';
 if(code==='ACCOUNT_TRANSFER_SERIAL_FORMAT_MIGRATION_REQUIRED')return 'يتطلب ترقيم المقاصات القديم مراجعة مسؤول النظام.';
 return code;
}
