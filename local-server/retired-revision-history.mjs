import {isDeepStrictEqual as eq} from 'node:util';
import {verifiedRevisionHistory} from './invoice-historical-review.mjs';
import {invoiceAmounts,isPhysical} from './invoice-revision-ledger.mjs';

const assert=(ok,reason)=>{if(!ok)throw Error('RETIRED_HISTORY_'+reason)};
const val=r=>r.value;
const seq=e=>Number(e.sequence);
const at=e=>new Date(e.committed_at).getTime();
const changes=e=>Array.isArray(e.changes)?e.changes:[];
const row=c=>({record_id:c.id,version:c.version,value:c.value});
const invoiceSig=i=>({id:i.id,number:i.invoiceNumber,date:i.date,posted:i.postedAt,customer:i.customerId,sub:i.subCustomerId??null,type:i.counterpartyType??null,amounts:invoiceAmounts(i),items:i.items.map(x=>({id:x.itemId,category:x.category,quantity:x.quantity,price:x.unitPrice,discount:x.discount??0,tax:x.tax??0,total:x.total}))});
const journalSig=j=>({id:j.id,referenceId:j.referenceId,referenceType:j.referenceType,date:j.date,correctionKind:j.correctionKind,group:j.correctionGroupId,approved:j.approvedRevision,internal:j.internalCorrection,lines:j.lines.map(x=>({code:x.accountCode,debit:x.debit,credit:x.credit}))});
const movementSig=m=>({id:m.id,item:m.itemId,q:m.quantity,unit:m.unitPrice,total:m.totalValue,before:m.balanceBefore,after:m.balanceAfter,date:m.date,number:m.referenceNumber,ref:m.referenceType,type:m.type,owner:m.sourceInvoiceId??null,refId:m.referenceId??null,group:m.correctionGroupId,approved:m.approvedRevision,internal:m.internalCorrection});
const movementOK=m=>m&&Number.isFinite(m.quantity)&&m.quantity>0&&Number.isFinite(m.unitPrice)&&m.unitPrice>=0&&Number.isFinite(m.totalValue)&&Math.abs(m.quantity*m.unitPrice-m.totalValue)<0.005&&Number.isFinite(m.balanceBefore)&&Number.isFinite(m.balanceAfter)&&Math.abs(m.balanceAfter-m.balanceBefore-(m.type==='in_adjustment'?m.quantity:-m.quantity))<1e-6;
const stamp=id=>Number(/^(\w+)-(\d{13})-/.exec(id||'')?.[2]);
const one=(e,entity)=>{const c=changes(e);assert(c.length===1&&c[0].entity===entity&&c[0].value&&c[0].id===c[0].value.id,'ORIGINAL_EVENT');return c[0]};

