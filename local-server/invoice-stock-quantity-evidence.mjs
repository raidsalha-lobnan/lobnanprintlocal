import {isPhysical} from './invoice-revision-ledger.mjs';

const unwrap=row=>row?.value||row||{};
const EPS=0.000001;
const finiteQuantity=value=>{
 const n=Number(value);
 return Number.isFinite(n)?n:null;
};
/**
 * Bounded, READ-ONLY per-item quantity evidence. A public invoice number alone
 * DOES NOT establish movement ownership. Legacy duplicate rows must not be
 * counted as two real stock issues or silently deleted.
 *
 * The resulting candidate totals are triage hints, not an accounting baseline
 * and NOT authorization to approve or retry a rejected invoice revision.
 */
export function summarizeInvoiceStockQuantityEvidence(invoice,movements,{
 maxItems=30,maxMovements=80
}={}){
 const expected=new Map();
 for(const item of invoice?.items||[]){
  if(!isPhysical(item)||!item.itemId)continue;
  const qty=finiteQuantity(item.quantity);
  if(qty===null||qty<=0)continue;
  expected.set(item.itemId,(expected.get(item.itemId)||0)+qty);
 }
 const id=String(invoice?.id||'');
 const numbers=new Set([
  String(invoice?.invoiceNumber||''),
  'TEMP-'+id,
  String(invoice?.tempInvoiceNumber||'')
 ].filter(Boolean));
 const provenDates=new Set([String(invoice?.date||'')]);
 for(const event of invoice?.statusHistory||[]){
  const previous=event?.revisionChanges?.date?.previous;
  if(typeof previous==='string'&&previous)provenDates.add(previous);
 }
 const found=[];
 const byItem=new Map();
 const duplicateSignatures=new Set();
 for(const record of movements||[]){
  const m=unwrap(record),itemId=String(m.itemId||'');
  if(!itemId)continue;
  const qty=finiteQuantity(m.quantity);
  const owner=m.sourceInvoiceId||m.referenceId;
  const exactOwner=owner===id;
  const legacyReference=!owner&&numbers.has(String(m.referenceNumber||''))&&
    provenDates.has(String(m.date||''));
  const candidate=exactOwner||legacyReference;
  const movementType=String(m.type||'');
  const sign=movementType==='in_adjustment'?-1:
    ['out_sale','out_adjustment'].includes(movementType)?1:0;
  const movementId=String(record.record_id||m.id||'');
  const ownership=exactOwner?'explicit-invoice-id':
    owner?'different-invoice-id':
    legacyReference?'legacy-number-and-date':
    'unverified-reference-or-date';
  const row={
    movementId,itemId,movementType,date:String(m.date||''),
    referenceNumber:String(m.referenceNumber||''),
    quantity:qty,ownership,candidate,sign,
    // Do not expose prices, names, account data, or authentication details.
    candidateSignedQuantity:candidate&&qty!==null&&qty>=0?qty*sign:null
  };
  if(found.length<maxMovements)found.push(row);
  let entry=byItem.get(itemId);
  if(!entry){
   entry={itemId,expectedInvoiceQuantity:expected.get(itemId)??0,
    explicitQuantity:0,legacyCandidateQuantity:0,unverifiedMovementCount:0,
    invalidQuantityCount:0,candidateCount:0,possibleDuplicateCount:0,
    movementIds:[]};
   byItem.set(itemId,entry);
  }
  if(entry.movementIds.length<maxMovements)entry.movementIds.push(movementId);
  if(!candidate){entry.unverifiedMovementCount++;continue;}
  entry.candidateCount++;
  if(qty===null||qty<0||sign===0){entry.invalidQuantityCount++;continue;}
  if(exactOwner)entry.explicitQuantity+=sign*qty;
  else entry.legacyCandidateQuantity+=sign*qty;
  // Equal legacy movement values on separate invoice-number/TEMP sources
  // can be duplicate historical representations, not additional stock.
  if(!exactOwner){
   const signature=[itemId,m.date,m.type,m.quantity,m.unitPrice,m.totalValue].join('|');
   if(duplicateSignatures.has(signature))entry.possibleDuplicateCount++;
   duplicateSignatures.add(signature);
  }
 }
 const items=[...new Set([...expected.keys(),...byItem.keys()])].map(itemId=>{
  const row=byItem.get(itemId)||{
   itemId,expectedInvoiceQuantity:expected.get(itemId)??0,
   explicitQuantity:0,legacyCandidateQuantity:0,
   unverifiedMovementCount:0,invalidQuantityCount:0,candidateCount:0,
   possibleDuplicateCount:0,movementIds:[]
  };
  return {...row,
   rawCandidateQuantity:row.explicitQuantity+row.legacyCandidateQuantity,
   matchesRawCandidates:Math.abs(row.explicitQuantity+
      row.legacyCandidateQuantity-row.expectedInvoiceQuantity)<EPS,
   // Explicit ID proof is only one prerequisite, not proof of journal/cost
   // reconciliation. Do not use this flag to authorize posting.
   requiresAccountingReview:true};
 }).sort((a,b)=>a.itemId.localeCompare(b.itemId));
 return {
  mode:'READ_ONLY_QUANTITY_EVIDENCE_UNVERIFIED',
  items:items.slice(0,maxItems),
  totalItems:items.length,
  candidateMovements:found,
  totalCandidateMovements:(movements||[]).length,
  truncated:items.length>maxItems||(movements||[]).length>maxMovements,
  warning:'Raw candidate quantity may include legacy duplicates or foreign number-only movements. Only an accountant-approved evidence reconciliation may authorize a correction.',
  accountingRepairAuthorized:false
 };
}
