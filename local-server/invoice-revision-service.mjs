import {loadLinkedAmendmentContext,partitionSourceSettlement,sourceSaleProposal,reattachSourceSettlement} from './voucher-amendment-linked.mjs';
import {preserveProductionRevisionBasis,activeProductionVersion} from './atomic-pos-builder.compiled.mjs';
import crypto from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {InputError,validId} from './sync-domain.mjs';
import {verifyInvoiceRevisionBaseline,historicalRevisionCostMinor} from './invoice-revision-baseline.mjs';
import {buildVerifiedInvoiceRevisionBundle} from './invoice-revision-bundle.mjs';
import {planFailedInvoiceEditRecovery} from './invoice-legacy-recovery.mjs';
import {isUnchangedPosInvoice,descriptionOnlyInvoiceAmendment} from './invoice-revision-noop.mjs';
import {isPhysical,isDelivery,minor,invoiceAmounts} from './invoice-revision-ledger.mjs';
import {validateProposedInvoice} from './invoice-revision-arithmetic.mjs';
import {proveInvoiceOnlyPartyBalance} from './invoice-party-balance.mjs';
import {buildVerifiedInvoiceDeletionPayments} from './invoice-deletion-payments.mjs';
import {validateInvoiceCounterparty} from './invoice-counterparty.mjs';
import {normalizeInvoicePaymentStatus} from './invoice-revision-tender-routing.mjs';
import {buildVerifiedInitialInvoicePosting} from './initial-invoice-posting.mjs';
import {staleSubCustomerRevision} from './invoice-subcustomer-history.mjs';

/**
 * Authenticated server-side invoice correction. There are no client-provided
 * journals or stock movements. The source document, ledger and versions are
 * loaded and locked in one PostgreSQL transaction.
 */
