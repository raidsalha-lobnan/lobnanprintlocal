import {projectProductionMaterials} from './atomic-pos-builder.compiled.mjs';
import {isPhysical} from './invoice-revision-ledger.mjs';
import {assessWorkspaceRecords} from './operational-health-audit.mjs';
import {assessFinancialChains} from './financial-chain-audit.mjs';
import crypto from 'node:crypto';
import {verifiedRevisionHistory,historicalDateOnly} from './invoice-historical-review.mjs';
import {verifyRetiredRevisionHistory} from './retired-revision-history.mjs';
const val=r=>r.value;
const money=x=>{if(typeof x!=='number'||!Number.isFinite(x)||Math.abs(x*100-Math.round(x*100))>1e-5)throw Error('INVALID_MONEY');return Math.round(x*100)};
const qty=x=>{if(typeof x!=='number'||!Number.isFinite(x)||x<=0||Math.abs(x*1e6-Math.round(x*1e6))>1e-5)throw Error('INVALID_QUANTITY');return Math.round(x*1e6)};
const by=(rows,key)=>{const map=new Map();for(const r of rows){const k=key(r);if(k){if(!map.has(k))map.set(k,[]);map.get(k).push(r)}}return map};
const digest=x=>crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
export function assessInvoiceCostEvidence(entities){
 const invoices=(entities.invoices||[]).filter(r=>r.value&&!r.value._deleted&&!r.value.deletedAt&&r.value.isAccountingPosted===true&&r.value.workflowStatus!=='quotation');
 const journals=by(entities.journalEntries||[],r=>val(r)?.referenceId);
 const movements=by(entities.stockMovements||[],r=>val(r)?.sourceInvoiceId||val(r)?.referenceId);
 const byNumber=by(entities.stockMovements||[],r=>val(r)?.referenceNumber);
 const returns=by(entities.salesReturns||[],r=>val(r)?.invoiceId);
 const numbers=by(invoices,r=>val(r).invoiceNumber);
 const cases=[];
 for(const r of invoices){
  const i=val(r),id=r.record_id,related=journals.get(id)||[],stock=movements.get(id)||[];
  const sales=related.filter(r=>val(r).referenceType==='pos_invoice'),costs=related.filter(r=>val(r).referenceType==='cogs');
  const marker=i.costPostingEvidence;
  const result={id,number:i.invoiceNumber,version:r.version,recorded:!!marker,category:'review',reason:'',journalIds:related.map(r=>r.record_id),movementIds:stock.map(r=>r.record_id)};
  try{
   if(!i.invoiceNumber||numbers.get(i.invoiceNumber)?.length!==1||i.invoiceNumber.startsWith('TEMP-'))throw Error('INVOICE_IDENTITY_REVIEW');
   if(!Array.isArray(i.items)||!i.items.length)throw Error('EMPTY_LINES');
   if(related.some(r=>val(r).referenceType==='invoice_correction')||i.legacyRepair||i.legacyStockBasis){
    const relevant=[...new Set([...stock,...(byNumber.get('TEMP-'+id)||[]),...(byNumber.get(i.invoiceNumber)||[])])];
    let proof;
    try{proof=verifiedRevisionHistory(i,related,relevant,returns.get(id)||[]);}catch(error){
     const retired=entities.retiredRevisionEvidence?.get(id);
     if(!retired||!String(error.message).startsWith('REVISION_STOCK_BASELINE_MISMATCH:'))throw error;
     proof=verifyRetiredRevisionHistory({invoice:i,journals:related,movements:relevant,returns:returns.get(id)||[],...retired});
    }
    result.category='verified';result.reason=proof.kind==='retired_history_documentary'?'VERIFIED_RETIRED_REVISION_DOCUMENTARY_HISTORY':proof.kind==='documentary_basis'?'VERIFIED_DOCUMENTARY_COST_BASIS':'VERIFIED_NET_REVISION_HISTORY';result.historicalProof=proof;cases.push(result);continue;
   }
   if(sales.length!==1)throw Error('SALES_JOURNAL_COUNT');
   const salesLines=val(sales[0]).lines;
   const total=money(i.baseTotalAmount??i.totalAmount);
   if(!Array.isArray(salesLines)||salesLines.reduce((n,l)=>n+money(l.debit??0)-money(l.credit??0),0)!==0||
     salesLines.reduce((n,l)=>n+money(l.debit??0),0)!==total||
     salesLines.reduce((n,l)=>n+money(l.credit??0),0)!==total)throw Error('SALES_JOURNAL_TOTAL');
   const expected=new Map();
   const production=i.productionCostBasis?projectProductionMaterials(i.items,i.productionCostBasis):null;
   if(production)for(const row of production.rows)expected.set(row.itemId,qty(row.quantity));
   else for(const line of i.items){
    if(!line.itemId||!line.category)throw Error('ITEM_CLASSIFICATION_UNPROVEN');
    if(!isPhysical(line))continue;
    expected.set(line.itemId,(expected.get(line.itemId)||0)+qty(line.quantity));
   }
   const owned=stock.filter(r=>val(r).type==='out_sale'&&val(r).referenceType==='pos_invoice'&&val(r).sourceInvoiceId===id);
   const temporary=(byNumber.get('TEMP-'+id)||[]).filter(r=>val(r).type==='out_sale');
   // TEMP-<immutable record ID> is the historical atomic identity, not a reused printable number.
   const priorDate=historicalDateOnly(i,related,temporary);
   const legacyTemp=temporary.filter(r=>!val(r).sourceInvoiceId&&!val(r).referenceId&&val(r).referenceType==='pos_invoice'&&val(r).date===(priorDate||i.date));
   if(temporary.some(r=>!owned.includes(r)&&!legacyTemp.includes(r))||owned.length&&legacyTemp.length)throw Error('AMBIGUOUS_TEMP_STOCK_HISTORY');
   const linked=owned.length?owned:legacyTemp;
   result.stockIdentity=owned.length?'explicit_id':legacyTemp.length?'immutable_temp_id':'missing';
   if(stock.some(r=>!linked.includes(r)&&['out_sale','out_adjustment','in_adjustment'].includes(val(r).type)))throw Error('NON_ATOMIC_STOCK_HISTORY');
   if((byNumber.get(i.invoiceNumber)||[]).some(r=>val(r).type==='out_sale'&&!val(r).sourceInvoiceId&&!val(r).referenceId))throw Error('UNOWNED_STOCK_WITH_SAME_NUMBER');
   result.warehouseEvidence=linked.every(r=>!!val(r).warehouseId)?'explicit':'requires_branch_or_single_warehouse_resolution';
   result.dateDifferences=linked.filter(r=>val(r).date!==i.date).length;
   const actual=new Map();let cost=0;
   for(const r of linked){
    const m=val(r);
    if(!expected.has(m.itemId)||actual.has(m.itemId)||!Number.isFinite(m.balanceBefore)||!Number.isFinite(m.balanceAfter)||Math.abs(m.balanceBefore-m.balanceAfter-m.quantity)>1e-5)throw Error('STOCK_LINE_UNPROVEN');
    actual.set(m.itemId,qty(m.quantity));const n=money(m.totalValue);if(production&&n!==money(production.rows.find(x=>x.itemId===m.itemId).totalCost))throw Error('PRODUCTION_STOCK_VALUE_MISMATCH');if(n<0)throw Error('NEGATIVE_COST');cost+=n;
   }
   if(expected.size!==actual.size||[...expected].some(([id,q])=>actual.get(id)!==q))throw Error('STOCK_QUANTITY_MISMATCH');
   if(cost>0){
    if(costs.length!==1)throw Error('COGS_JOURNAL_COUNT');
    const l=val(costs[0]).lines;
    if(l.length!==2||l[0].accountCode!=='5101'||l[1].accountCode!=='1301'||money(l[0].debit)!==cost||money(l[1].credit)!==cost||money(l[0].credit??0)!==0||money(l[1].debit??0)!==0)throw Error('COGS_JOURNAL_MISMATCH');
   }else if(costs.length)throw Error('ZERO_COST_JOURNAL_REVIEW');
   const evidence={version:1,kind:cost>0?'posted_cogs':expected.size?'verified_zero_cost':'non_stock_service',physicalItemCount:expected.size,totalCost:cost/100,source:'atomic_pos_stock_movements'};
   if(priorDate&&!marker&&cost>0&&!returns.get(id)?.length&&linked.every(r=>r.record_id===val(r).id)){
    result.category='verified';result.reason='VERIFIED_HISTORICAL_DATE_CHANGE';result.historicalProof={kind:'date_only',originalDate:priorDate,finalDate:i.date,totalCost:cost/100,movementIds:linked.map(r=>r.record_id)};
   }else if(marker){
    if(Object.keys(evidence).filter(k=>k!=='source').some(k=>marker[k]!==evidence[k])||!['atomic_pos_stock_movements','verified_legacy_stock_movements'].includes(marker.source))throw Error('EXISTING_MARKER_MISMATCH');
    if(marker.source==='verified_legacy_stock_movements'&&(!marker.recovery||marker.recovery.costJournalId!==costs[0]?.record_id||!Array.isArray(marker.recovery.movementIds)||marker.recovery.movementIds.length!==linked.length||linked.some(r=>!marker.recovery.movementIds.includes(r.record_id))))throw Error('LEGACY_PROOF_MISMATCH');
    result.category='verified';result.reason='EXACT_DOCUMENT_AND_COST_CHAIN';
   }else if(!expected.size){
    result.category='service_review';result.reason='NO_PHYSICAL_STOCK_REQUIRES_HISTORICAL_CLASSIFICATION';
   }else if(result.dateDifferences||cost<=0||linked.some(r=>r.record_id!==val(r).id)||returns.get(id)?.length){
    result.reason='LEGACY_EVIDENCE_EXTRA_REVIEW';
   }else{
    result.category='metadata_candidate';result.reason='EXACT_ID_QUANTITY_COST_AND_JOURNAL_MATCH';
    result.proposal={costPostingEvidence:evidence,proofHash:digest({invoice:r,journals:related,stock:linked}),costJournalId:costs[0]?.record_id,movementIds:linked.map(r=>r.record_id)};
   }
  }catch(e){result.reason=e.message;}
  cases.push(result);
 }
 const counts={},reasons={};for(const c of cases){counts[c.category]=(counts[c.category]||0)+1;reasons[c.reason]=(reasons[c.reason]||0)+1;}
 return {posted:cases.length,recorded:cases.filter(c=>c.recorded).length,missing:cases.filter(c=>!c.recorded).length,unresolvedMissing:cases.filter(c=>!c.recorded&&c.category!=='verified').length,verifiedWithoutMarker:cases.filter(c=>!c.recorded&&c.category==='verified').length,counts,reasons,cases};
}
export function comprehensiveInvoiceAudit(entities){
 const cost=assessInvoiceCostEvidence(entities);
 const operational=assessWorkspaceRecords(entities);
 const financial=assessFinancialChains(entities);
 const val=r=>r?.value??r??{};
 const codes=['1301','1302'];
 const inventoryLedgerReview={warehouses:(entities.warehouses||[]).length,accounts:codes.map(code=>{
  const a=(entities.accounts||[]).map(val).find(x=>x.code===code);
  const journalNet=(entities.journalEntries||[]).flatMap(r=>val(r).lines||[]).filter(l=>l.accountCode===code).reduce((n,l)=>n+Math.round(Number(l.debit||0)*100)-Math.round(Number(l.credit||0)*100),0)/100;
  return {code,name:a?.name??null,balance:a?.balance??null,journalNet};
 }),purchases:(entities.purchases||[]).map(val).map(p=>({number:p.invoiceNumber,date:p.date,inventoryLedgerAccountCode:p.inventoryLedgerAccountCode??null,inventoryLines:(entities.journalEntries||[]).map(val).filter(j=>j.referenceId===p.id&&j.referenceType==='purchase').flatMap(j=>j.lines||[]).filter(l=>codes.includes(l.accountCode)).map(l=>({code:l.accountCode,debit:l.debit,credit:l.credit}))}))};
 return {readOnly:true,createdAt:new Date().toISOString(),cost,operational,financial,inventoryLedgerReview,verifiedDeletedInvoices:entities.verifiedDeletedInvoices||[],disclaimer:'Indicators require reconciliation; no financial or stock corrections are performed by this audit.'};
}
