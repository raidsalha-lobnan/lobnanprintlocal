import crypto from 'node:crypto';
import {InputError,validId} from './sync-domain.mjs';
import {planWorkshopAdvanceInvoiceAllocation} from './workshop-advance-allocation.mjs';

const fail=(code,status=409)=>{throw new InputError(code,status);};
const version=v=>Number.isSafeInteger(v)&&v>=1;

/**
 * Explicitly authorized, online-only advance allocation.
 *
 * The invoice is ALREADY POSTED and currently fully unpaid; the workshop
 * receipt was ALREADY POSTED separately, crediting the same customer's A/R.
 * Linking the TWO originals changes only invoice settlement counters and
 * cross-document references. It cannot collect cash, recognize revenue,
 * create another sale, or alter the original journal/treasury entries.
 *
 * No public UI action uses this while reversal/credit presentation is under
 * review. The HTTP endpoint is disabled unless deliberately enabled in
 * staging, and ADMIN + accounting/receipt rights are required even then.
 */
export async function applyWorkshopAdvanceToInvoice(
 service,workspace,request,actorId,access
){
 if(!request||request.confirmed!==true||
    !validId(request.orderId)||!validId(request.voucherId)||
    !validId(request.invoiceId)||!version(request.expectedOrderVersion)||
    !version(request.expectedVoucherVersion)||
    !version(request.expectedInvoiceVersion)||
    typeof request.reason!=='string'||request.reason.trim().length<6||
    request.reason.trim().length>500)
   fail('WORKSHOP_ALLOCATION_REQUEST_INVALID',422);
 if(!actorId||!access?.admin||access.profile?.id!==actorId||
    !access.can?.('edit')||!access.can('view_accounting')||
    !access.can('create_receipt')||!access.can('view_invoices')||
    !access.can('view_print_orders'))
   fail('WORKSHOP_ALLOCATION_PERMISSION_DENIED',403);
 const commandId='workshop-allocate-'+crypto.createHash('sha256')
   .update(workspace+'\x1f'+request.voucherId).digest('hex').slice(0,40);
 const proof=crypto.createHash('sha256').update(JSON.stringify({
   actorId,orderId:request.orderId,voucherId:request.voucherId,
   invoiceId:request.invoiceId,
   expectedOrderVersion:request.expectedOrderVersion,
   expectedVoucherVersion:request.expectedVoucherVersion,
   expectedInvoiceVersion:request.expectedInvoiceVersion,
   reason:request.reason.trim()
 })).digest('hex');
 return service.withTx(async client=>{
  await client.query('INSERT INTO sync_workspaces(id) VALUES($1) ON CONFLICT(id) DO NOTHING',[workspace]);
  await client.query('SELECT next_sequence FROM sync_workspaces WHERE id=$1 FOR UPDATE',[workspace]);
  const duplicate=await client.query(
   'SELECT actor_id,receipt FROM sync_commands WHERE workspace=$1 AND command_id=$2',
   [workspace,commandId]);
  if(duplicate.rows.length){
   const committed=duplicate.rows[0],v=committed.receipt?.changes?.find(
     c=>c.entity==='vouchers'&&c.id===request.voucherId)?.value;
   if(committed.actor_id!==actorId||!v||
      v.workshopAdvanceAllocationId!==commandId||
      v.workshopAdvanceAllocationProof!==proof||
      v.referenceInvoiceId!==request.invoiceId||
      v.workshopOrderId!==request.orderId)
     fail('WORKSHOP_ALLOCATION_RETRY_ID_OR_OWNER_MISMATCH',409);
   return committed.receipt;
  }
  const rows=(await client.query(
   `SELECT entity,record_id,version,value FROM sync_records
      WHERE workspace=$1 AND (
       (entity='printOrders' AND record_id=$2) OR
       (entity='vouchers' AND record_id=$3) OR
       (entity='invoices' AND record_id=$4)
      ) FOR UPDATE`,
   [workspace,request.orderId,request.voucherId,request.invoiceId])).rows;
  const single=(entity,id)=>{
   const found=rows.filter(r=>r.entity===entity&&r.record_id===id&&r.value);
   if(found.length!==1)fail('WORKSHOP_ALLOCATION_DOCUMENT_NOT_FOUND',404);
   if(!access.canRead?.(entity,found[0].value,id))
     fail('WORKSHOP_ALLOCATION_DOCUMENT_PERMISSION_DENIED',403);
   return found[0];
  };
  const orderRow=single('printOrders',request.orderId),
    voucherRow=single('vouchers',request.voucherId),
    invoiceRow=single('invoices',request.invoiceId);
  // All evidence queries are workspace-scoped, bounded to precisely the
  // two document IDs, and run under the same workspace FOR UPDATE lock.
  const [receipt,sale,treasury,linked,conflicts,otherJobs]=await Promise.all([
   client.query(
    "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=$2 AND value IS NOT NULL",
    [workspace,request.voucherId]),
   client.query(
    "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=$2 AND value->>'referenceType'='pos_invoice' AND value IS NOT NULL",
    [workspace,request.invoiceId]),
   client.query(
    "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='treasuries' AND value->>'accountCode'='CASH-1101' AND value IS NOT NULL",
    [workspace]),
   client.query(
    "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='vouchers' AND value->>'referenceInvoiceId'=$2 AND value IS NOT NULL",
    [workspace,request.invoiceId]),
   client.query(
    `SELECT entity,record_id FROM sync_records WHERE workspace=$1
       AND value IS NOT NULL AND (
        (entity='journalEntries' AND value->>'referenceId'=$2
          AND value->>'referenceType'='invoice_correction') OR
        (entity='salesReturns' AND (
          value->>'invoiceId'=$2 OR value->>'sourceInvoiceId'=$2 OR
          value->>'originalInvoiceId'=$2))
       ) LIMIT 1`,[workspace,request.invoiceId]),
   client.query(
    "SELECT record_id FROM sync_records WHERE workspace=$1 AND entity='printOrders' AND record_id<>$3 AND value->>'associatedInvoiceId'=$2 AND value IS NOT NULL LIMIT 1",
    [workspace,request.invoiceId,request.orderId])
  ]);
  if(otherJobs.rows.length)
   fail('WORKSHOP_ALLOCATION_INVOICE_HAS_DIFFERENT_WORKSHOP');
  const plan=planWorkshopAdvanceInvoiceAllocation({
   orderRow,voucherRow,invoiceRow,
   receiptJournalRows:receipt.rows,saleJournalRows:sale.rows,
   treasuryRows:treasury.rows,
   otherInvoiceReceiptRows:linked.rows,correctionRows:conflicts.rows,
   commandId,proof,now:new Date().toISOString(),
   expectedOrderVersion:request.expectedOrderVersion,
   expectedVoucherVersion:request.expectedVoucherVersion,
   expectedInvoiceVersion:request.expectedInvoiceVersion
  });
  const command={id:commandId,workspaceId:workspace,changes:plan.changes};
  const trusted={approved:true,actorId,commandId,proof,
   voucherId:request.voucherId,orderId:request.orderId,
   invoiceId:request.invoiceId};
  const receiptResult=await service.pushInTx(workspace,command,actorId,
    client,null,false,null,null,null,false,false,null,null,null,trusted);
  const saved=receiptResult?.changes?.find(c=>
    c.entity==='vouchers'&&c.id===request.voucherId)?.value;
  if(receiptResult?.commandId!==commandId||
     saved?.referenceInvoiceId!==request.invoiceId||
     saved?.workshopAdvanceAllocationProof!==proof)
   fail('WORKSHOP_ALLOCATION_COMMIT_ACK_MISSING');
  return receiptResult;
 });
}
