import {projectProductionMaterials} from './atomic-pos-builder.compiled.mjs';
import {validateJournal} from './sync-domain.mjs';
import {planInvoiceRevision} from './invoice-revision-plan.mjs';
import {accountMap,financialDelta,isPhysical,minor} from './invoice-revision-ledger.mjs';
// Preserve the proven posted COGS; round only the value of an actual
// quantity adjustment, not every surviving invoice line at today's layout.
export function historicalRevisionCostMinor(plan){
 if(plan.productionRevision)return plan.currentCOGSMinor+Math.round(plan.productionRevision.totalCostDelta*100);
 return plan.currentCOGSMinor+(plan.stockDeltas||[]).reduce((sum,row)=>{
  const price=Number(plan.costByItem[row.itemId]);
  if(!Number.isFinite(price)||price<0)throw new Error('REVISION_COST_UNAVAILABLE:'+row.itemId);
  const delta=Number(row.inventoryChange);
  return sum-Math.sign(delta)*Math.round(Math.abs(delta)*price*100);
 },0);
}
const value=row=>row.value||row;
const sumAccount=(journals,account)=>[...accountMap(journals)].find(([a])=>a===account)?.[1]||0;
const originalMovement=(movement,invoice)=>{
 const m=value(movement);
 if(m.type!=='out_sale')return false;
 // An exact permanent invoice ID is authoritative; a repeated display number
 // must never absorb stock movements belonging to another historical invoice.
 if(m.sourceInvoiceId||m.referenceId)
  return (m.sourceInvoiceId||m.referenceId)===invoice.id;
 const numbers=[invoice.invoiceNumber,'TEMP-'+invoice.id,invoice.tempInvoiceNumber]
  .filter(Boolean);
 if(!numbers.includes(m.referenceNumber))return false;
 // Legacy stock movements have no invoice ID. Require a proven posting date,
 // including a prior date explicitly captured in the invoice audit history.
 const dates=new Set([invoice.date]);
 for(const event of invoice.statusHistory||[]){
  const prior=event?.revisionChanges?.date?.previous;
  if(typeof prior==='string'&&prior)dates.add(prior);
 }
 return dates.has(m.date);
};
const quantities=items=>{
 const result=new Map();
 for(const item of items||[]){
  if(!isPhysical(item))continue;
  if(!item.itemId||!Number.isFinite(Number(item.quantity))||Number(item.quantity)<=0)
   throw new Error('REVISION_INVALID_ITEM_QUANTITY');
  result.set(item.itemId,(result.get(item.itemId)||0)+Number(item.quantity));
 }
 return result;
};
/**
 * Prove the exact posted monetary, stock and COGS state first. Corrected
 * entries remain immutable; only their net debit/credit effects are summed.
 * Legacy duplicates are not assumed to be safe to reverse automatically.
 */
