import {InputError} from './sync-domain.mjs';
import {sameProductionEvidence,appendProductionVersion,activeProductionVersion} from './atomic-pos-builder.compiled.mjs';
const fail=(code,status=409)=>{throw new InputError(code,status)};
const physical=r=>!['services','copy_scan'].includes(r.category)&&!['srv-delivery','srv-delivery-mobile'].includes(r.id)&&r.barcode!=='DELIVERY';
/** Immutable recipe versions. A legacy inventory update may omit the new
 * field but cannot erase it. No invoices or stock movements are rewritten. */
export async function validateProductionCatalogChange(client,workspace,change,before,after){
 if(change.entity!=='inventory')return after;
 const prior=before?.productionCostVersions||[];
 const deleting=after===null||after?._deleted===true;
 if(deleting){
  if(prior.length)fail('PRODUCTION_CATALOG_ACTIVE_ITEM_DELETE_FORBIDDEN');
  const rows=(await client.query("SELECT value FROM sync_records WHERE workspace=$1 AND entity='inventory' AND value ? 'productionCostVersions'",[workspace])).rows;
  if(rows.some(r=>r.value?.productionCostVersions?.some(v=>v.components.some(c=>c.itemId===change.id))))fail('PRODUCTION_CATALOG_REFERENCED_RAW_DELETE_FORBIDDEN');
  return after;
 }
 if(!after)return after;
 if(after.productionCostVersions===undefined)return prior.length?{...after,productionCostVersions:prior}:after;
 const next=after.productionCostVersions;
 if(!Array.isArray(next))fail('PRODUCTION_CATALOG_HISTORY_INVALID');
 if(sameProductionEvidence(prior,next))return after;
 if(next.length!==prior.length+1||!sameProductionEvidence(next.slice(0,-1),prior))fail('PRODUCTION_CATALOG_HISTORY_APPEND_ONLY');
 const v=next[next.length-1],time=Date.parse(v?.effectiveAt);
 if(v?.itemId!==change.id||!Number.isFinite(time)||Math.abs(Date.now()-time)>5*60*1000)fail('PRODUCTION_CATALOG_APPROVAL_REQUIRES_CURRENT_CONNECTION');
 if(!sameProductionEvidence(after.productionRecipeDraft,v.components))fail('PRODUCTION_CATALOG_DRAFT_MISMATCH');
 if(['srv-delivery','srv-delivery-mobile'].includes(change.id)||after.barcode==='DELIVERY')fail('PRODUCTION_CATALOG_DELIVERY_NOT_ALLOWED');
 try{appendProductionVersion(prior,v)}catch(e){fail('PRODUCTION_CATALOG_INVALID:'+e.message,422)}
 const rows=(await client.query("SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity='inventory' AND (record_id=ANY($2::text[]) OR value ? 'productionCostVersions')",[workspace,v.components.map(c=>c.itemId)])).rows;
 const raw=new Map(rows.filter(r=>r.value&&!r.value._deleted).map(r=>[r.record_id,{...r.value,id:r.record_id}]));
 for(const c of v.components){const r=raw.get(c.itemId);if(!r||!physical(r)||r.productionCostVersions?.length)fail('PRODUCTION_CATALOG_INVALID_RAW_MATERIAL');}
 if(rows.some(r=>r.record_id!==change.id&&r.value?.productionCostVersions?.some(v=>v.components.some(c=>c.itemId===change.id))))fail('PRODUCTION_CATALOG_RAW_ALREADY_REFERENCED');
 const posted=(await client.query("SELECT record_id FROM sync_records WHERE workspace=$1 AND entity='invoices' AND value->>'isAccountingPosted'='true' AND value->>'createdAt'>=$2 AND EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(value->'items')='array' THEN value->'items' ELSE '[]'::jsonb END) i WHERE i->>'itemId'=$3) LIMIT 1",[workspace,v.effectiveAt,change.id])).rows;
 if(posted.length)fail('PRODUCTION_CATALOG_APPROVAL_WOULD_AFFECT_POSTED_SALE');
 return after;
}
