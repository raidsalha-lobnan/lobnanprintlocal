import {projectProductionMaterials} from './atomic-pos-builder.compiled.mjs';
import {verifyInvoiceRevisionBaseline} from './invoice-revision-baseline.mjs';
import {accountMap,invoiceAmounts,validatePostedSalesAccounts,isPhysical,minor} from './invoice-revision-ledger.mjs';
import {validateJournal} from './sync-domain.mjs';
const val=r=>r.value||r;
const active=r=>{const v=val(r);return v&&!v._deleted&&!v.deletedAt};
export function verifiedRevisionHistory(invoice,journals,movements,returns=[]){
 if((returns.length&&!invoice.productionCostBasis)||journals.some(r=>!active(r))||movements.some(r=>!active(r)))throw Error('REVISION_LINKED_RETURN_OR_DELETED_EVIDENCE_REVIEW');
 const p=verifyInvoiceRevisionBaseline({invoice,journals,movements,proposed:invoice});
 const cost=accountMap(journals.filter(r=>val(r).referenceType==='cogs'||(val(r).referenceType==='invoice_correction'&&val(r).correctionKind==='cogs')));
 if((cost.get('1301')||0)!==-p.currentCOGSMinor||[...cost.keys()].some(k=>!['5101','1301'].includes(k)))throw Error('NET_COGS_OFFSET_MISMATCH');
 if(p.legacyCostReviewRequired)throw Error(p.legacyCostReviewReason);
 if(p.expectedNextCOGSMinor!==p.currentCOGSMinor||p.stockDeltas.length||Object.keys(p.accountDeltas).length)throw Error('NET_REVISION_NOT_ZERO');
 if(!invoice.productionCostBasis&&invoice.items.some(isPhysical)&&p.currentCOGSMinor<=0)throw Error('REVISED_ZERO_COST_REVIEW');
 return {kind:p.legacyDocumentaryCostBasis?'documentary_basis':'net_history',totalCost:p.currentCOGSMinor/100,movementIds:p.verifiedMovementIds,documentaryJournalId:p.legacyDocumentaryJournalId};
}
export function historicalDateOnly(invoice,journals,movements){
 if(!invoice.tempInvoiceNumber||invoice.tempInvoiceNumber!=='TEMP-'+invoice.id||!movements.length)return null;
 const first=movements[0].value.date;
 if(!first||first===invoice.date||!movements.every(r=>active(r)&&val(r).date===first&&val(r).referenceNumber===invoice.tempInvoiceNumber&&!val(r).sourceInvoiceId&&!val(r).referenceId&&val(r).type==='out_sale'&&val(r).referenceType==='pos_invoice'))return null;
 const dates=(invoice.statusHistory||[]).filter(x=>x.revisionChanges);
 if(!dates.length||!dates.every(e=>/^revision-/.test(e.id||'')&&Object.keys(e.revisionChanges).length===1&&e.revisionChanges.date))return null;
 let previous=first;
 for(const e of dates){if(e.revisionChanges.date.previous!==previous)return null;previous=e.revisionChanges.date.current;}
 if(previous!==invoice.date||!invoice.postedAt||invoice.postedAt.slice(0,10)!==first)return null;
 if(journals.length!==2||journals.some(r=>!active(r)||val(r).date!==first||!['pos_invoice','cogs'].includes(val(r).referenceType)))return null;
 try{for(const j of journals)validateJournal(val(j));validatePostedSalesAccounts(invoice,accountMap(journals.filter(r=>val(r).referenceType==='pos_invoice')));}catch{return null}
 return first;
}
export function verifiedEmployeeReclassification(invoice,journals){
 try{
 if(!invoice.customerId||(invoice.employeeId&&invoice.employeeId!==invoice.customerId)||(invoice.counterpartyId&&invoice.counterpartyId!==invoice.customerId)||invoice.counterpartyType&&invoice.counterpartyType!=='employee')return false;
 const sales=journals.filter(j=>val(j).referenceType==='pos_invoice'),reclass=journals.filter(j=>val(j).referenceType==='counterparty_reclassification');
 if(sales.length!==1||reclass.length!==1||journals.some(j=>!active(j)||!['pos_invoice','cogs','counterparty_reclassification'].includes(val(j).referenceType)))return false;
 const j=val(reclass[0]),l=j.lines||[],due=invoiceAmounts(invoice).outstanding;
 if(due<=0||j.employeeId!==invoice.customerId||j.referenceId!==invoice.id||j.sourceInvoiceNumber!==invoice.invoiceNumber||l.length!==2||l[0].accountCode!=='1104'||l[1].accountCode!=='1201'||minor(l[0].debit)!==due||minor(l[1].credit)!==due||minor(l[0].credit||0)!==0||minor(l[1].debit||0)!==0)return false;
 for(const x of [...sales,...reclass])validateJournal(val(x));
 validatePostedSalesAccounts({...invoice,counterpartyType:'employee'},accountMap([...sales,...reclass]));return true;
 }catch{return false}
}
export function verifiedZeroCostSnapshot(invoice,linked,costs){
 const p=invoice.costPostingEvidence;
 if(invoice.productionCostBasis){try{const expected=projectProductionMaterials(invoice.items,invoice.productionCostBasis);if(!p||p.kind!=='verified_zero_cost'||expected.totalCost!==0||costs.length||!linked.length)return false;const actual=new Map();for(const r of linked){const m=val(r);if(!active(r)||m.sourceInvoiceId!==invoice.id||!Number.isFinite(m.quantity)||m.quantity<=0||m.totalValue!==0)return false;const sign=m.type==='in_adjustment'?-1:['out_sale','out_adjustment'].includes(m.type)?1:0;if(!sign)return false;actual.set(m.itemId,(actual.get(m.itemId)||0)+sign*m.quantity);}for(const r of expected.rows){if(Math.abs((actual.get(r.itemId)||0)-r.quantity)>1e-6)return false;actual.delete(r.itemId);}return [...actual.values()].every(n=>Math.abs(n)<1e-6);}catch{return false}}
 if(!p||p.version!==1||p.kind!=='verified_zero_cost'||p.source!=='atomic_pos_stock_movements'||p.totalCost!==0||p.historicalVerified!==true||p.noCOGSJournalNeeded!==true||costs.length||!linked.length)return false;
 const ids=p.sourceMovementIds;
 if(!Array.isArray(ids)||ids.length!==linked.length||new Set(ids).size!==ids.length)return false;
 const expected=new Map(),actual=new Map();
 for(const it of invoice.items||[]){if(!isPhysical(it))continue;if(!it.itemId||!Number.isFinite(it.quantity)||it.quantity<=0)return false;expected.set(it.itemId,(expected.get(it.itemId)||0)+it.quantity)}
 for(const r of linked){const m=val(r);if(!active(r)||!ids.includes(r.record_id||m.id)||m.sourceInvoiceId!==invoice.id||m.referenceType!=='pos_invoice'||m.type!=='out_sale'||!expected.has(m.itemId)||!Number.isFinite(m.quantity)||m.quantity<=0||m.unitPrice!==0||m.totalValue!==0||!Number.isFinite(m.balanceBefore)||!Number.isFinite(m.balanceAfter)||Math.abs(m.balanceBefore-m.balanceAfter-m.quantity)>1e-5)return false;actual.set(m.itemId,(actual.get(m.itemId)||0)+m.quantity)}
 return expected.size===p.physicalItemCount&&actual.size===expected.size&&[...expected].every(([k,q])=>Math.abs((actual.get(k)||0)-q)<1e-6);
}