export function verifyInvoiceRevisionBaseline({invoice,journals,movements,proposed,allowEmptyProposed=false}){
 const plan=planInvoiceRevision(invoice,proposed,{allowEmptyProposed});
 const linked=journals.filter(j=>value(j).referenceId===invoice.id);
 const sales=linked.filter(j=>value(j).referenceType==='pos_invoice');
 const cogs=linked.filter(j=>value(j).referenceType==='cogs');
 const corrections=linked.filter(j=>value(j).referenceType==='invoice_correction');
 const reclasses=linked.filter(j=>value(j).referenceType==='counterparty_reclassification');
 // A confirmed historical employee invoice was initially posted to 1201.
 // The signed 1104/1201 reclassification is part of the finance baseline:
 // never treat it as a second sale, payment, or revenue correction.
 if(reclasses.length){
  if(reclasses.length!==1)
   throw new Error('REVISION_RECLASSIFICATION_UNVERIFIED');
  const e=value(reclasses[0]),a=e.lines||[];
  // An invoice corrected from employee to customer/supplier MUST keep its
  // historical employee reclassification. This cannot be validated against
  // the CURRENT owner ID after a genuine, audited cross-party revision.
  // Accept the original employee ID only when a signed correction journal
  // explicitly links that old owner to the replacement counterparty.
  const linkedEmployeeIds=new Set([e.employeeId]);
  // Employee-to-employee corrections share account 1104, so their approved
  // invoice audit entry (not a fabricated control-account journal) documents
  // the reassignment of the individual subledger owner.
  for(const event of invoice.statusHistory||[]){
    const c=event?.revisionChanges;
    const previous=c?.counterpartyId?.previous||c?.customerId?.previous;
    const next=c?.counterpartyId?.current||c?.customerId?.current;
    const approved=typeof event?.notes==='string'&&
      event.notes.startsWith('اعتماد تعديل الفاتورة محاسبيًا - revision-');
    if(approved&&linkedEmployeeIds.has(previous)&&next&&
       (c?.counterpartyType?.previous==='employee'||!c?.counterpartyType)&&
       (c?.counterpartyType?.current==='employee'||!c?.counterpartyType))
      linkedEmployeeIds.add(next);
  }
  const currentEmployee=(invoice.counterpartyType==='employee'||
    (!invoice.counterpartyType && /^emp-/.test(invoice.customerId||'')))&&
    linkedEmployeeIds.has(invoice.counterpartyId||invoice.employeeId||invoice.customerId);
  const historicEmployeeTransfer=corrections.some(j=>{
    const entry=value(j),transfer=entry.counterpartyTransfer;
    return entry.referenceId===invoice.id&&
      entry.approvedRevision===true&&entry.internalCorrection===true&&
      entry.correctionKind==='financial'&&entry.correctionGroupId&&
      transfer?.fromType==='employee'&&linkedEmployeeIds.has(transfer.fromId)&&
      ['customer','supplier'].includes(transfer.toType)&&
      typeof transfer.toId==='string'&&transfer.toId.length>0;
  });
  if(!currentEmployee&&!historicEmployeeTransfer)
   throw new Error('REVISION_RECLASSIFICATION_UNVERIFIED');
  if(e.referenceId!==invoice.id||!e.employeeId||
     e.sourceInvoiceNumber!==invoice.invoiceNumber||a.length!==2||
     a[0].accountCode!=='1104'||a[1].accountCode!=='1201'||
     Number(a[0].credit||0)!==0||Number(a[1].debit||0)!==0||
     minor(a[0].debit)!==minor(a[1].credit)||
     minor(a[0].debit)<=0)
   throw new Error('REVISION_RECLASSIFICATION_UNVERIFIED');
 }
 // Imported invoices may have more than one historic posting. Do not
 // accept the duplicates until signed correction journals reconcile their
 // combined NET posting to the latest authoritative invoice. The account
 // reconciliation and stock/COGS checks below are mandatory.
 if(!sales.length||linked.length!==sales.length+cogs.length+corrections.length+reclasses.length)
  throw new Error('REVISION_REQUIRES_RECONCILED_JOURNAL_HISTORY');
 if((sales.length>1||cogs.length>1)&&corrections.length===0)
  throw new Error('REVISION_DUPLICATE_HISTORY_NEEDS_APPROVED_CORRECTION');
 for(const j of linked)validateJournal(value(j));
 for(const j of corrections){
  const v=value(j);
  if(v.approvedRevision!==true||v.internalCorrection!==true||!v.correctionGroupId||
     !['revenue','financial','cogs'].includes(v.correctionKind))
   throw new Error('REVISION_UNVERIFIED_CORRECTION_JOURNAL');
 }
 const financialJournals=[...sales,...corrections.filter(j=>value(j).correctionKind!=='cogs'),...reclasses];
 const finance=financialDelta(invoice,proposed,accountMap(financialJournals));
 const cogsJournals=[...cogs,...corrections.filter(j=>value(j).correctionKind==='cogs')];
 const cogsMinor=sumAccount(cogsJournals,'5101');
 if(cogsMinor<0||!Number.isSafeInteger(cogsMinor))
  throw new Error('REVISION_INVALID_POSTED_COST');
 if(invoice.productionCostBasis){
  const expected=projectProductionMaterials(invoice.items,invoice.productionCostBasis);
  if(Math.round(expected.totalCost*100)!==cogsMinor)throw Error('PRODUCTION_REVISION_COGS_BASELINE_MISMATCH');
  const observed=new Map(),owned=[];
  for(const row of movements){const m=value(row);if(m.sourceInvoiceId!==invoice.id)continue;
   const initial=m.referenceType==='pos_invoice'&&m.type==='out_sale';
   const correction=m.referenceType==='invoice_correction'&&m.approvedRevision===true&&m.internalCorrection===true&&m.correctionGroupId&&['out_adjustment','in_adjustment'].includes(m.type);
   if(!initial&&!correction)throw Error('PRODUCTION_REVISION_STOCK_EVIDENCE_INVALID');
   if(!Number.isFinite(m.quantity)||m.quantity<=0||!Number.isFinite(m.unitPrice)||m.unitPrice<0||Math.round(m.quantity*m.unitPrice*100)!==minor(m.totalValue))throw Error('PRODUCTION_REVISION_MOVEMENT_VALUE_INVALID');
   const sign=m.type==='in_adjustment'?-1:1,prior=observed.get(m.itemId)||{q:0,c:0};
   observed.set(m.itemId,{q:prior.q+sign*m.quantity,c:prior.c+sign*minor(m.totalValue)});owned.push(m.id);
  }
  for(const row of expected.rows){const actual=observed.get(row.itemId);if(!actual||Math.abs(actual.q-row.quantity)>0.000001||actual.c!==minor(row.totalCost))throw Error('PRODUCTION_REVISION_STOCK_BASELINE_MISMATCH:'+row.itemId);observed.delete(row.itemId);}
  if([...observed.values()].some(r=>Math.abs(r.q)>0.000001||r.c!==0))throw Error('PRODUCTION_REVISION_EXTRA_STOCK');
  return {...plan,...finance,currentCOGSMinor:cogsMinor,expectedNextCOGSMinor:historicalRevisionCostMinor({...plan,currentCOGSMinor:cogsMinor}),costByItem:{},unpricedPhysicalIds:[],verifiedMovementIds:owned,legacyDuplicateDisplayMovementIds:[],preserveHistoricalCOGS:true};
 }
 // Some imported invoices have one verified AR/revenue posting but never
 // received an independently identifiable COGS or stock event. The missing
 // cost is NOT evidence that it equals zero. Still, a financial-only edit can
 // safely adjust the receivable and sale revenue without touching inventory.
 // Crucially: only when both snapshots describe the SAME physical sale.
 // Do not infer stock ownership from a reused public invoice number.
 const oldItems=invoice.items||[],newItems=proposed.items||[];
 const unchangedPhysicalSale=
  invoice.date===proposed.date&&invoice.warehouse===proposed.warehouse&&
  oldItems.length===newItems.length&&oldItems.every((old,index)=>{
   const next=newItems[index];
   return next && ['itemId','category','quantity','unit','hasDimensions',
    'length','width','count','unitCalculationType'].every(field=>
      JSON.stringify(old[field]??null)===JSON.stringify(next[field]??null));
  });
 const legacyBasis=invoice.legacyStockBasis||null;
 const virtualOriginalMovements=[];
 if(legacyBasis){
  // Reconstruction is a DOCUMENTARY basis, not a new stock transaction.
  // Approved sales lines and one already-posted cost journal are the source.
  // Never claim an original physical movement existed or deduct stock twice.
  if(legacyBasis.version!==1||legacyBasis.kind!=='approved_invoice_cost_basis'||
     legacyBasis.invoiceId!==invoice.id||
     legacyBasis.invoiceNumber!==invoice.invoiceNumber||
     !Array.isArray(legacyBasis.lines)||legacyBasis.lines.length===0||
     cogs.length!==1||value(cogs[0]).id!==legacyBasis.costJournalId)
   throw new Error('REVISION_LEGACY_COST_BASIS_UNVERIFIED');
  if(movements.some(row=>{
   const m=value(row);
   return m.type==='out_sale' &&
    ((m.sourceInvoiceId||m.referenceId)===invoice.id ||
     m.referenceNumber==='TEMP-'+invoice.id);
  }))throw new Error('REVISION_LEGACY_COST_BASIS_DOUBLE_SOURCE');
  let sum=0;
  for(const [index,line] of legacyBasis.lines.entries()){
   const quantity=Number(line.quantity),unitPrice=Number(line.unitPrice);
   if(!line.itemId||!Number.isFinite(quantity)||quantity<=0||
      !Number.isFinite(unitPrice)||unitPrice<0||
      minor(line.totalCost)!==minor(quantity*unitPrice))
    throw new Error('REVISION_LEGACY_COST_BASIS_INVALID_LINE');
   sum+=minor(line.totalCost);
   virtualOriginalMovements.push({value:{
    id:'basis-'+invoice.id+'-'+index,type:'out_sale',itemId:line.itemId,
    quantity,unitPrice,totalValue:line.totalCost,date:legacyBasis.invoiceDate,
    virtualLegacyBasis:true
   }});
  }
  const originalCost=sumAccount(cogs,'5101');
  if(sum!==originalCost||minor(legacyBasis.totalCost)!==sum)
   throw new Error('REVISION_LEGACY_COST_BASIS_JOURNAL_MISMATCH');
 }
 const provenStock=movements.some(row=>{
  const m=value(row);
  return (m.sourceInvoiceId||m.referenceId)===invoice.id ||
   (m.referenceNumber==='TEMP-'+invoice.id && m.date===invoice.date);
 });
 if(cogs.length===0&&
    corrections.every(row=>value(row).correctionKind!=='cogs')&&
    !provenStock&&unchangedPhysicalSale&&plan.stockDeltas.length===0){
  // There are intentionally no COGS / inventory changes in this revision.
  // A separate historical cost audit remains required; the approved invoice
  // retains this explicit marker so users never mistake the absence of COGS
  // for a verified zero-cost sale.
  return {...plan,...finance,currentCOGSMinor:0,expectedNextCOGSMinor:0,
   costByItem:{},unpricedPhysicalIds:[],verifiedMovementIds:[],
   legacyCostReviewRequired:true,legacyCostReviewReason:'MISSING_VERIFIED_HISTORICAL_COGS_AND_STOCK',
   legacyDuplicateDisplayMovementIds:[]};
 }

 // Legacy records sometimes have a valid COGS journal, but no stock
 // movement with an immutable invoice ID (only reused display numbers).
 // A financially sound price-only edit may change receivables/revenue while
 // leaving historical COGS and all stock exactly untouched. This is NOT a
 // substitute for tracing historical inventory or permission to edit qty.
 const financialOnlyWithoutStockProof=cogs.length===1&&corrections.length===0&&
  !provenStock&&!legacyBasis&&unchangedPhysicalSale&&plan.stockDeltas.length===0&&
  invoice.customerId===proposed.customerId&&
  invoice.subCustomerId===proposed.subCustomerId&&
  invoice.counterpartyType===proposed.counterpartyType&&
  plan.paymentDeltaMinor===0&&
  Object.keys(finance.paymentDeltas||{}).length===0;
 if(financialOnlyWithoutStockProof)
  return {...plan,...finance,currentCOGSMinor:cogsMinor,
   expectedNextCOGSMinor:cogsMinor,costByItem:{},
   unpricedPhysicalIds:[],verifiedMovementIds:[],
   legacyCostReviewRequired:true,
   legacyCostReviewReason:'UNVERIFIED_HISTORICAL_STOCK_SOURCE_FINANCIAL_ONLY',
   legacyDuplicateDisplayMovementIds:[],
   legacyForeignPublicNumberMovementIds:[]};

 // A pre-atomic legacy sale can have two stock HISTORY rows for the same
 // physical issue: one with the unique TEMP-<immutable invoice id>, and one
 // re-imported under its public INV-#### number. The latter number was reused
 // by unrelated earlier sales and is never reliable evidence of ownership.
 // Keep both rows in the audit database. For a price-only revision we can
 // safely use the unique TEMP row as cost/quantity evidence, because this
 // revision never writes or revalues inventory. An actual quantity/warehouse
 // revision with this duplication still requires a separate inventory audit.
 const candidates=movements.filter(m=>originalMovement(m,invoice));
 const trustedTemp=candidates.filter(row=>{
  const m=value(row);
  return m.referenceNumber==='TEMP-'+invoice.id &&
   !m.sourceInvoiceId&&!m.referenceId;
 });
 // A recycled public INV-#### number is not proof of stock ownership.
 // Exclude a different-item, display-number-only movement ONLY when the
 // immutable TEMP-<invoice id> movements independently prove every physical
 // invoice quantity AND the original COGS amount. Never delete the record.
 const expectedPhysical=quantities(invoice.items);
 const completeTempEvidence=(()=>{
  if(corrections.length||cogs.length!==1||trustedTemp.length===0)return false;
  const counted=new Map();
  let totalCost=0;
  try{
   for(const row of trustedTemp){
    const m=value(row),q=Number(m.quantity),price=Number(m.unitPrice);
    if(m.type!=='out_sale'||m.date!==invoice.date||!expectedPhysical.has(m.itemId)||
       !Number.isFinite(q)||q<=0||!Number.isFinite(price)||price<0||
       minor(m.totalValue||0)!==minor(q*price))return false;
    counted.set(m.itemId,(counted.get(m.itemId)||0)+q);
    totalCost+=minor(m.totalValue||0);
   }
  }catch{return false;}
  return totalCost===cogsMinor&&counted.size===expectedPhysical.size&&
   [...expectedPhysical].every(([id,qty])=>
    Math.abs((counted.get(id)||0)-qty)<0.000001);
 })();
 const unrelatedPublicNumberMovements=[];
 const sameIssue=(a,b)=>{
  const x=value(a),y=value(b);
  return x.itemId===y.itemId&&x.date===y.date&&
   Number(x.quantity)===Number(y.quantity)&&
   Number(x.unitPrice)===Number(y.unitPrice)&&
   minor(x.totalValue||0)===minor(y.totalValue||0);
 };
 const duplicateDisplayOnly=[];
 const originalMovements=virtualOriginalMovements.length?
  virtualOriginalMovements:candidates.filter(row=>{
  const m=value(row);
  if(m.referenceNumber!==invoice.invoiceNumber||m.sourceInvoiceId||m.referenceId)
   return true;
  if(completeTempEvidence&&m.type==='out_sale'){
   const expectedQty=expectedPhysical.get(m.itemId),movementQty=Number(m.quantity);
   const sameItemTemp=trustedTemp.filter(t=>value(t).itemId===m.itemId);
   const matchesTempQuantity=sameItemTemp.some(t=>
    Math.abs(Number(value(t).quantity)-movementQty)<0.000001);
   const matchesInvoiceQuantity=expectedQty!==undefined&&
    Math.abs(expectedQty-movementQty)<0.000001;
   // A different item OR a different quantity cannot be an additional
   // physical issue of an invoice whose immutable TEMP rows already prove
   // the entire original stock and COGS. Same-quantity conflicting cost
   // remains ambiguous, and must fail closed as before.
   if(expectedQty===undefined||(Number.isFinite(movementQty)&&movementQty>0&&
      !matchesTempQuantity&&!matchesInvoiceQuantity)){
    unrelatedPublicNumberMovements.push(row);
    return false;
   }
  }
  const matches=trustedTemp.filter(temp=>sameIssue(temp,row));
  // Do not guess when there are multiple identical temporary movements.
  if(matches.length!==1)return true;
  duplicateDisplayOnly.push(row);
  return false;
 });
 if(duplicateDisplayOnly.length&&
    (plan.stockDeltas.length!==0||invoice.warehouse!==proposed.warehouse||
     invoice.date!==proposed.date))
  throw new Error('REVISION_LEGACY_DOUBLE_STOCK_REQUIRES_INVENTORY_AUDIT');
 const correctedMovements=movements.filter(m=>value(m).referenceType==='invoice_correction'&&
    value(m).sourceInvoiceId===invoice.id);
 for(const m of correctedMovements){
  const v=value(m);
  if(v.approvedRevision!==true||v.internalCorrection!==true||!v.correctionGroupId||
     !['out_adjustment','in_adjustment'].includes(v.type))
   throw new Error('REVISION_UNVERIFIED_STOCK_CORRECTION');
 }
 const observed=new Map(),costs=new Map();
 let historicalCost=0;
 for(const row of [...originalMovements,...correctedMovements]){
  const v=value(row),q=Number(v.quantity),price=Number(v.unitPrice);
  if(!v.itemId||!Number.isFinite(q)||q<0||!Number.isFinite(price)||price<0||
     minor(v.totalValue||0)!==Math.round(q*price*100))
   throw new Error('REVISION_INVALID_STOCK_HISTORY');
  const prior=costs.get(v.itemId);
  if(prior!==undefined&&Math.abs(prior-price)>0.000001)
   throw new Error('REVISION_STOCK_COST_CHANGED_WITHOUT_REVALUATION');
  costs.set(v.itemId,price);
  const direction=v.type==='in_adjustment'?-1:1;
  observed.set(v.itemId,(observed.get(v.itemId)||0)+direction*q);
  historicalCost+=direction*minor(v.totalValue||0);
 }
 const expected=quantities(invoice.items);
 for(const [id,qty] of expected)
  if(Math.abs((observed.get(id)||0)-qty)>0.000001)
   throw new Error('REVISION_STOCK_BASELINE_MISMATCH:'+id);
 for(const [id,qty] of observed)
  if(!expected.has(id)&&Math.abs(qty)>0.000001)
   throw new Error('REVISION_EXTRA_STOCK_MOVEMENT:'+id);
 if(cogsMinor!==historicalCost)
  throw new Error('REVISION_COST_BASELINE_MISMATCH');
 const unpricedPhysicalIds=[...quantities(proposed.items).keys()].filter(id=>!costs.has(id));
 const calculateNextCost=()=>{
  if(unpricedPhysicalIds.length)return null;
  return historicalRevisionCostMinor({...plan,currentCOGSMinor:cogsMinor,costByItem:Object.fromEntries(costs)});
 };
 return {...plan,...finance,currentCOGSMinor:cogsMinor,
  expectedNextCOGSMinor:calculateNextCost(),costByItem:Object.fromEntries(costs),
  unpricedPhysicalIds,
  verifiedMovementIds:[...originalMovements,...correctedMovements]
   .filter(r=>!value(r).virtualLegacyBasis).map(r=>value(r).id),
  // Kept unchanged in the database; excluded solely from financial-only cost
  // proof so a repeated public number cannot double the invoice's inventory.
  legacyDuplicateDisplayMovementIds:duplicateDisplayOnly.map(r=>value(r).id),
  // Preserve each excluded unrelated stock event for independent audit.
  legacyForeignPublicNumberMovementIds:unrelatedPublicNumberMovements.map(r=>value(r).id),
  legacyUnverifiedPublicNumberMovementIds:virtualOriginalMovements.length?
   candidates.filter(r=>value(r).referenceNumber===invoice.invoiceNumber &&
    !value(r).sourceInvoiceId&&!value(r).referenceId).map(r=>value(r).id):[],
  legacyDocumentaryCostBasis:virtualOriginalMovements.length>0,
  legacyDocumentaryJournalId:virtualOriginalMovements.length?
   legacyBasis.costJournalId:undefined};
}
