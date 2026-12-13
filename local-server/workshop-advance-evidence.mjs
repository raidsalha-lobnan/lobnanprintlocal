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