export async function revisePostedInvoice(service,workspace,request,actorId,access,{deleteConfirmed=false}={}){
 if(!request||!validId(request.commandId)||!validId(request.invoiceId)||
   !Number.isSafeInteger(request.expectedVersion)||request.expectedVersion<1||
   (deleteConfirmed ? (request.confirmed!==true || request.proposed!==undefined) : (!request.proposed||typeof request.proposed!=='object'||Array.isArray(request.proposed))))
  throw new InputError('INVALID_INVOICE_REVISION_REQUEST',422);
 const hash=crypto.createHash('sha256').update(JSON.stringify({
  invoiceId:request.invoiceId,expectedVersion:request.expectedVersion,proposed:request.proposed,...(deleteConfirmed?{deleteConfirmed:true,...(request.recoverLegacy===true?{recoverLegacy:true}:{})}:{})
 })).digest('hex');
 return service.withTx(async client=>{
  await client.query('INSERT INTO sync_workspaces(id) VALUES($1) ON CONFLICT(id) DO NOTHING',[workspace]);
  await client.query('SELECT next_sequence,next_invoice FROM sync_workspaces WHERE id=$1 FOR UPDATE',[workspace]);
  const duplicate=await client.query(
   'SELECT request_fingerprint,actor_id,receipt FROM sync_invoice_revision_requests WHERE workspace=$1 AND request_id=$2',
   [workspace,request.commandId]);
  if(duplicate.rows.length){
   const d=duplicate.rows[0];
   if(d.request_fingerprint!==hash)throw new InputError('INVOICE_REVISION_ID_REUSED',409);
   if(d.actor_id!==actorId)throw new InputError('INVOICE_REVISION_WRONG_OWNER',403);
   const {deletionAudit,...receipt}=d.receipt;
   return receipt;
  }
  if(request.documentRecovery===true){
   const prior=await client.query('SELECT 1 FROM sync_commands WHERE workspace=$1 AND command_id=$2',[workspace,request.commandId]);
   if(prior.rows.length)throw new InputError('DOCUMENT_RECOVERY_ALREADY_COMMITTED_DIFFERENT_REQUEST',409);
  }
  const result=await client.query(
   "SELECT version,value FROM sync_records WHERE workspace=$1 AND entity='invoices' AND record_id=$2",
   [workspace,request.invoiceId]);
  const stored=result.rows[0];
  if(!stored?.value)throw new InputError('INVOICE_REVISION_NOT_FOUND',404);
  const actual=Number(stored.version);
  if(deleteConfirmed&&!access?.canDeleteInvoice?.(stored.value))throw new InputError('INVOICE_DELETE_PERMISSION_DENIED',403);
  let metadataOnlyRecovery=false;
  if(deleteConfirmed&&request.recoverLegacy===true&&actual===request.expectedVersion+1&&stored.value.costPostingEvidence?.source==='verified_legacy_stock_movements'){
   const proof=stored.value.costPostingEvidence.recovery?.proofHash;
   if(typeof proof==='string'&&/^[a-f0-9]{64}$/.test(proof)){
    const history=(await client.query("SELECT e.command_id, c->'value' AS value,c->>'version' AS version FROM sync_events e CROSS JOIN LATERAL jsonb_array_elements(e.changes) c WHERE e.workspace=$1 AND c->>'entity'='invoices' AND c->>'id'=$2 AND c->>'version'=ANY($3::text[])",[workspace,request.invoiceId,[String(request.expectedVersion),String(actual)]])).rows;
    const before=history.filter(r=>Number(r.version)===request.expectedVersion),after=history.filter(r=>Number(r.version)===actual);
    const {costPostingEvidence,...rest}=stored.value;
    metadataOnlyRecovery=before.length===1&&after.length===1&&after[0].command_id==='recover-cost-'+proof&&isDeepStrictEqual(after[0].value,stored.value)&&isDeepStrictEqual(before[0].value,rest);
   }
  }
  if(actual!==request.expectedVersion&&!metadataOnlyRecovery)
   throw new InputError('VERSION_CONFLICT',409,
    {entity:'invoices',id:request.invoiceId,expectedVersion:request.expectedVersion,actualVersion:actual});
  let invoice=stored.value,proposed=request.proposed;
  if(staleSubCustomerRevision(invoice))
   throw new InputError('INVOICE_SUBCUSTOMER_HISTORICAL_REPAIR_REQUIRED',409);
  const originalSnapshot=invoice;
  let deletionVouchers=[],deletionVoucherIds=[];
  if(deleteConfirmed){
   if(!access?.canDeleteInvoice?.(invoice))throw new InputError('INVOICE_DELETE_PERMISSION_DENIED',403);
   const refs=(await client.query("SELECT entity,record_id FROM sync_records WHERE workspace=$1 AND entity IN ('salesReturns','printOrders','debtClearings','treasuryTransactions') AND value IS NOT NULL AND (value->>'invoiceId'=$2 OR value->>'referenceInvoiceId'=$2 OR value->>'sourceInvoiceId'=$2 OR value->>'associatedInvoiceId'=$2 OR value->>'relatedDocId'=$2 OR value->>'referenceId'=$2) LIMIT 1",[workspace,invoice.id])).rows;
   if(refs.length)throw new InputError('INVOICE_DELETE_LINKED_DOCUMENT_REVIEW_REQUIRED',409);
   deletionVouchers=(await client.query("SELECT record_id AS id,version,value FROM sync_records WHERE workspace=$1 AND entity='vouchers' AND value IS NOT NULL AND (value->>'invoiceId'=$2 OR value->>'referenceInvoiceId'=$2 OR value->>'sourceInvoiceId'=$2 OR value->>'relatedDocId'=$2 OR value->>'referenceId'=$2)",[workspace,invoice.id])).rows;
   if(deletionVouchers.length){
    if(deletionVouchers.some(v=>v.value?.relatedDocType!=='sale'||v.value?.relatedDocId!==invoice.id||!v.id.startsWith('vch-mini-')))throw new InputError('INVOICE_DELETE_LINKED_DOCUMENT_REVIEW_REQUIRED',409);
    const postedVouchers=(await client.query("SELECT record_id FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=ANY($2::text[]) LIMIT 1",[workspace,deletionVouchers.map(v=>v.id)])).rows;
    if(postedVouchers.length)throw new InputError('INVOICE_DELETE_LINKED_DOCUMENT_REVIEW_REQUIRED',409);
   }
   proposed={...invoice,items:[],subtotal:0,discountTotal:0,taxRate:0,taxAmount:0,additionalCharges:0,totalAmount:0,baseTotalAmount:0,paidAmount:0,basePaidAmount:0,remainingAmount:0,baseRemainingAmount:0,cashPaidAmount:0,bankPaidAmount:0,cashBaseAmount:0,bankBaseAmount:0};
  }
  const saveDeletion=async(command,posted)=>{
   const receipt=await service.pushInTx(workspace,command,actorId,client,invoice.id,false,null,{entity:'invoices',id:invoice.id,posted,voucherIds:deletionVoucherIds,branchId:invoice.branchId,companyId:invoice.companyId});
   const deletionAudit={invoice:originalSnapshot,vouchers:deletionVouchers.map(v=>v.value),actorId,actorName:access.profile?.fullName||access.profile?.username||actorId,deletedAt:new Date().toISOString(),reason:request.recoverLegacy===true?'recovered original user-confirmed deletion':'user-confirmed deletion',requestedVersion:request.expectedVersion,metadataOnlyRecovery};
   await client.query('INSERT INTO sync_invoice_revision_requests(workspace,request_id,invoice_id,request_fingerprint,actor_id,receipt) VALUES($1,$2,$3,$4,$5,$6)',[workspace,request.commandId,invoice.id,hash,actorId,JSON.stringify({...receipt,deletionAudit})]);
   return receipt;
  };
  if(!deleteConfirmed&&!access?.canReviseInvoice?.(invoice,proposed))
   throw new InputError('INVOICE_REVISION_PERMISSION_DENIED',403);
  if(invoice.id!==request.invoiceId||proposed.id!==invoice.id||
     proposed.invoiceNumber!==invoice.invoiceNumber)
   throw new InputError('INVOICE_REVISION_IDENTITY_IMMUTABLE',422);
  // A client may preserve the old 'credit' badge even after changing the
  // actual receipt to paid-by-wallet. The server derives the authoritative
  // status from amounts and tender allocation, not this stale UI flag.
  const tenderChanged=!deleteConfirmed&&[
   'paidAmount','basePaidAmount','cashPaidAmount','bankPaidAmount',
   'cashBaseAmount','bankBaseAmount','paymentMethod',
   'cashTreasuryCode','bankTreasuryCode','treasuryAccountCode'
  ].some(field=>JSON.stringify(invoice[field]??null)!==JSON.stringify(proposed[field]??null));
  if(tenderChanged&&invoice.workflowStatus!=='quotation')
   proposed=normalizeInvoicePaymentStatus(proposed);
  // Crossing the quotation/sale boundary is not a descriptive amendment.
  // Require a separate verified posting/reversal workflow, never hide a posted sale.
  if((invoice.workflowStatus==='quotation')!==(proposed.workflowStatus==='quotation'))
   throw new InputError('QUOTATION_REQUIRES_SEPARATE_POSTING_WORKFLOW',422);
  // Quotes have no posted baseline. Permit edits only after proving absence
  // of linked financial/stock documents; never reclassify a posted sale.
  if(invoice.workflowStatus==='quotation'){
   const paymentKeys=['paidAmount','basePaidAmount','cashPaidAmount','bankPaidAmount','cashBaseAmount','bankBaseAmount'];
   if(invoice.isAccountingPosted!==false || invoice.postedAt ||
      paymentKeys.some(key=>Number(invoice[key]??0)!==0||Number(proposed[key]??0)!==0))
    throw new InputError('QUOTATION_FINANCIAL_HISTORY_NEEDS_REVIEW',409);
   const evidence=(await client.query(
    "SELECT entity,record_id FROM sync_records WHERE workspace=$1 AND entity IN ('journalEntries','stockMovements','vouchers','treasuryTransactions') AND (value->>'referenceId'=$2 OR value->>'sourceInvoiceId'=$2 OR value->>'referenceInvoiceId'=$2 OR value->>'invoiceId'=$2 OR value->>'referenceNumber'=ANY($3::text[])) LIMIT 1",
    [workspace,invoice.id,[invoice.invoiceNumber,invoice.tempInvoiceNumber,'TEMP-'+invoice.id].filter(Boolean)])).rows;
   if(evidence.length)throw new InputError('QUOTATION_FINANCIAL_HISTORY_NEEDS_REVIEW',409);
   if(deleteConfirmed)return saveDeletion({id:request.commandId,workspaceId:workspace,changes:[{entity:'invoices',id:invoice.id,expectedVersion:actual,value:null}]},false);
   const now=new Date().toISOString();
   // Allow only form-editable quotation fields. Preserve server identity and
   // historical metadata; never accept a client's posted flag or payment.
   const amended={...invoice};
   for(const key of ['date','customerId','counterpartyType','counterpartyId','employeeId',
    'customerName','customerPhone','customerTaxNumber','subCustomerId','subCustomerName','subCustomerPhone',
    'customCustomerText','items','subtotal','discountTotal','taxRate','taxAmount','additionalCharges',
    'totalAmount','baseTotalAmount','currency','currencySymbol','exchangeRate','warehouse','branch','branchId',
    'representative','notes','paymentNotes','deliveryDate']){
    if(Object.prototype.hasOwnProperty.call(proposed,key))amended[key]=proposed[key];
   }
   // A quotation revision also receives a complete snapshot.
   for(const key of ['customerId','counterpartyId','counterpartyType','employeeId','subCustomerId','subCustomerName','subCustomerPhone','customCustomerText']){
    if(!Object.prototype.hasOwnProperty.call(proposed,key))delete amended[key];
   }
   Object.assign(amended,{isAccountingPosted:false,workflowStatus:'quotation',paymentMethod:'credit',
    paymentStatus:'unpaid',status:'unpaid',paidAmount:0,basePaidAmount:0,cashPaidAmount:0,bankPaidAmount:0,
    cashBaseAmount:0,bankBaseAmount:0,remainingAmount:amended.totalAmount,updatedAt:now});
   if(typeof amended.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(amended.date)||
      !Number.isFinite(Date.parse(amended.date+'T00:00:00Z'))||
      new Date(amended.date+'T00:00:00Z').toISOString().slice(0,10)!==amended.date||
      (['ILS','₪',undefined].includes(amended.currency)&&Number(amended.exchangeRate||1)!==1))
    throw new InputError('QUOTATION_INVALID_DATE_OR_RATE',422);
   try{validateProposedInvoice(amended,{original:invoice});}
   catch(error){throw new InputError('INVOICE_REVISION_INVALID_ARITHMETIC',422,{reason:String(error.message)});}
   if(amended.subCustomerId){
    const sub=(await client.query("SELECT value FROM sync_records WHERE workspace=$1 AND entity='parties' AND record_id=$2",[workspace,amended.subCustomerId])).rows[0]?.value;
    if(!sub||sub.isSubCustomer!==true||sub.parentPartyId!==amended.customerId)
     throw new InputError('INVOICE_REVISION_SUBCUSTOMER_PARENT_MISMATCH',409);
   }
   if(!access.canReviseInvoice(invoice,amended))throw new InputError('INVOICE_REVISION_PERMISSION_DENIED',403);
   const command={id:request.commandId,workspaceId:workspace,changes:[{entity:'invoices',id:invoice.id,expectedVersion:actual,value:amended}]};
   const receipt=await service.pushInTx(workspace,command,actorId,client,invoice.id);
   await client.query('INSERT INTO sync_invoice_revision_requests(workspace,request_id,invoice_id,request_fingerprint,actor_id,receipt) VALUES($1,$2,$3,$4,$5,$6)',
    [workspace,request.commandId,invoice.id,hash,actorId,JSON.stringify(receipt)]);
   return receipt;
  }
  // An existing UNPOSTED invoice has no sales journal to reverse. Reuse the
  // existing durable revision command ID; build a complete initial posting
  // from PostgreSQL records in this SAME locked transaction, never a second
  // invoice or an isolated React stock/ledger write.
  if(!deleteConfirmed && invoice.isAccountingPosted===false &&
     ['ready','delivered'].includes(proposed.workflowStatus) &&
     proposed.workflowStatus!==invoice.workflowStatus){
   const changes=await buildVerifiedInitialInvoicePosting(
     client,workspace,invoice,proposed,actual,request.commandId,
     actorId,access.profile?.fullName||access.profile?.username||actorId);
   const command={id:request.commandId,workspaceId:workspace,
     atomicInvoiceId:invoice.id,changes};
   const receipt=await service.pushInTx(workspace,command,actorId,client,
     invoice.id,false,null,null,null,false,false,invoice.id);
   await client.query(
    'INSERT INTO sync_invoice_revision_requests(workspace,request_id,invoice_id,request_fingerprint,actor_id,receipt) VALUES($1,$2,$3,$4,$5,$6)',
    [workspace,request.commandId,invoice.id,hash,actorId,JSON.stringify(receipt)]);
   return receipt;
  }
  // A review/save without business changes must never re-post or repair accounting.
  // Confirm the authoritative invoice version and permissions first; return its
  // existing row as an acknowledgement without touching journals, balances or stock.
  if(!deleteConfirmed&&isUnchangedPosInvoice(invoice,proposed)){
   const receipt={commandId:request.commandId,changes:[{
    entity:'invoices',id:invoice.id,version:actual,value:invoice
   }]};
   await client.query(
    'INSERT INTO sync_invoice_revision_requests(workspace,request_id,invoice_id,request_fingerprint,actor_id,receipt) VALUES($1,$2,$3,$4,$5,$6)',
    [workspace,request.commandId,invoice.id,hash,actorId,JSON.stringify(receipt)]);
   return receipt;
  }
  const descriptionAmendment=descriptionOnlyInvoiceAmendment(invoice,proposed);
  if(!deleteConfirmed&&descriptionAmendment){
   if(invoice.isAccountingPosted!==true &&
      proposed.workflowStatus!==invoice.workflowStatus)
    throw new InputError('INVOICE_REQUIRES_INITIAL_POSTING_WORKFLOW',422);
   const now=new Date().toISOString();
   const amended={...descriptionAmendment,updatedAt:now,
    statusHistory:[...(invoice.statusHistory||[]),{
     id:'revision-'+request.commandId,userName:'معالجة مركزية',
     date:now.slice(0,10),createdAt:now,
     previousStatus:invoice.workflowStatus||'new',
     newStatus:proposed.workflowStatus||invoice.workflowStatus||'new',
     notes:'تعديل بيانات وصفية دون أثر محاسبي'
    }]};
   const command={id:request.commandId,workspaceId:workspace,changes:[{
    entity:'invoices',id:invoice.id,expectedVersion:actual,value:amended
   }]};
   const receipt=await service.pushInTx(workspace,command,actorId,client,invoice.id);
   await client.query(
    'INSERT INTO sync_invoice_revision_requests(workspace,request_id,invoice_id,request_fingerprint,actor_id,receipt) VALUES($1,$2,$3,$4,$5,$6)',
    [workspace,request.commandId,invoice.id,hash,actorId,JSON.stringify(receipt)]);
   return receipt;
  }
  // Telegram invoices created before the fix may omit the warehouse name.
  // Attribute them only when PostgreSQL confirms ONE registered warehouse.
  // Rebase both snapshots in memory: this is NOT a warehouse transfer and
  // must not generate an artificial return/issue of historical stock.
  if(typeof invoice.warehouse!=='string'||!invoice.warehouse.trim()){
    const registered=await client.query(
      "SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity='warehouses'",
      [workspace]);
    if(registered.rows.length!==1)
      throw new InputError('INVOICE_REVISION_LEGACY_WAREHOUSE_UNRESOLVED',409);
    const authoritativeName=String(registered.rows[0].value?.name||'').trim();
    if(!authoritativeName)
      throw new InputError('INVOICE_REVISION_LEGACY_WAREHOUSE_UNRESOLVED',409);
    const requested=typeof proposed.warehouse==='string'?proposed.warehouse.trim():'';
    if(requested&&requested!==authoritativeName&&requested!==registered.rows[0].record_id)
      throw new InputError('INVOICE_REVISION_LEGACY_WAREHOUSE_MISMATCH',409);
    invoice={...invoice,warehouse:authoritativeName};
    proposed={...proposed,warehouse:authoritativeName};
  }
  let sourceSettlement=null;
  if(!deleteConfirmed&&Number(invoice.receiptVoucherTotalBase||0)>0){
   // Use the authoritative later receipt only to locate the locked graph; its
   // entire allocation is verified before altering any source invoice tender.
   const linked=(await client.query("SELECT value FROM sync_records WHERE workspace=$1 AND entity='vouchers' AND value->>'referenceInvoiceId'=$2 AND value IS NOT NULL AND COALESCE(value->>'status','')<>'reversed' LIMIT 1",[workspace,invoice.id])).rows[0]?.value;
   if(!linked)throw new InputError('INVOICE_LINKED_SETTLEMENT_BASELINE_REVIEW',409);
   sourceSettlement=partitionSourceSettlement(await loadLinkedAmendmentContext(client,workspace,linked,access));
   invoice={...sourceSettlement.direct,warehouse:invoice.warehouse};proposed=sourceSaleProposal(sourceSettlement,proposed);
   proposed=normalizeInvoicePaymentStatus(proposed);
  }
  // Corrective changes keep the immutable original journal and stock audit.
  // Ordinary invoice reports read the latest stored date and warehouse.
  const currency=v=>(v==='₪'||!v)?'ILS':String(v);
  if(currency(invoice.currency)!==currency(proposed.currency))
   throw new InputError('INVOICE_REVISION_CURRENCY_DENOMINATION_WORKFLOW_REQUIRED',422);
  if(typeof proposed.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(proposed.date)||
     !Number.isFinite(Date.parse(proposed.date+'T00:00:00Z'))||
     new Date(proposed.date+'T00:00:00Z').toISOString().slice(0,10)!==proposed.date)
   throw new InputError('INVOICE_REVISION_DATE_INVALID',422);
  if(typeof proposed.warehouse!=='string'||!proposed.warehouse.trim())
   throw new InputError('INVOICE_REVISION_WAREHOUSE_REQUIRED',422);
  const rate=Number(proposed.exchangeRate||1);
  if(!Number.isFinite(rate)||rate<=0)
   throw new InputError('INVOICE_REVISION_RATE_INVALID',422);
  // The ILS base currency is always valued at 1 ILS per ILS.
  if(currency(proposed.currency)==='ILS'&&Math.abs(rate-1)>0.000001)
   throw new InputError('INVOICE_REVISION_BASE_CURRENCY_RATE_MUST_BE_ONE',422);
  // A settled foreign-currency payment needs its actual settlement currency,
  // holding account and FX variance account. Never invent a new receivable or
  // revalue an already-collected amount without these documents.
  if(Math.abs(Number(invoice.exchangeRate||1)-rate)>0.0000001&&
    Number(invoice.basePaidAmount??invoice.paidAmount??0)>0)
   throw new InputError('INVOICE_REVISION_PAID_FX_SETTLEMENT_NEEDS_REVIEW',409,{
    invoiceNumber:invoice.invoiceNumber,oldRate:invoice.exchangeRate||1,
    proposedRate:rate,manualReviewRequired:true,
    reason:'Foreign currency rate change for a settled payment requires verified FX settlement and gain/loss accounting'
   });
  const distinctTender=v=>((v.cashPaidAmount||0)>0&&v.cashCurrency&&v.cashCurrency!==(v.currency||'ILS'))||((v.bankPaidAmount||0)>0&&v.bankCurrency&&v.bankCurrency!==(v.currency||'ILS'));
  if(!deleteConfirmed&&(distinctTender(invoice)||distinctTender(proposed)))throw new InputError('INVOICE_REVISION_MULTICURRENCY_TENDER_REQUIRES_REVIEW',409,{invoiceNumber:invoice.invoiceNumber,manualReviewRequired:true});
  if(invoice.productionCostBasis){
   if(!deleteConfirmed&&(await client.query("SELECT record_id FROM sync_records WHERE workspace=$1 AND entity='salesReturns' AND value IS NOT NULL AND value->>'invoiceId'=$2 LIMIT 1",[workspace,invoice.id])).rows.length)throw new InputError('PRODUCTION_REVISION_LINKED_RETURN_REVIEW_REQUIRED',409);
   // The persisted original basis is authoritative. A client's new catalog costs are ignored.
   const extra=Object.create(null);
   for(const line of proposed.items||[]){if(Object.prototype.hasOwnProperty.call(invoice.productionCostBasis,line.itemId))continue;
    const row=(await client.query("SELECT value FROM sync_records WHERE workspace=$1 AND entity='inventory' AND record_id=$2",[workspace,line.itemId])).rows[0]?.value;
    const prior=row&&activeProductionVersion(row,invoice.createdAt||invoice.postedAt);
    if(!prior)throw new InputError('PRODUCTION_REVISION_HISTORICAL_ADDITION_UNPROVEN',409,{itemId:line.itemId});
    extra[line.itemId]=prior;
   }
   proposed={...proposed,productionCostBasis:preserveProductionRevisionBasis(invoice.productionCostBasis,proposed.items,extra)};
  }else if(proposed.productionCostBasis){const {productionCostBasis:discarded,...safe}=proposed;proposed=safe;}
  try{validateProposedInvoice(proposed,{original:invoice,allowEmpty:deleteConfirmed});}
  catch(error){throw new InputError('INVOICE_REVISION_INVALID_ARITHMETIC',422,
   {reason:String(error.message)});}
  const journalRows=(await client.query(
   "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=$2",
   [workspace,invoice.id])).rows;
  const movementRows=(await client.query(
   "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='stockMovements' AND (value->>'sourceInvoiceId'=$4 OR value->>'referenceId'=$4 OR value->>'referenceNumber'=$2 OR value->>'referenceNumber'=$3)",
   [workspace,invoice.invoiceNumber,'TEMP-'+invoice.id,invoice.id])).rows;
  let plan,legacyRecovery=null;
  try{
   plan=verifyInvoiceRevisionBaseline({invoice,proposed,journals:journalRows,movements:movementRows,allowEmptyProposed:deleteConfirmed});
  }catch(error){
   if(deleteConfirmed||invoice.productionCostBasis||sourceSettlement)throw new InputError('INVOICE_DELETE_BASELINE_REVIEW_REQUIRED',409,{reason:String(error.message)});
   // Recover only fully evidenced failed historical edits. A recent customer
   // balance event must prove that the old-to-new debit was ALREADY applied.
   // Otherwise the legacy duplicate remains quarantined for accounting review.
   try{
    const partyRow=(await client.query(
     "SELECT record_id AS id,version,value FROM sync_records WHERE workspace=$1 AND entity='parties' AND record_id=$2",
     [workspace,invoice.customerId])).rows[0];
    if(!partyRow)throw new Error('LEGACY_REPAIR_PARTY_MISSING');
    const eventRows=(await client.query(
     "SELECT e.sequence,c->'value' AS value FROM sync_events e CROSS JOIN LATERAL jsonb_array_elements(e.changes) c WHERE e.workspace=$1 AND c->>'entity'='parties' AND c->>'id'=$2 ORDER BY e.sequence",
     [workspace,invoice.customerId])).rows;
    legacyRecovery=planFailedInvoiceEditRecovery({
     invoice,proposed,journals:journalRows,movements:movementRows,
     party:{...partyRow.value,id:partyRow.id},partyEvents:eventRows
    });
    plan=legacyRecovery.plan;
    // Evidence-based legacy recovery only. Never repeat the already-applied
    // customer delta or silently alter cash/bank receipts.
    plan.accountDeltas={'1201':plan.totalDeltaMinor,'4101':-plan.totalDeltaMinor};
    plan.paymentDeltas={};
   }catch(recoveryError){
    const types=journalRows.reduce((counts,row)=>{
     const type=String(row.value?.referenceType||'unknown');
     counts[type]=(counts[type]||0)+1;
     return counts;
    },{});
    const questionableMovements=movementRows.filter(row=>{
     const m=row.value||{};
     const owned=m.sourceInvoiceId||m.referenceId;
     // Stock movements identified only by a display invoice number are not
     // proof if the dates differ from the posted source invoice.
     return (owned&&owned!==invoice.id)||
       (!owned&&m.date&&invoice.date&&m.date!==invoice.date);
    });
    throw new InputError('INVOICE_REVISION_BASELINE_NEEDS_RECONCILIATION',409,{
     invoiceId:invoice.id,invoiceNumber:invoice.invoiceNumber,
     reason:String(error.message),legacyReason:String(recoveryError.message),
     manualReviewRequired:true,
     linkedJournalIds:journalRows.map(r=>r.record_id).slice(0,50),
     linkedStockMovementIds:movementRows.map(r=>r.record_id).slice(0,50),
     diagnosis:{
      salesJournalCount:types.pos_invoice||0,
      cogsJournalCount:types.cogs||0,
      correctionJournalCount:types.invoice_correction||0,
      stockMovementCandidateCount:movementRows.length,
      stockMovementsWithUnverifiedDateOrOwner:questionableMovements.length,
      invoiceDate:invoice.date,
      baselineRequiresAccountantReview:true
     }
    });
   }
  }
  if(deleteConfirmed&&(plan.legacyCostReviewRequired || plan.expectedNextCOGSMinor!==0))throw new InputError('INVOICE_DELETE_BASELINE_REVIEW_REQUIRED',409);
  const counterpartyType=inv=>inv.counterpartyType||
   ((inv.employeeId&&inv.employeeId===inv.customerId)||
    /^emp-/.test(inv.customerId||'')?'employee':'customer');
  const originalType=counterpartyType(invoice),nextType=counterpartyType(proposed);
  // A posted sale may be corrected from/to a customer, supplier or employee.
  // Never infer the new legal counterparty from a display name: verify its
  // immutable identity against the authoritative PostgreSQL directory.
  // Existing historical identities are established by the verified ledger;
  // they are not rewritten or fabricated by this check.
  const originalCounterpartyId=invoice.counterpartyId||invoice.customerId;
  const proposedCounterpartyId=proposed.counterpartyId||proposed.customerId;
  if(!deleteConfirmed&&
     (originalType!==nextType||originalCounterpartyId!==proposedCounterpartyId)){
    await validateInvoiceCounterparty(client,workspace,{
     ...proposed,counterpartyType:nextType
    });
  }
  // Payment deltas for all three types are accepted ONLY after verifying the
  // original sales ledger and the actual source/target treasury records. The
  // correction builder posts an explicit counterparty transfer (when required)
  // and an independent receipt/reversal, never a second sales invoice.
  // Reversing an already-posted cash/bank receipt must be a deliberate,
  // attributable correction: no silent bank withdrawal just because a box
  // was changed from "paid" to "credit" in the editor.
  const decreasesPostedReceipt=Object.values(plan.paymentDeltas||{}).some(v=>v<0);
  // For confirmed deletion, the exact original treasury deposit is proved
  // and reversed by buildVerifiedInvoiceDeletionPayments below. A delete has
  // no editable proposed form, so the edit-only operator evidence check
  // would otherwise reject all legitimate paid invoice deletions.
  // All ordinary paid-amount reductions still require settlement evidence.
  if(decreasesPostedReceipt&&!deleteConfirmed){
   const evidence=proposed.revisionSettlementEvidence;
   const validReason=typeof evidence?.reason==='string'&&
    evidence.reason.trim().length>=12&&evidence.reason.length<=1000;
   const validDate=typeof evidence?.confirmedAt==='string'&&
    /^\d{4}-\d{2}-\d{2}T/.test(evidence.confirmedAt)&&
    Number.isFinite(Date.parse(evidence.confirmedAt));
   if(evidence?.kind!=='operator_verified_correction'||!validReason||!validDate)
    throw new InputError('INVOICE_REVISION_SETTLEMENT_REVERSAL_REQUIRES_EVIDENCE',422);
  }
  // Employee receivables are computed by the employee subledger. Never
  // create fictitious employee rows inside 'parties'.
  if(!legacyRecovery){
   const oldParty=invoice.subCustomerId||invoice.customerId;
   const newParty=proposed.subCustomerId||proposed.customerId;
   const contributions=new Map();
   const apply=(id,delta)=>{
    if(!id||!delta)return;
    contributions.set(id,(contributions.get(id)||0)+delta);
   };
   if(originalType!=='employee')apply(oldParty,-invoiceAmounts(invoice).outstanding);
   if(nextType!=='employee')apply(newParty,invoiceAmounts(proposed).outstanding);
   plan.customerBalanceChanges=[...contributions]
    .filter(([,amountMinor])=>amountMinor!==0)
    .map(([partyId,amountMinor])=>({partyId,amountMinor}));
  }
  // Never attach a receivable to a sub-customer from another parent account.
  if(proposed.subCustomerId){
   if(nextType!=='customer')
    throw new InputError('INVOICE_REVISION_SUBCUSTOMER_WRONG_TARGET',422);
   const sub=(await client.query(
    "SELECT value FROM sync_records WHERE workspace=$1 AND entity='parties' AND record_id=$2",
    [workspace,proposed.subCustomerId])).rows[0]?.value;
   if(!sub||!sub.isSubCustomer||
      (sub.parentPartyId&&sub.parentPartyId!==proposed.customerId))
    throw new InputError('INVOICE_REVISION_SUBCUSTOMER_PARENT_MISMATCH',409);
  }
  const partyIds=[...new Set(plan.customerBalanceChanges.map(x=>x.partyId))];
  const itemIds=[...new Set([
   ...plan.stockDeltas.map(x=>x.itemId),
   ...(invoice.productionCostBasis?Object.values(proposed.productionCostBasis).flatMap(b=>b.kind==='production-standard-v1'?b.components.map(c=>c.itemId):[]):[]),
   ...[...(proposed.items||[]),...(invoice.items||[])].filter(x=>!isDelivery(x))
    .map(x=>x.itemId).filter(Boolean)
  ])];
  const partyRecords=partyIds.length?(await client.query(
   "SELECT record_id AS id,version,value FROM sync_records WHERE workspace=$1 AND entity='parties' AND record_id=ANY($2::text[])",
   [workspace,partyIds])).rows:[];
  if(!legacyRecovery&&invoiceAmounts(proposed).outstanding<0&&
     partyRecords.some(p=>p.id===(proposed.subCustomerId||proposed.customerId)&&p.value.code==='CUST-0001'))
   throw new InputError('INVOICE_REVISION_ACCOUNT_PAYMENT_REQUIRES_CUSTOMER',422);
  const inventoryRecords=itemIds.length?(await client.query(
   "SELECT record_id AS id,version,value FROM sync_records WHERE workspace=$1 AND entity='inventory' AND record_id=ANY($2::text[])",
   [workspace,itemIds])).rows:[];
  // Many imported parties had a zero cached balance while their verified
  // unpaid invoices already represented the real receivable in the statement.
  // Normalize only when there are NO other document types and every source
  // invoice matches a posted account-1201 journal, avoiding double posting.
  if(originalType==='customer'&&nextType==='customer'&&
     !invoice.subCustomerId&&!proposed.subCustomerId&&
     invoice.customerId===proposed.customerId&&
     plan.customerBalanceChanges.length===1&&partyRecords.length===1){
   const partyId=invoice.customerId;
   const party=partyRecords[0]?.value;
   if(partyRecords[0]?.id===partyId&&party?.type==='customer'){
    const invoicesForParty=(await client.query(
     "SELECT value FROM sync_records WHERE workspace=$1 AND entity='invoices' AND value->>'customerId'=$2",
     [workspace,partyId])).rows.map(row=>row.value);
    const sourceIds=invoicesForParty.map(v=>v.id).filter(Boolean);
    const journalsForParty=sourceIds.length?(await client.query(
     "SELECT value FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=ANY($2::text[])",
     [workspace,sourceIds])).rows.map(row=>row.value):[];
    const others=(await client.query(
     `SELECT count(*)::integer AS count FROM sync_records
      WHERE workspace=$1 AND entity=ANY($3::text[]) AND (
       value->>'partyId'=$2 OR value->>'customerId'=$2 OR
       value->>'supplierId'=$2 OR value->>'counterpartyId'=$2)`,
     [workspace,partyId,[
      'vouchers','purchases','purchaseReturns','salesReturns','printOrders',
      'debtClearings','treasuryTransactions'
     ]])).rows[0]?.count||0;
    const proven=proveInvoiceOnlyPartyBalance({
     partyId,party,invoices:invoicesForParty,journals:journalsForParty,
     hasOtherPartyDocuments:Number(others)>0
    });
    if(proven)plan.verifiedPartyBalances={[partyId]:proven};
   }
  }
  const registeredWarehouses=(await client.query(
   "SELECT record_id AS id,value FROM sync_records WHERE workspace=$1 AND entity='warehouses' FOR SHARE",
   [workspace])).rows;
  const registeredWarehouseCount=registeredWarehouses.length;
  const singleWarehouseId=registeredWarehouseCount===1?registeredWarehouses[0].id:null;
  const inventoryById=new Map(inventoryRecords.map(row=>[row.id,row]));
  for(const item of proposed.items){
   if(isDelivery(item))continue;
   const inventory=inventoryById.get(item.itemId);
   if(!inventory&&isPhysical(item))
    throw new InputError('INVOICE_REVISION_INVENTORY_ITEM_NOT_FOUND',409,{itemId:item.itemId});
   if(inventory&&isPhysical(item)!==isPhysical(inventory.value))
    throw new InputError('INVOICE_REVISION_ITEM_STOCK_CLASSIFICATION_MISMATCH',422,
     {itemId:item.itemId});
  }
  if(!legacyRecovery){
   if(plan.legacyCostReviewRequired===true&&plan.stockDeltas.length===0&&
      invoice.date===proposed.date&&invoice.warehouse===proposed.warehouse){
    // The original cost is backed by its posted journal, not by historical
    // public-number stock rows or today's replacement purchase prices.
    // A price-only amendment must never revalue or synthesize inventory/COGS.
    plan.expectedNextCOGSMinor=plan.currentCOGSMinor;
   }else{
    for(const id of plan.unpricedPhysicalIds||[]){
     const stock=inventoryById.get(id)?.value;
     const price=Number(stock?.purchasePrice);
     if(!stock||!Number.isFinite(price)||price<0)
      throw new InputError('INVOICE_REVISION_NEW_ITEM_COST_NOT_VERIFIED',409,{itemId:id});
     plan.costByItem[id]=price;
    }
    plan.expectedNextCOGSMinor=historicalRevisionCostMinor(plan);
    // In a warehouse transfer the actual two rounded movements determine
    // the cost delta. The bundle uses the same values for stock and COGS.
    plan.preserveHistoricalCOGS=true;
   }
  }
  let deletionPaymentChanges=[];
  if(deleteConfirmed){
   const treasuryRows=(await client.query("SELECT record_id AS id,version,value FROM sync_records WHERE workspace=$1 AND entity='treasuries' AND EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(value->'transactions')='array' THEN value->'transactions' ELSE '[]'::jsonb END) tx WHERE tx->>'referenceId'=$2 OR ((tx->>'referenceId' IS NULL OR tx->>'referenceId'='') AND tx->>'voucherNumber'=ANY($3::text[])))",[workspace,invoice.id,[invoice.invoiceNumber,invoice.tempInvoiceNumber,'TEMP-'+invoice.id].filter(Boolean)])).rows;
   const payment=buildVerifiedInvoiceDeletionPayments({invoice,paymentDeltas:plan.paymentDeltas,treasuryRows,vouchers:deletionVouchers,commandId:request.commandId,now:new Date().toISOString()});
   deletionPaymentChanges=payment.changes;deletionVoucherIds=payment.voucherIds;
   plan={...plan,paymentDeltas:{}};
  }
  const treasuryCodes=Object.keys(plan.paymentDeltas||{}).filter(
   code=>plan.paymentDeltas[code]!==0);
  const treasuryRecords=treasuryCodes.length?(await client.query(
   "SELECT record_id AS id,version,value FROM sync_records WHERE workspace=$1 AND entity='treasuries' AND value->>'accountCode'=ANY($2::text[])",
   [workspace,treasuryCodes])).rows:[];
  let command;
  try{
   command=buildVerifiedInvoiceRevisionBundle({
    invoice,proposed,invoiceVersion:actual,plan,
    partyRecords:partyRecords.map(r=>({...r,version:Number(r.version)})),
    inventoryRecords:inventoryRecords.map(r=>({...r,version:Number(r.version)})),
    treasuryRecords:treasuryRecords.map(r=>({...r,version:Number(r.version)})),
     registeredWarehouseCount,singleWarehouseId,
     singleWarehouseName:registeredWarehouseCount===1?
      String(registeredWarehouses[0].value?.name||''):null,

    commandId:request.commandId,now:new Date().toISOString()
   });
  }catch(error){throw new InputError('INVOICE_REVISION_UNVERIFIED_ACCOUNTING_STATE',409,{reason:String(error.message)})}
  if(legacyRecovery){
   command.changes[0].value.legacyRepair={
    ...legacyRecovery.repairAudit,approvedAt:new Date().toISOString()
   };
  }
  if(sourceSettlement)command.changes[0].value=reattachSourceSettlement(sourceSettlement,command.changes[0].value);
  command.workspaceId=workspace;
  if(deleteConfirmed){
   command.changes[0].value=null;
   for(const c of command.changes){
    if(['journalEntries','stockMovements'].includes(c.entity)&&c.value){c.value={...c.value,date:new Date().toISOString().slice(0,10),...(invoice.branchId?{branchId:invoice.branchId}:{}),...(invoice.companyId?{companyId:invoice.companyId}:{})};}
    if(c.entity==='inventory'&&registeredWarehouseCount>1){
     const before=inventoryById.get(c.id)?.value,stocks=c.value.warehouseStocks;
     if(!before?.warehouseStock||!stocks||registeredWarehouses.some(w=>!w.value?.name)||new Set(registeredWarehouses.map(w=>w.value.name)).size!==registeredWarehouseCount)throw new InputError('INVOICE_DELETE_BASELINE_REVIEW_REQUIRED',409,{reason:'MULTI_WAREHOUSE_STOCK_UNPROVEN'});
     const next={...before.warehouseStock};
     for(const w of registeredWarehouses){const name=w.value.name;const prior=Number(before.warehouseStocks?.[name]??0),registered=Number(before.warehouseStock[w.id]??0);if(!Number.isFinite(prior)||!Number.isFinite(registered)||Math.abs(prior-registered)>0.000001)throw new InputError('INVOICE_DELETE_BASELINE_REVIEW_REQUIRED',409,{reason:'MULTI_WAREHOUSE_CACHE_MISMATCH'});next[w.id]=Number(stocks[name]??0);}
     if(Object.keys(next).some(k=>!registeredWarehouses.some(w=>w.id===k))||Math.abs(Object.values(next).reduce((n,v)=>n+v,0)-c.value.stockQuantity)>0.000001)throw new InputError('INVOICE_DELETE_BASELINE_REVIEW_REQUIRED',409,{reason:'MULTI_WAREHOUSE_TOTAL_MISMATCH'});
     c.value.warehouseStock=next;
    }
   }
   command.changes.push(...deletionPaymentChanges);return saveDeletion(command,true);
  }
  // The server is the only caller allowed to approve this revision bypass.
  const receipt=await service.pushInTx(workspace,command,actorId,client,invoice.id);
  await client.query(
   'INSERT INTO sync_invoice_revision_requests(workspace,request_id,invoice_id,request_fingerprint,actor_id,receipt) VALUES($1,$2,$3,$4,$5,$6)',
   [workspace,request.commandId,invoice.id,hash,actorId,JSON.stringify(receipt)]);
  return receipt;
 });
}
