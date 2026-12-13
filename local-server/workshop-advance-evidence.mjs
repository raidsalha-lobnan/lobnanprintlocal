import {InputError,validId} from './sync-domain.mjs';

const fail=(code,status=409)=>{throw new InputError(code,status);};
const workshopMoney=['unitCost','totalPrice','depositPaid','remainingBalance'];

/**
 * Stage-only proof for a cash advance tagged to a standalone workshop ticket.
 * A tagged receipt is STILL a normal, server-atomic receipt on customer A/R:
 * it is NOT an invoice, sale, revenue recognition, or application of an
 * advance to an invoice. No UI route may enable this until the invoice
 * allocation and reversal contracts are complete and independently tested.
 *
 * Uses a PostgreSQL-authoritative workshop record, never the client snapshot.
 * The caller is already inside the workspace-locked receipt transaction.
 */
export function verifyWorkshopAdvanceEvidence(voucher,workshopRow){
 const tagged=voucher?.workshopOrderId!==undefined||
   voucher?.workshopAdvanceVersion!==undefined;
 if(!tagged)return false;
 if(voucher.workshopAdvanceVersion!==1||
    !validId(voucher.workshopOrderId)||
    voucher.type!=='receipt'||
    voucher.partyType!=='customer'||voucher.accountCode!=='1201'||
    voucher.paymentMethod!=='cash'||
    voucher.treasuryAccountCode!=='CASH-1101'||
    voucher.currency!=='ILS'||voucher.exchangeRate!==1||
    voucher.baseAmount!==voucher.amount||
    Number(voucher.discountAmount??0)!==0||
    Number(voucher.baseDiscountAmount??0)!==0||
    voucher.referenceInvoiceId||voucher.relatedDocId||voucher.relatedDocType||
    voucher.subCustomerId||voucher.subCustomerName||
    voucher.paymentPurpose||voucher.chequeNumber)
   fail('WORKSHOP_ADVANCE_VOUCHER_INVALID',422);
 const job=workshopRow?.value;
 if(!job||workshopRow.record_id!==voucher.workshopOrderId||
    job.id!==workshopRow.record_id||
    !/^JOB-[0-9]{4}-[0-9]{4,12}$/.test(String(job.orderNumber||''))||
    job.isOfficial===false||
    job.customerId!==voucher.partyId||
    job.customerName!==voucher.partyName||
    job.associatedInvoiceId||
    ['cancelled','delivered'].includes(job.status)||
    workshopMoney.some(key=>typeof job[key]!=='number'||
      !Number.isFinite(job[key])||job[key]!==0))
   fail('WORKSHOP_ADVANCE_AUTHORITY_REVIEW_REQUIRED',409);
 return true;
}


/**
 * Separate, server-only proof for refunding an advance which may have been
 * allocated to a posted invoice after its original receipt was created.
 * The original workshop customer and advance provenance stay immutable.
 * Caller must still run the standard SQL proof of journal, treasury funds,
 * linked-invoice baseline, permissions and reversal idempotency.
 */
export function verifyWorkshopAdvanceReversalEvidence(voucher,orderRow,invoiceRow=null){
 const job=orderRow?.value;
 if(!voucher||voucher.workshopAdvanceVersion!==1||
    !validWorkshopOrderId(voucher.workshopOrderId)||
    !job||orderRow.record_id!==voucher.workshopOrderId||
    job.id!==orderRow.record_id||
    !/^JOB-[0-9]{4}-[0-9]{4,12}$/.test(String(job.orderNumber||''))||
    job.isOfficial===false||
    job.customerId!==voucher.partyId||job.customerName!==voucher.partyName||
    voucher.type!=='receipt'||voucher.partyType!=='customer'||
    voucher.accountCode!=='1201'||voucher.paymentMethod!=='cash'||
    voucher.treasuryAccountCode!=='CASH-1101'||
    String(voucher.currency||'ILS')!=='ILS'||
    Number(voucher.exchangeRate??1)!==1||
    !Number.isFinite(voucher.amount)||voucher.amount<=0||
    voucher.amount!==voucher.baseAmount||
    Number(voucher.discountAmount??0)!==0||
    Number(voucher.baseDiscountAmount??0)!==0||
    voucher.relatedDocId||voucher.relatedDocType||
    voucher.subCustomerId||voucher.subCustomerName||
    workshopMoneyEvidence(job))
   fail('WORKSHOP_ADVANCE_REVERSAL_EVIDENCE_INVALID',409);
 if(!voucher.referenceInvoiceId){
  if(job.associatedInvoiceId||invoiceRow||
     voucher.workshopAdvanceAllocationId||voucher.workshopAdvanceAllocationProof||
     voucher.workshopAdvanceAppliedAt)
   fail('WORKSHOP_ADVANCE_REVERSAL_ALLOCATION_REVIEW');
  return true;
 }
 const inv=invoiceRow?.value;
 if(!inv||invoiceRow.record_id!==voucher.referenceInvoiceId||
    inv.id!==voucher.referenceInvoiceId||
    inv.customerId!==voucher.partyId||
    inv.isAccountingPosted!==true||inv.isOfficial!==true||
    job.associatedInvoiceId!==inv.id||
    !/^workshop-allocate-[a-f0-9]{40}$/.test(
      String(voucher.workshopAdvanceAllocationId||''))||
    !/^[a-f0-9]{64}$/.test(String(voucher.workshopAdvanceAllocationProof||''))||
    !Number.isFinite(Date.parse(voucher.workshopAdvanceAppliedAt))||
    job.workshopAdvanceAllocationId!==voucher.workshopAdvanceAllocationId||
    inv.workshopAdvanceVoucherId!==voucher.id||
    inv.workshopAdvanceAllocationId!==voucher.workshopAdvanceAllocationId)
   fail('WORKSHOP_ADVANCE_REVERSAL_ALLOCATION_REVIEW');
 return true;
}
const validWorkshopOrderId=v=>typeof v==='string'&&v.length>0&&v.length<=180&&
 !/[\/\u001f]/.test(v);
const workshopMoneyEvidence=job=>workshopMoney.some(key=>
 typeof job[key]!=='number'||!Number.isFinite(job[key])||job[key]!==0);
