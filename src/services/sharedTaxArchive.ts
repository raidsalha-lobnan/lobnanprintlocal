import {taxAuditValue,auditMatches,AUDIT_LIMIT} from '../../local-server/document-audit-projection.mjs';
import type {AuditLocalRow,AuditRef} from '../sync-next/documentAudit';
import {authHeaders,getCurrentSessionActorId,getCurrentSessionToken,publicSyncApiUrl} from './secureAuth';
import {fetchWithSyncDeadline} from '../sync-next/requestDeadline';
import {durableWriteTransaction} from '../sync-next/durableWriteTransaction';
import {openTaxArchive,req,done,cacheSharedTaxRecord,listTaxPrintRecords,readTaxPrintRecord,type TaxPrintRecord,type TaxPrintSummary,type TaxPaymentDraft,type TaxPaymentTracking} from './taxPrintArchive';
type WireRecord=Omit<TaxPrintRecord,'renderedPng'|'shared'>&{renderedPng:string};
export type TaxPending={requestId:string;actor:string;record:TaxPrintRecord;expectedUpdatedAt?:string;action:'save'|'pdf'|'pdf-original'|'print';status:'pending'|'done'|'conflict';error?:string;next?:string};
type TaxSnapshot={records:TaxPrintSummary[];next:string;dataOnlyVersion?:'tax-v1';paymentTrackingVersion?:1};
const accessFailure=(e:unknown)=>/^(TAX_LOGIN_REQUIRED|LOGIN_REQUIRED|UNAUTHORIZED|TAX_ARCHIVE_PERMISSION_DENIED|TAX_HTTP_401|TAX_HTTP_403|SESSION_LOGIN_REQUIRED|TAX_ACTOR_CHANGED)$/.test((e as Error)?.message);
export function resolveTaxDraftSerial(current:string,next:string,sharedCount:number,online:boolean):string{
 if(next)return next;
 if(online&&sharedCount===0)return current;
 return '';
}
const key=(actor:string)=>'pending:'+actor;
const state='sharedState';
async function get<T>(k:string):Promise<T|undefined>{const db=await openTaxArchive();try{return await req(db.transaction(state,'readonly').objectStore(state).get(k));}finally{db.close();}}
// A stale archive refresh or an invoice edit must not erase a newer payment
// tracking revision from the authenticated actor's cached archive summary.
export function retainNewerTaxPayments(records:TaxPrintSummary[],previous:TaxPrintSummary[]){
 const prior=new Map(previous.map(row=>[row.id,row]));
 return records.map(row=>{
  const payment=prior.get(row.id)?.payment;
  return payment&&(payment.revision>(row.payment?.revision??0))?{...row,payment}:row;
 });
}
async function updateSnapshot(actor:string,update:(prior:TaxSnapshot|undefined)=>TaxSnapshot|undefined){
 const db=await openTaxArchive();
 try{
  const tx=durableWriteTransaction(db,state),finished=done(tx),store=tx.objectStore(state),k='snapshot:'+actor;
  try{
   const prior=await req(store.get(k)) as TaxSnapshot|undefined;
   const value=update(prior);
   if(value){value.records=retainNewerTaxPayments(value.records,prior?.records??[]);store.put(value,k);}
   await finished;return value;
  }catch(e){try{tx.abort();}catch{}await finished.catch(()=>{});throw e;}
 }finally{db.close();}
}
async function api<T>(suffix='',body?:unknown,deadline=body?60000:15000):Promise<T>{
 const token=getCurrentSessionToken();if(!token)throw Error('TAX_LOGIN_REQUIRED');
 const base=publicSyncApiUrl(),response=await fetchWithSyncDeadline(base+'/api/v1/tax-print-archive'+suffix,{method:body?'POST':'GET',cache:'no-store',headers:{...authHeaders(base,token),Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})},deadline);
 if(!response.ok){const error=await response.json().catch(()=>null);throw Error(error?.code||'TAX_HTTP_'+response.status);}
 return await response.json() as T;
}
/** Update only confirmed administrative metadata. No invoice or financial outbox
 * writes. Read-only offline; an uncertain response is safe to retry with the same ID. */
