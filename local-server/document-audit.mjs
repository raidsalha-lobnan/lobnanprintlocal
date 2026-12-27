import {createHash} from 'node:crypto';
import {InputError} from './sync-domain.mjs';
import {AUDIT_ENTITIES,AUDIT_LIMIT,AUDIT_SEARCH_FIELDS,auditKey,auditCanonical,auditSummary,taxAuditValue} from './document-audit-projection.mjs';

const TAX='taxInvoices';
const validId=id=>typeof id==='string'&&id.length>=1&&id.length<=180&&!/[\u0000-\u001f/]/.test(id);
export function validateDocumentAudit(input){
 const query=typeof input?.query==='string'?input.query.trim():'';
 const entities=input?.entities,keys=input?.keys??[];
 if(query.length<2||query.length>100||!Array.isArray(entities)||!entities.length||
  entities.length>AUDIT_ENTITIES.length||entities.some(e=>!AUDIT_ENTITIES.includes(e))||
  !Array.isArray(keys)||keys.length>AUDIT_LIMIT||keys.some(k=>!k||!entities.includes(k.entity)||!validId(k.id)))
  throw new InputError('INVALID_DOCUMENT_AUDIT_QUERY',400);
 return {query,entities:[...new Set(entities)],keys:[...new Map(keys.map(k=>[auditKey(k.entity,k.id),{entity:k.entity,id:k.id}])).values()]};
}
const digest=value=>createHash('sha256').update(auditCanonical(value)).digest('hex');
function project(entity,id,value,version){
 return {entity,id,version,summary:auditSummary(entity,id,value),fingerprint:digest(value)};
}
/** One bounded read-only SQL transaction, no full bootstrap, locks or writes.
 * Scope search candidates at SQL and re-check actual row authorization.
 * Exact local IDs are queried as well, even when the server text was changed.
 */
export async function readDocumentAudit(pool,workspace,access,input){
 if(!access?.can('view')||!access.can('view_accounting'))throw new InputError('DOCUMENT_AUDIT_PERMISSION_DENIED',403);
 const {query,entities,keys}=validateDocumentAudit(input);
 const allowed=entities.filter(e=>e===TAX?access.can('view_invoices'):access.canRead(e,null,''));
 const syncEntities=allowed.filter(e=>e!==TAX);
 const scopedKeys=keys.filter(k=>allowed.includes(k.entity));
 const branches=Array.isArray(access.profile?.allowedBranchIds)?access.profile.allowedBranchIds.filter(x=>typeof x==='string'):[];
 const allBranches=!!access.admin||branches.includes('*'),company=access.admin?'':String(access.profile?.companyId||'');
 const client=await pool.connect();
 try{
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await client.query("SET LOCAL statement_timeout = '4500ms'");
  const results=new Map();
  let truncated=false;
  const add=row=>{results.set(auditKey(row.entity,row.id),row);};
  if(syncEntities.length){
   const scope="($4::boolean OR COALESCE(NULLIF(value->>'branchId',''),NULLIF(value->>'defaultBranchId',''),'')=ANY($5::text[])) AND ($6::text='' OR COALESCE(value->>'companyId','')='' OR value->>'companyId'=$6)";
   // Field names are a server constant; all user strings are bound parameters.
   const match=["strpos(lower(record_id),lower($3))>0",...AUDIT_SEARCH_FIELDS.map(k=>"strpos(lower(COALESCE(value->>'"+k+"','')),lower($3))>0")].join(' OR ');
   const rows=(await client.query("SELECT entity,record_id,version,value FROM sync_records WHERE workspace=$1 AND entity=ANY($2::text[]) AND value IS NOT NULL AND "+scope+" AND ("+match+") ORDER BY entity,record_id LIMIT "+(AUDIT_LIMIT+1),[workspace,syncEntities,query,allBranches,branches,company])).rows;
   const visible=rows.filter(r=>access.canRead(r.entity,r.value,r.record_id));
   truncated=visible.length>AUDIT_LIMIT||rows.length>AUDIT_LIMIT;
   for(const r of visible.slice(0,AUDIT_LIMIT))add(project(r.entity,r.record_id,r.value,Number(r.version)));
   const exact=scopedKeys.filter(k=>k.entity!==TAX);
   if(exact.length){
    const found=(await client.query("SELECT r.entity,r.record_id,r.version,r.value FROM unnest($2::text[],$3::text[]) AS k(entity,id) JOIN sync_records r ON r.workspace=$1 AND r.entity=k.entity AND r.record_id=k.id WHERE r.value IS NOT NULL",[workspace,exact.map(k=>k.entity),exact.map(k=>k.id)])).rows;
    for(const r of found)if(access.canRead(r.entity,r.value,r.record_id))add(project(r.entity,r.record_id,r.value,Number(r.version)));
   }
  }
  if(allowed.includes(TAX)){
   const ids=scopedKeys.filter(k=>k.entity===TAX).map(k=>k.id);
   const rows=(await client.query("SELECT id,payload-'renderedPng' AS payload FROM tax_print_archive WHERE workspace=$1 AND (strpos(lower(id),lower($2))>0 OR strpos(lower(serial),lower($2))>0 OR strpos(lower(COALESCE(payload->'data'->>'customer','')),lower($2))>0 OR strpos(lower(COALESCE(payload->'data'->>'date','')),lower($2))>0) ORDER BY serial_num DESC LIMIT "+(AUDIT_LIMIT+1),[workspace,query])).rows;
   truncated=truncated||rows.length>AUDIT_LIMIT;
   for(const r of rows.slice(0,AUDIT_LIMIT))add(project(TAX,r.id,taxAuditValue(r.payload),r.payload.updatedAt));
   if(ids.length){
    const found=(await client.query("SELECT id,payload-'renderedPng' AS payload FROM tax_print_archive WHERE workspace=$1 AND id=ANY($2::text[])",[workspace,ids])).rows;
    for(const r of found)add(project(TAX,r.id,taxAuditValue(r.payload),r.payload.updatedAt));
   }
  }
  await client.query('COMMIT');
  return {ok:true,readOnly:true,source:'postgresql',checkedAt:new Date().toISOString(),entities:allowed,truncated,records:[...results.values()]};
 }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}finally{client.release();}
}