// Documentary reconciliation only. Never re-create stock, grant return/edit authority,
// or infer that historical inventory cache values represent a physical stock count.
export function verifyRetiredRevisionHistory({invoice,journals,movements,returns=[],invoiceEvents,originalEvents,movementEvents,tombstones}){
 assert(!returns.length&&!invoice.legacyRepair&&!invoice.legacyStockBasis,'UNSUPPORTED_DOCUMENT');
 const sales=journals.filter(r=>val(r).referenceType==='pos_invoice'),costs=journals.filter(r=>val(r).referenceType==='cogs'),corrections=journals.filter(r=>val(r).referenceType==='invoice_correction');
 assert(sales.length===1&&costs.length===1&&corrections.length>=1&&journals.length===2+corrections.length,'JOURNAL_SET');
 assert(movements.length>0&&movements.every(r=>val(r).referenceType==='invoice_correction'&&val(r).sourceInvoiceId===invoice.id&&movementOK(val(r))),'LIVE_MOVEMENT_SET');
 const initial=invoiceEvents[0],original=one(initial,'invoices').value;
 assert(original.id===invoice.id&&original.invoiceNumber===invoice.invoiceNumber&&original.postedAt===invoice.postedAt&&original.isAccountingPosted===true&&original.date===invoice.date&&original.customerId===invoice.customerId,'ORIGINAL_IDENTITY');
 const count=new Set(original.items.filter(isPhysical).map(x=>x.itemId)).size;
 assert(count>0&&count<=100&&originalEvents.length===count+3,'ORIGINAL_EVENT_COUNT');
 assert(originalEvents.every((e,n)=>seq(e)===seq(initial)-2+n&&Math.abs(at(e)-at(initial))<=10000),'ORIGINAL_EVENT_ORDER');
 assert(eq(one(originalEvents[2],'invoices').value,original),'ORIGINAL_SNAPSHOT');
 const originalJournals=[one(originalEvents[0],'journalEntries'),one(originalEvents[1],'journalEntries')].map(row);
 assert(originalJournals.every(j=>val(j).referenceId===invoice.id&&Number.isFinite(stamp(j.record_id))&&Math.abs(stamp(j.record_id)-Date.parse(original.postedAt))<=10000&&journals.some(x=>x.record_id===j.record_id&&eq(journalSig(val(x)),journalSig(val(j))))),'ORIGINAL_JOURNAL_PROVENANCE');
 const archived=originalEvents.slice(3).map(e=>one(e,'stockMovements')).map(row);
 assert(new Set(archived.map(r=>r.record_id)).size===count&&new Set(archived.map(r=>val(r).itemId)).size===count,'ORIGINAL_STOCK_IDENTITY');
 assert(archived.every(r=>{const m=val(r);return r.version===1||Number(r.version)===1 ? m.type==='out_sale'&&m.referenceType==='pos_invoice'&&m.referenceNumber===invoice.invoiceNumber&&m.date===original.date&&!m.sourceInvoiceId&&!m.referenceId&&movementOK(m)&&Number.isFinite(stamp(r.record_id))&&Math.abs(stamp(r.record_id)-Date.parse(original.postedAt))<=10000:false}),'ORIGINAL_STOCK_PROVENANCE');
 const group=val(corrections[0]).correctionGroupId;
 assert(/^revision-/.test(group||'')&&[...corrections,...movements].every(r=>val(r).correctionGroupId===group&&val(r).approvedRevision===true&&val(r).internalCorrection===true),'CORRECTION_GROUP');
 const revisions=invoiceEvents.filter(e=>e.command_id===group.slice(9));
 assert(revisions.length===1&&seq(revisions[0])>seq(originalEvents.at(-1)),'CORRECTION_EVENT');
 const rev=revisions[0],revised=changes(rev).filter(c=>c.entity==='invoices'&&c.id===invoice.id);
 assert(revised.length===1&&eq(invoiceSig(revised[0].value),invoiceSig(invoice)),'CORRECTION_INVOICE');
 for(const r of corrections)assert(changes(rev).some(c=>c.entity==='journalEntries'&&c.id===r.record_id&&c.value&&eq(journalSig(c.value),journalSig(val(r)))),'CORRECTION_JOURNAL');
 for(const r of movements)assert(changes(rev).some(c=>c.entity==='stockMovements'&&c.id===r.record_id&&c.value&&eq(movementSig(c.value),movementSig(val(r)))),'CORRECTION_STOCK');
 let retirement=null;
 for(const r of archived){
   const history=movementEvents.flatMap(e=>changes(e).filter(c=>c.entity==='stockMovements'&&c.id===r.record_id).map(c=>({e,c})));
   const last=history.at(-1),first=history[0],tomb=tombstones.find(t=>t.record_id===r.record_id);
   assert(history.length>=2&&Number(first.c.version)===1&&eq(movementSig(first.c.value),movementSig(val(r))),'STOCK_HISTORY_START');
   assert(last.c.value===null&&/^retire-legacy-stock-history-\d{8}-\d+$/.test(last.e.command_id||'')&&seq(last.e)>seq(rev)&&changes(last.e).every(c=>c.entity==='stockMovements'&&c.value===null),'RETIREMENT_EVENT');
   assert(tomb&&tomb.value===null&&Number(tomb.version)===Number(last.c.version),'STOCK_TOMBSTONE');
   assert(history.slice(0,-1).every(({c},n)=>Number(c.version)===n+1&&c.value&&eq(movementSig(c.value),movementSig(val(r))))&&Number(last.c.version)===history.length,'STOCK_HISTORY_CHANGED');
   assert(retirement===null||retirement===seq(last.e),'RETIREMENT_GROUP');
   retirement=seq(last.e);
 }
 // These copies are a documentary attribution after the event identity checks; never persisted.
 const attributed=archived.map(r=>({...r,value:{...r.value,sourceInvoiceId:invoice.id}}));
 const initialProof=verifiedRevisionHistory(original,originalJournals,attributed,[]);
 const finalProof=verifiedRevisionHistory(invoice,journals,[...attributed,...movements],[]);
 return {kind:'retired_history_documentary',totalCost:finalProof.totalCost,originalCost:initialProof.totalCost,archivedMovementIds:archived.map(r=>r.record_id),movementIds:movements.map(r=>r.record_id),originalEventSequence:seq(initial),revisionEventSequence:seq(rev),retirementEventSequence:retirement,inventoryCountVerified:false,retiredMovementsRestored:false};
}

// Only exceptional unresolved revision cases are read from the event archive.
// Each query uses the same read-only repeatable-read snapshot as the main audit.
export async function loadRetiredRevisionEvidence(client,workspace,data,preliminary){
 const result=new Map();
 const read=async(sql,args)=>(await client.query(sql,args)).rows;
 for(const c of preliminary.cases.filter(x=>x.category==='review'&&x.reason.startsWith('REVISION_STOCK_BASELINE_MISMATCH:'))){
   try{
   const invoice=data.invoices.find(r=>r.record_id===c.id)?.value;if(!invoice)continue;
   const invoiceEvents=await read("SELECT sequence,command_id,committed_at,changes FROM sync_events WHERE workspace=$1 AND EXISTS (SELECT 1 FROM jsonb_array_elements(changes) x WHERE x->>'entity'='invoices' AND x->>'id'=$2) ORDER BY sequence",[workspace,c.id]);
   if(!invoiceEvents.length)continue;
   const initial=invoiceEvents[0],original=one(initial,'invoices').value;
   const count=new Set(original.items.filter(isPhysical).map(x=>x.itemId)).size;
   if(!count||count>100)continue;
   const originalEvents=await read("SELECT sequence,command_id,committed_at,changes FROM sync_events WHERE workspace=$1 AND sequence BETWEEN $2 AND $3 ORDER BY sequence",[workspace,seq(initial)-2,seq(initial)+count]);
   const ids=originalEvents.slice(3).map(e=>one(e,'stockMovements').id);
   const movementEvents=await read("SELECT sequence,command_id,committed_at,changes FROM sync_events WHERE workspace=$1 AND EXISTS (SELECT 1 FROM jsonb_array_elements(changes) x WHERE x->>'entity'='stockMovements' AND x->>'id'=ANY($2::text[])) ORDER BY sequence",[workspace,ids]);
   const tombstones=await read("SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='stockMovements' AND record_id=ANY($2::text[])",[workspace,ids]);
   result.set(c.id,{invoiceEvents,originalEvents,movementEvents,tombstones});
   }catch(e){if(!String(e.message).startsWith('RETIRED_HISTORY_'))throw e;}
 }
 return result;
}