export async function saveTaxPayment(id:string,payment:TaxPaymentDraft,expectedRevision:number,requestId:string):Promise<TaxPaymentTracking>{
 const actor=getCurrentSessionActorId();if(!actor)throw Error('TAX_LOGIN_REQUIRED');
 const reply=await api<{id:string;payment:TaxPaymentTracking}>('?payment=1',{id,payment,expectedRevision,requestId},15000);
 if(actor!==getCurrentSessionActorId())throw Error('TAX_ACTOR_CHANGED');
 if(reply.id!==id||reply.payment?.revision!==expectedRevision+1||reply.payment?.status!==payment.status)throw Error('TAX_PAYMENT_RECEIPT_MISMATCH');
 // Once the server confirms, a cache failure may not turn confirmation into a failed write.
 await updateSnapshot(actor,prior=>prior&&{...prior,records:prior.records.map(row=>row.id===id?{...row,payment:reply.payment}:row)}).catch(()=>{});
 if(actor!==getCurrentSessionActorId())throw Error('TAX_ACTOR_CHANGED');
 return reply.payment;
}
/** A read-only central check, independent of slow legacy uploads. */
export async function readCentralTaxSnapshot():Promise<TaxSnapshot>{
 const actor=getCurrentSessionActorId();if(!actor)throw Error('TAX_LOGIN_REQUIRED');
 const snapshot=await api<TaxSnapshot>();
 if(actor!==getCurrentSessionActorId())throw Error('TAX_ACTOR_CHANGED');
 if(!Array.isArray(snapshot.records)||typeof snapshot.next!=='string')throw Error('TAX_INVALID_SNAPSHOT');
 return {...snapshot,records:snapshot.records.map(row=>({...row,shared:true}))};
}
async function encode(record:TaxPrintRecord):Promise<WireRecord>{
 const renderedPng=record.templateVersion==='tax-v1'?'':await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(reader.error);reader.readAsDataURL(record.renderedPng);});
 const {shared,fieldsOnly,...data}=record;return {...data,renderedPng};
}
function decode(r:WireRecord):TaxPrintRecord{
 if(r&&r.renderedPng===''&&(r.templateVersion==='tax-v1'||r.fieldsOnly))return {...r,renderedPng:new Blob(),shared:true};
 if(!r||typeof r.renderedPng!=='string'||!r.renderedPng.startsWith('data:image/png;base64,'))throw Error('TAX_INVALID_REPLY');
 const bytes=Uint8Array.from(atob(r.renderedPng.slice('data:image/png;base64,'.length)),c=>c.charCodeAt(0));
 return {...r,renderedPng:new Blob([bytes],{type:'image/png'}),shared:true};
}
export async function getTaxPending(){const actor=getCurrentSessionActorId();return actor?get<TaxPending>(key(actor)):undefined;}
/** Persist the request before transmission, using a strict local transaction. */
export async function queueTaxSave(record:TaxPrintRecord,expectedUpdatedAt:string|undefined,action:TaxPending['action']){
 const actor=getCurrentSessionActorId();if(!actor)throw Error('TAX_LOGIN_REQUIRED');
 const pending:TaxPending={requestId:crypto.randomUUID(),actor,record,expectedUpdatedAt,action,status:'pending'};
 const db=await openTaxArchive();try{
 const tx=durableWriteTransaction(db,state),finished=done(tx);
 try{const store=tx.objectStore(state);const existing=await req(store.get(key(actor))) as TaxPending|undefined;if(existing)throw Error('TAX_PENDING_EXISTS');store.put(pending,key(actor));await finished;}
 catch(e){try{tx.abort();}catch{}await finished.catch(()=>{});throw e;}
 }finally{db.close();}
 return pending;
}
async function updatePending(p:TaxPending,remove=false){
 const db=await openTaxArchive();try{const tx=durableWriteTransaction(db,state),finished=done(tx);const store=tx.objectStore(state);const old=await req(store.get(key(p.actor))) as TaxPending|undefined;
 if(old?.requestId===p.requestId){if(remove&&old.status==='done')store.delete(key(p.actor));else if(!remove&&old.status!=='done')store.put(p,key(p.actor));}await finished;}finally{db.close();}
}
export async function acknowledgeTaxPending(p:TaxPending){if(p.status!=='done')throw Error('TAX_NOT_CONFIRMED');await updatePending(p,true);}
const conflict=(e:unknown)=>/^(TAX_SEQUENCE_CHANGED|TAX_SERIAL_EXISTS|TAX_RECORD_CHANGED|TAX_SERIAL_IMMUTABLE|TAX_SEQUENCE_EXHAUSTED)$/.test((e as Error)?.message);
export async function restoreTaxConflict(p:TaxPending){
 if(p.status!=='conflict'||!['TAX_SEQUENCE_CHANGED','TAX_SERIAL_EXISTS'].includes(p.error||'')||p.expectedUpdatedAt)throw Error('TAX_REVIEW_REQUIRED');
 await archiveRejectedTaxPending(p);
}
/** Retire only a definitively rejected request, never a pending/unconfirmed save. */
export async function archiveRejectedTaxPending(p:TaxPending){
 if(p.status!=='conflict'||!p.actor||p.actor!==getCurrentSessionActorId())throw Error('TAX_REVIEW_REQUIRED');
 // Move the entire rejected request (including PNG and editable fields) into a durable local archive.
 const db=await openTaxArchive();try{const tx=durableWriteTransaction(db,state),finished=done(tx);const store=tx.objectStore(state);const old=await req(store.get(key(p.actor))) as TaxPending|undefined;
 if(old?.requestId!==p.requestId||old.actor!==p.actor||old.status!=='conflict'||p.actor!==getCurrentSessionActorId()){try{tx.abort();}catch{}await finished.catch(()=>{});throw Error('TAX_PENDING_CHANGED');}
 store.put(old,'rejected:'+old.requestId);store.delete(key(p.actor));await finished;
 }finally{db.close();}
}
let flushing:Promise<TaxPending|undefined>|undefined;
let flushingActor='';
export function flushTaxPending():Promise<TaxPending|undefined>{
 const actor=getCurrentSessionActorId();
 if(flushing)return flushingActor===actor?flushing:flushing.then(()=>flushTaxPending(),()=>flushTaxPending());
 flushingActor=actor;
 flushing=(async()=>{
 const p=await getTaxPending();if(!p||p.status!=='pending'||!getCurrentSessionToken())return p;
 try{
  // The atomic save already verifies the sequence, revision and permissions.
  // Do not download the entire archive before every queued write.
  if(p.actor!==getCurrentSessionActorId())return p;
  const wire=await encode(p.record);if(p.actor!==getCurrentSessionActorId())return p;
  const reply=await api<{record:Pick<WireRecord,'id'|'serial'|'updatedAt'>;next:string}>('',{requestId:p.requestId,record:wire,expectedUpdatedAt:p.expectedUpdatedAt,compactReceipt:true});
  if(reply.record.id!==p.record.id||reply.record.serial!==p.record.serial||reply.record.updatedAt!==p.record.updatedAt)throw Error('TAX_RECEIPT_MISMATCH');
  // An acknowledged request committed the exact local image. Keep it locally;
  // this also supports older servers returning a full record.
  const record:TaxPrintRecord={...p.record,shared:true};
  const complete:TaxPending={...p,record,status:'done',next:reply.next};
  await updatePending(complete);
  await cacheSharedTaxRecord(record).catch(()=>{});
  // Keep the authenticated offline index current without a second network request.
  try{
   const summary:TaxPrintSummary={id:record.id,serial:record.serial,createdAt:record.createdAt,updatedAt:record.updatedAt,totalCents:record.totalCents,shared:true,customer:record.data.customer,date:record.data.date,currency:record.data.currency};
   await updateSnapshot(p.actor,snapshot=>snapshot&&({...snapshot,next:reply.next,records:[summary,...snapshot.records.filter(row=>row.id!==record.id)]}));
  }catch{}
  return complete;
 }catch(e){if(conflict(e)){const rejected:TaxPending={...p,status:'conflict',error:(e as Error).message};await updatePending(rejected);return rejected;}return p;}
 })().finally(()=>{flushing=undefined;flushingActor='';});
 return flushing;
}
let refreshing:Promise<{records:TaxPrintSummary[];next:string;online:boolean;warning:string;dataOnlyVersion?:'tax-v1';paymentTrackingVersion?:1}>|undefined;
let refreshingActor='';
export function refreshSharedTaxArchive(){
 const actor=getCurrentSessionActorId();
 if(refreshing)return refreshingActor===actor?refreshing:refreshing.then(()=>refreshSharedTaxArchive(),()=>refreshSharedTaxArchive());
 refreshingActor=actor;
 refreshing=(async()=>{
 if(!actor)throw Error('TAX_LOGIN_REQUIRED');
 let warning='';
 const local=(await listTaxPrintRecords()).map(row=>({...row,shared:!!row.shared}));
 try{
  if(actor!==getCurrentSessionActorId())throw Error('TAX_ACTOR_CHANGED');
  let snapshot=await api<TaxSnapshot>();
  if(!Array.isArray(snapshot.records)||typeof snapshot.next!=='string')throw Error('TAX_INVALID_SNAPSHOT');
  // Transfer legacy local records once, keeping their printed numbers unchanged.
  for(const row of local.filter(r=>!r.shared)){
   const record=await readTaxPrintRecord(row.id);if(!record)continue;
   try{
    const wire=await encode(record);if(actor!==getCurrentSessionActorId())throw Error('TAX_ACTOR_CHANGED');
    const reply=await api<{record:WireRecord;next:string}>('',{requestId:crypto.randomUUID(),record:wire,legacy:true});
    if(reply.record.id!==record.id||reply.record.updatedAt!==record.updatedAt)throw Error('TAX_RECEIPT_MISMATCH');
    await cacheSharedTaxRecord(decode(reply.record));
   }catch{warning='توجد فواتير محلية لم يتم نقلها إلى السجل المشترك؛ بقيت محفوظة دون استبدال.';}
  }
  if(actor!==getCurrentSessionActorId())throw Error('TAX_ACTOR_CHANGED');
  if(local.some(r=>!r.shared))snapshot=await api<TaxSnapshot>();
  if(actor!==getCurrentSessionActorId())throw Error('TAX_ACTOR_CHANGED');
  snapshot.records=snapshot.records.map(row=>({...row,shared:true}));
  snapshot=(await updateSnapshot(actor,()=>snapshot))??snapshot;
  const leftovers=(await listTaxPrintRecords()).filter(row=>!row.shared&&!snapshot.records.some(r=>r.id===row.id)).map(row=>({...row,shared:false}));
  return {records:[...snapshot.records,...leftovers],next:snapshot.next,online:true,warning,dataOnlyVersion:snapshot.dataOnlyVersion,paymentTrackingVersion:snapshot.paymentTrackingVersion};
 }catch(e){
  if(actor!==getCurrentSessionActorId()||accessFailure(e))throw e;
  const cached=await get<TaxSnapshot>('snapshot:'+actor);
  const records=cached?[...cached.records,...local.filter(row=>!row.shared&&!cached.records.some(r=>r.id===row.id))]:local.filter(row=>!row.shared);
  return {records,next:cached?.next||'',online:false,dataOnlyVersion:cached?.dataOnlyVersion,paymentTrackingVersion:cached?.paymentTrackingVersion,warning:'الاتصال بالسجل المشترك غير متاح؛ الأرقام غير مؤكدة حتى عودة الاتصال.'};
 }
 })().finally(()=>{refreshing=undefined;refreshingActor='';});
 return refreshing;
}
export async function readSharedTaxRecord(id:string,shared:boolean,fieldsOnly=false){
 if(!shared)return readTaxPrintRecord(id);
 const actor=getCurrentSessionActorId();if(!actor)throw Error('TAX_LOGIN_REQUIRED');
 try{const r=decode(await api<WireRecord>('?id='+encodeURIComponent(id)+(fieldsOnly?'&fieldsOnly=1':'')));if(actor!==getCurrentSessionActorId())throw Error('TAX_ACTOR_CHANGED');if(!r.fieldsOnly||r.templateVersion==='tax-v1')await cacheSharedTaxRecord({...r,fieldsOnly:undefined}).catch(()=>{});return r;}
 catch(e){if(actor!==getCurrentSessionActorId()||accessFailure(e)||/TAX_NOT_FOUND/.test(String(e)))throw e;
  const snapshot=await get<TaxSnapshot>('snapshot:'+actor),summary=snapshot?.records.find(row=>row.id===id);
  const cached=await readTaxPrintRecord(id);if(summary&&cached?.shared&&cached.updatedAt===summary.updatedAt)return cached;
  throw Error('TAX_DOCUMENT_NOT_CACHED');}
}

