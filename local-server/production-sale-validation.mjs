import {InputError} from './sync-domain.mjs';
import {captureProductionSaleBasis,projectProductionMaterials,sameProductionEvidence} from './atomic-pos-builder.compiled.mjs';
const fail=(s,status=422)=>{throw new InputError(s,status)};
export function verifiedProductionProjection(invoice){
 if(!invoice?.productionCostBasis)return null;
 try{
  const p=projectProductionMaterials(invoice.items,invoice.productionCostBasis);
  if(!invoice.items.some(l=>invoice.productionCostBasis[l.itemId]?.kind==='production-standard-v1'))fail('PRODUCTION_POSTING_COMPOSITE_REQUIRED');
  return p;
 }catch(error){fail('PRODUCTION_POSTING_INVALID_EVIDENCE:'+error.message)}
}
export async function validateProductionSaleFromCatalog(client,workspace,command,authorizedInitialPostingId=null){
 if(!command.atomicInvoiceId)return;
 const invoice=command.changes.find(c=>c.entity==='invoices'&&c.id===command.atomicInvoiceId)?.value;
 if(!invoice?.isAccountingPosted)return;
 const ids=[...new Set(invoice.items.map(l=>l.itemId))];
 const fetch=async keys=>{const result=[];for(const id of keys){const r=(await client.query("SELECT value FROM sync_records WHERE workspace=$1 AND entity='inventory' AND record_id=$2",[workspace,id])).rows[0];if(r?.value&&!r.value._deleted)result.push({...r.value,id});}return result;};
 const sold=await fetch(ids);
 if(!invoice.productionCostBasis&&!sold.some(r=>r.productionCostVersions?.length))return;
 const materialIds=[...new Set(sold.flatMap(r=>(r.productionCostVersions||[]).flatMap(v=>v.components.map(c=>c.itemId))))].filter(id=>!ids.includes(id));
 const catalog=[...sold,...(materialIds.length?await fetch(materialIds):[])];
 let expected;
 try{expected=captureProductionSaleBasis(invoice.items,catalog,
   authorizedInitialPostingId===invoice.id?invoice.postedAt:invoice.createdAt);}
 catch(e){fail('PRODUCTION_POSTING_CATALOG_REVIEW:'+e.message,409)}
 if(!sameProductionEvidence(expected,invoice.productionCostBasis))fail('PRODUCTION_POSTING_SNAPSHOT_MISMATCH_REFRESH_SALE',409);
}
export function productionMovementExpectation(command,itemId){
 const invoice=command.changes.find(c=>c.entity==='invoices'&&c.id===command.atomicInvoiceId)?.value;
 return verifiedProductionProjection(invoice)?.rows.find(r=>r.itemId===itemId);
}
