import {verifyInvoiceRevisionBaseline} from './invoice-revision-baseline.mjs';
import {isDeepStrictEqual as eq} from 'node:util';
const val=r=>r.value??r;
const id=r=>r.record_id??val(r).id;
const integer=n=>Number.isFinite(n)&&Math.abs(n*100-Math.round(n*100))<1e-5?Math.round(n*100):NaN;
export function proveDeletedInvoice({invoiceId,tombstone,receipt,journals,stock}){
 const inv=receipt?.deletionAudit?.invoice,marker=inv?.costPostingEvidence;
 if(tombstone&&inv?.id===invoiceId&&inv.productionCostBasis&&receipt.deletionAudit.actorId&&receipt.changes?.some(c=>c.entity==='invoices'&&c.id===invoiceId&&c.value===null)){
  try{const owned=stock.filter(r=>val(r).sourceInvoiceId===invoiceId),js=journals.filter(r=>val(r).referenceId===invoiceId);
   const recorded=(entity,r)=>receipt.changes.some(c=>c.entity===entity&&c.id===id(r)&&eq(c.value,val(r)));
   const finalStock=owned.filter(r=>recorded('stockMovements',r)),finalJournals=js.filter(r=>recorded('journalEntries',r));
   if(finalStock.some(r=>val(r).type!=='in_adjustment'||!val(r).approvedRevision||!val(r).internalCorrection)||finalJournals.some(r=>val(r).referenceType!=='invoice_correction'||!val(r).approvedRevision))return null;
   verifyInvoiceRevisionBaseline({invoice:inv,proposed:inv,journals:js.filter(r=>!finalJournals.includes(r)),movements:owned.filter(r=>!finalStock.includes(r))});
   const net=new Map(),q=new Map();for(const r of js)for(const l of val(r).lines){const dr=integer(l.debit??0),cr=integer(l.credit??0);if(!Number.isFinite(dr)||!Number.isFinite(cr))return null;net.set(l.accountCode,(net.get(l.accountCode)||0)+dr-cr);}
   for(const r of owned){const m=val(r),sign=m.type==='in_adjustment'?1:-1,c=integer(m.totalValue);if(!['out_sale','out_adjustment','in_adjustment'].includes(m.type)||!Number.isFinite(c)||!Number.isFinite(m.quantity)||m.quantity<=0)return null;const p=q.get(m.itemId)||{qty:0,cost:0};q.set(m.itemId,{qty:p.qty+sign*m.quantity,cost:p.cost+sign*c});}
   if([...net.values()].some(n=>n!==0)||[...q.values()].some(x=>Math.abs(x.qty)>1e-6||x.cost!==0))return null;
   return {invoiceId,invoiceNumber:inv.invoiceNumber,journalIds:js.map(id),movementIds:owned.filter(r=>val(r).type!=='out_sale').map(id),originalMovementIds:owned.filter(r=>val(r).type==='out_sale').map(id),netStock:0,netLedger:0};
  }catch{return null;}
 }
 if(!tombstone||inv?.id!==invoiceId||marker?.source!=='verified_legacy_stock_movements'||!receipt.deletionAudit.actorId||!Array.isArray(receipt.changes)||!receipt.changes.some(c=>c.entity==='invoices'&&c.id===invoiceId&&c.value===null))return null;
 const ids=marker.recovery?.movementIds;
 if(!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length)return null;
 const original=ids.map(mid=>stock.find(r=>id(r)===mid));
 if(original.some(r=>!r))return null;
 const corrections=stock.filter(r=>val(r).sourceInvoiceId===invoiceId||val(r).referenceId===invoiceId).filter(r=>!ids.includes(id(r)));
 const js=journals.filter(r=>val(r).referenceId===invoiceId);
 if(!js.some(r=>val(r).referenceType==='pos_invoice')||!js.some(r=>id(r)===marker.recovery.costJournalId&&val(r).referenceType==='cogs')||!js.some(r=>val(r).referenceType==='invoice_correction')||!corrections.length)return null;
 const recorded=(entity,r)=>receipt.changes.some(c=>c.entity===entity&&c.id===id(r)&&eq(c.value,val(r)));
 // Narrow, exact documentary proof. Earlier corrections are not automatically excused.
 if(corrections.some(r=>!recorded('stockMovements',r)||val(r).type!=='in_adjustment'||!val(r).approvedRevision||!val(r).internalCorrection)||js.some(r=>val(r).referenceType==='invoice_correction'&&!recorded('journalEntries',r)))return null;
 const net=new Map();
 for(const r of js){
  const j=val(r);if(!Array.isArray(j.lines)||!j.lines.length||!['pos_invoice','cogs','invoice_correction'].includes(j.referenceType))return null;
  let balance=0;for(const l of j.lines){const dr=integer(l.debit??0),cr=integer(l.credit??0);if(!Number.isFinite(dr)||!Number.isFinite(cr)||dr<0||cr<0||!l.accountCode)return null;balance+=dr-cr;net.set(l.accountCode,(net.get(l.accountCode)||0)+dr-cr)}
  if(balance!==0)return null;
 }
 if([...net.values()].some(n=>n!==0))return null;
 const q=new Map();let originalCost=0;
 for(const [rows,sign] of [[original,-1],[corrections,1]])for(const r of rows){
  const m=val(r),qty=Number(m.quantity),cost=integer(m.totalValue);
  if(!m.itemId||!Number.isFinite(qty)||qty<=0||!Number.isFinite(cost)||cost<0||!Number.isFinite(m.balanceAfter)||!Number.isFinite(m.balanceBefore)||Math.abs(Number(m.balanceAfter)-Number(m.balanceBefore)-sign*qty)>1e-5)return null;
  if(sign<0&&(m.type!=='out_sale'||m.referenceType!=='pos_invoice'||!(m.sourceInvoiceId===invoiceId||(!m.sourceInvoiceId&&!m.referenceId&&m.referenceNumber==='TEMP-'+invoiceId))))return null;
  if(sign<0)originalCost+=cost;
  const prev=q.get(m.itemId)||{qty:0,cost:0};q.set(m.itemId,{qty:prev.qty+sign*qty,cost:prev.cost+sign*cost});
 }
 if(originalCost!==integer(marker.totalCost)||q.size!==marker.physicalItemCount||[...q.values()].some(x=>Math.abs(x.qty)>1e-6||x.cost!==0))return null;
 return {invoiceId,invoiceNumber:inv.invoiceNumber,journalIds:js.map(id),movementIds:corrections.map(id),originalMovementIds:ids,netStock:0,netLedger:0};
}
export async function loadDeletedInvoiceAuditProof(client,workspace,data){
 const present=new Set((data.invoices||[]).map(id));
 const refs=[...new Set((data.journalEntries||[]).map(val).filter(j=>['pos_invoice','cogs'].includes(j.referenceType)&&j.referenceId&&!present.has(j.referenceId)).map(j=>j.referenceId))];
 const proofs=[];
 for(const invoiceId of refs){
  const rows=(await client.query("SELECT receipt FROM sync_invoice_revision_requests WHERE workspace=$1 AND invoice_id=$2 AND receipt ? 'deletionAudit'",[workspace,invoiceId])).rows;
  if(rows.length!==1)continue;
  const tomb=(await client.query("SELECT value IS NULL AS deleted FROM sync_records WHERE workspace=$1 AND entity='invoices' AND record_id=$2",[workspace,invoiceId])).rows[0];
  const proof=proveDeletedInvoice({invoiceId,tombstone:tomb?.deleted===true,receipt:rows[0].receipt,journals:data.journalEntries||[],stock:data.stockMovements||[]});
  if(proof)proofs.push(proof);
 }
 return proofs;
}