/** Actor-scoped tax audit. Never refresh/migrate/cache a document or flush the
 * tax outbox. Legacy unscoped browser documents are not disclosed here. */
export async function findTaxAuditRefs(query:string):Promise<{keys:AuditRef[];truncated:boolean}>{
 const actor=getCurrentSessionActorId();if(!actor)throw Error('TAX_LOGIN_REQUIRED');
 const [snapshot,pending]=await Promise.all([get<TaxSnapshot>('snapshot:'+actor),getTaxPending()]);
 if(actor!==getCurrentSessionActorId())throw Error('TAX_ACTOR_CHANGED');
 const refs=new Map<string,AuditRef>();
 for(const r of snapshot?.records||[]){
  if(auditMatches('taxInvoices',r.id,{serial:r.serial,customerName:r.customer,date:r.date},query))
   refs.set(r.id,{entity:'taxInvoices',id:r.id});
  if(refs.size>AUDIT_LIMIT)break;
 }
 if(pending?.actor===actor&&auditMatches('taxInvoices',pending.record.id,taxAuditValue(pending.record),query))
   refs.set(pending.record.id,{entity:'taxInvoices',id:pending.record.id});
 return {keys:[...refs.values()].slice(0,AUDIT_LIMIT),truncated:refs.size>AUDIT_LIMIT};
}
export async function readTaxAuditLocal(ids:readonly string[]):Promise<AuditLocalRow[]>{
 if(!ids.length)return [];
 const actor=getCurrentSessionActorId();if(!actor)throw Error('TAX_LOGIN_REQUIRED');
 const [snapshot,pending]=await Promise.all([get<TaxSnapshot>('snapshot:'+actor),getTaxPending()]);
 const authorized=new Map((snapshot?.records||[]).map(r=>[r.id,r]));
 const rows:AuditLocalRow[]=[];
 for(const id of [...new Set(ids)]){
  const p=pending?.actor===actor&&pending.record.id===id?pending:undefined;
  const r=p?.record||(authorized.has(id)?await readTaxPrintRecord(id):undefined);
  if(!r||(!p&&(!r.shared||r.updatedAt!==authorized.get(id)?.updatedAt)))continue;
  rows.push({entity:'taxInvoices',id,version:r.updatedAt,value:taxAuditValue(r) as import('../sync-next/types').JsonObject,
   pending:!!p&&p.status!=='done',queueStatus:p&&p.status!=='done'?p.status:undefined});
 }
 if(actor!==getCurrentSessionActorId())throw Error('TAX_ACTOR_CHANGED');
 return rows;
}
