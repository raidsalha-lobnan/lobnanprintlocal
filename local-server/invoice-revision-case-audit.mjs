import {verifyInvoiceRevisionBaseline} from './invoice-revision-baseline.mjs';
import {summarizeInvoiceStockQuantityEvidence} from './invoice-stock-quantity-evidence.mjs';
import {summarizePostedInvoiceFinancialEvidence} from './invoice-financial-evidence.mjs';

// Inspect ONE immutable invoice ID, not every invoice and not a public invoice
// number that could have been reused historically. This is strictly read-only.
// A clean baseline WITHOUT the rejected proposed edit does not authorize it.
export async function auditInvoiceRevisionCaseReadOnly(pool,workspace,invoiceId){
 if(typeof invoiceId!=='string'||!/^[a-zA-Z0-9_.:-]{3,160}$/.test(invoiceId))
  throw new Error('INVOICE_AUDIT_INVALID_ID');
 const client=await pool.connect();
 let began=false;
 try{
  await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  began=true;
  const invoiceRecord=(await client.query(
   "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='invoices' AND record_id=$2 AND value IS NOT NULL",
   [workspace,invoiceId])).rows[0];
  if(!invoiceRecord?.value){
   await client.query('COMMIT');began=false;
   return null;
  }
  const invoice={...invoiceRecord.value,id:invoiceRecord.record_id};
  const [journalRows,movementRows]=await Promise.all([
   client.query(
    "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=$2",
    [workspace,invoiceId]),
   client.query(
    "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='stockMovements' AND (value->>'sourceInvoiceId'=$4 OR value->>'referenceId'=$4 OR value->>'referenceNumber'=$2 OR value->>'referenceNumber'=$3)",
    [workspace,invoice.invoiceNumber,'TEMP-'+invoiceId,invoiceId])
  ]);
  const journals=journalRows.rows,movements=movementRows.rows;
  // The invoice's displayed customer balance is only a cache. Read it for
  // diagnosis, never use it alone to approve AR corrections.
  const partyId=String(invoice.subCustomerId||invoice.customerId||'');
  const partyRecord=partyId?(await client.query(
   "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='parties' AND record_id=$2",
   [workspace,partyId])).rows[0]:null;
  let failureReason=null;
  try{
   verifyInvoiceRevisionBaseline({
    invoice,proposed:invoice,journals,movements
   });
  }catch(error){failureReason=String(error?.message||error).slice(0,300);}
  const types=journals.reduce((map,row)=>{
   const type=String(row.value?.referenceType||'other');
   map[type]=(map[type]||0)+1;return map;
  },Object.create(null));
  const suspicious=movements.filter(row=>{
   const m=row.value||{};
   const owner=m.sourceInvoiceId||m.referenceId;
   return (owner&&owner!==invoiceId)||
    (!owner&&m.date&&invoice.date&&m.date!==invoice.date);
  });
  // Review only. It is neither an accounting correction, an edit approval,
  // nor confirmation of the REJECTED proposed edit on the user's device.
  const result={
   invoiceId,invoiceNumber:String(invoice.invoiceNumber||''),
   version:invoiceRecord.version,date:String(invoice.date||''),
   status:failureReason?'historical_baseline_needs_review':'baseline_only_verified',
   reason:failureReason,
   evidence:{
    salesJournalCount:types.pos_invoice||0,
    cogsJournalCount:types.cogs||0,
    correctionJournalCount:types.invoice_correction||0,
    totalLinkedJournalCount:journals.length,
    stockMovementCandidateCount:movements.length,
    suspiciousStockMovementCount:suspicious.length
   },
   linkedJournalIds:journals.map(r=>r.record_id).slice(0,40),
   linkedMovementIds:movements.map(r=>r.record_id).slice(0,60),
   stockQuantityEvidence:summarizeInvoiceStockQuantityEvidence(invoice,movements),
   financialEvidence:summarizePostedInvoiceFinancialEvidence({invoice,journals,movements,partyRecord}),
   proposedEditVerified:false,automaticFinancialRepair:false,readOnly:true
  };
  await client.query('COMMIT');began=false;
  return result;
 }catch(error){
  if(began)await client.query('ROLLBACK').catch(()=>{});
  throw error;
 }finally{client.release();}
}
