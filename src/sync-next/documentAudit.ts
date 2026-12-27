import {auditCanonical,auditKey,auditMatches,auditSummary,AUDIT_LIMIT} from '../../local-server/document-audit-projection.mjs';
import type {EntityName,JsonObject} from './types';
export type AuditEntity=Extract<EntityName,'invoices'|'purchases'|'salesReturns'|'purchaseReturns'|'vouchers'|'debtClearings'|'journalEntries'|'expenses'>|'taxInvoices';
export type AuditRef={entity:AuditEntity;id:string};
export type AuditSummary=ReturnType<typeof auditSummary>;
export type AuditServerRow=AuditRef&{version:number|string;summary:AuditSummary;fingerprint:string};
export type AuditReply={ok:true;readOnly:true;source:'postgresql';checkedAt:string;entities:AuditEntity[];truncated:boolean;records:AuditServerRow[]};
export type AuditLocalRow=AuditRef&{version:number|string;value:JsonObject;pending:boolean;queueStatus?:string};
export type AuditResult={ref:AuditRef;local?:AuditServerRow&{pending:boolean;queueStatus?:string};server?:AuditServerRow;status:'match'|'version'|'different'|'pending'|'local-only'|'server-only'|'unverified'};
export const AUDIT_LABELS:Record<AuditEntity,string>={
 invoices:'فواتير المبيعات',purchases:'فواتير المشتريات',salesReturns:'مرتجعات المبيعات',purchaseReturns:'مرتجعات المشتريات',
 vouchers:'سندات القبض والصرف',debtClearings:'المقاصات والتحويلات',journalEntries:'القيود اليومية',expenses:'المصروفات',taxInvoices:'الفواتير الضريبية'
};
export function collectAuditRefs(sources:Partial<Record<AuditEntity,readonly {id:string}[]>>,entities:readonly AuditEntity[],query:string):{keys:AuditRef[];truncated:boolean}{
 const keys=new Map<string,AuditRef>();
 for(const entity of entities)for(const value of sources[entity]||[]){
  if(!value?.id||!auditMatches(entity,value.id,value,query))continue;
  keys.set(auditKey(entity,value.id),{entity,id:value.id});
  if(keys.size>AUDIT_LIMIT)return {keys:[...keys.values()].slice(0,AUDIT_LIMIT),truncated:true};
 }
 return {keys:[...keys.values()],truncated:false};
}
export function validateAuditReply(data:unknown,entities:readonly AuditEntity[]):AuditReply{
 const d=data as AuditReply;
 if(d?.ok!==true||d.readOnly!==true||d.source!=='postgresql'||typeof d.checkedAt!=='string'||
  !Number.isFinite(Date.parse(d.checkedAt))||typeof d.truncated!=='boolean'||!Array.isArray(d.entities)||
  d.entities.some(e=>!entities.includes(e))||!Array.isArray(d.records)||d.records.length>AUDIT_LIMIT*3)
  throw Error('INVALID_POSTGRES_DOCUMENT_AUDIT');
 const seen=new Set<string>();
 for(const r of d.records){
  const key=auditKey(r?.entity,r?.id);
  if(!r||!d.entities.includes(r.entity)||typeof r.id!=='string'||!r.id||seen.has(key)||
    !(r.entity==='taxInvoices'?typeof r.version==='string'&&Number.isFinite(Date.parse(r.version)):Number.isSafeInteger(r.version)&&Number(r.version)>0)||
    !/^[a-f0-9]{64}$/.test(r.fingerprint)||!r.summary||typeof r.summary.number!=='string'||
    ['party','date','currency','status','tempNumber','reference','description'].some(k=>typeof r.summary[k]!=='string')||
    ['amount','debit','credit'].some(k=>r.summary[k]!==null&&!Number.isFinite(r.summary[k])))throw Error('INVALID_POSTGRES_DOCUMENT_AUDIT');
  seen.add(key);
 }
 return d;
}
export function auditStatus(local:AuditResult['local'],server:AuditServerRow|undefined,verified:boolean):AuditResult['status']{
 if(!verified)return 'unverified';
 // Even identical values never acknowledge a pending/rejected command.
 if(local?.pending||local?.queueStatus)return 'pending';
 if(!local)return 'server-only';
 if(!server)return 'local-only';
 if(local.fingerprint!==server.fingerprint)return 'different';
 return local.version===server.version?'match':'version';
}
export async function compareDocumentAudit(localRows:AuditLocalRow[],server:AuditReply|null):Promise<AuditResult[]>{
 const rows=new Map<string,AuditResult>();
 for(const r of server?.records||[])rows.set(auditKey(r.entity,r.id),{ref:{entity:r.entity,id:r.id},server:r,status:'server-only'});
 for(const r of localRows){
  if(server&&!server.entities.includes(r.entity))continue;
  // Yield between bounded records, especially invoices containing large images.
  await new Promise<void>(resolve=>setTimeout(resolve,0));
  const bytes=new TextEncoder().encode(auditCanonical(r.value));
  const fingerprint=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
  const key=auditKey(r.entity,r.id),old=rows.get(key);
  rows.set(key,{ref:{entity:r.entity,id:r.id},server:old?.server,local:{entity:r.entity,id:r.id,version:r.version,
   summary:auditSummary(r.entity,r.id,r.value),fingerprint,pending:r.pending,queueStatus:r.queueStatus},status:'unverified'});
 }
 return [...rows.values()].map(r=>({...r,status:auditStatus(r.local,r.server,!!server)}));
}
