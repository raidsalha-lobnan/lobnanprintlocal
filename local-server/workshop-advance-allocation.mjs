import {InputError,validId,validateJournal} from './sync-domain.mjs';
import {verifyWorkshopAdvanceEvidence} from './workshop-advance-evidence.mjs';

const fail=(code,status=409)=>{throw new InputError(code,status);};
const minor=(v)=>{
 if(typeof v!=='number'||!Number.isFinite(v)||v<0||
    !Number.isSafeInteger(Math.round(v*100))||
    Math.abs(v*100-Math.round(v*100))>0.00001)
   fail('WORKSHOP_ALLOCATION_MONEY_REVIEW');
 return Math.round(v*100);
};
const exact=(rows,code)=>Array.isArray(rows)&&rows.length===1&&rows[0]?.value
 ?rows[0]:fail(code);
const line=(journal,code,amount,isDebit)=>{
 const selected=journal.lines.filter(l=>l.accountCode===code);
 return selected.length===1&&
   minor(selected[0].debit)=== (isDebit?amount:0)&&
   minor(selected[0].credit)===(isDebit?0:amount);
};

/**
 * Pure, fail-closed accounting contract (NO SQL writes).
 *
 * Allocation applies an already RECEIVED workshop deposit to an EXISTING,
 * officially posted, entirely-unpaid ILS invoice of the same customer.
 * The original receipt credited customer A/R and the original sale debited
 * A/R. Reclassifying the receipt as an invoice settlement must NOT post
 * another cash transaction, journal entry, revenue, inventory or document.
 *
 * Narrow initial rollout: exactly one original cash advance, zero older
 * invoice tenders/receipts, no corrections, no refunds and no subcustomers.
 * More complex historical cases REQUIRE documented manual reconciliation.
 */
export function planWorkshopAdvanceInvoiceAllocation({
 orderRow,voucherRow,invoiceRow,
 receiptJournalRows,saleJournalRows,treasuryRows,
 otherInvoiceReceiptRows=[],correctionRows=[],
 commandId,proof,now,
 expectedOrderVersion,expectedVoucherVersion,expectedInvoiceVersion
}){
 if(!validId(commandId)||typeof proof!=='string'||!/^[a-f0-9]{64}$/.test(proof)||
    !Number.isFinite(Date.parse(now)))
   fail('WORKSHOP_ALLOCATION_AUDIT_INVALID',422);
 for(const [row,version] of [
  [orderRow,expectedOrderVersion],[voucherRow,expectedVoucherVersion],
  [invoiceRow,expectedInvoiceVersion]
 ]){
  if(!row||!Number.isSafeInteger(version)||version<1||
     Number(row.version)!==version)
   fail('WORKSHOP_ALLOCATION_VERSION_CONFLICT');
 }
 const order=orderRow.value,voucher=voucherRow.value,invoice=invoiceRow.value;
 if(!order||!voucher||!invoice||
    order.id!==orderRow.record_id||
    voucher.id!==voucherRow.record_id||
    invoice.id!==invoiceRow.record_id)
   fail('WORKSHOP_ALLOCATION_DOCUMENT_IDENTITY_INVALID');
 verifyWorkshopAdvanceEvidence(voucher,orderRow);
 if(voucher.workshopOrderId!==order.id||voucher.status==='reversed'||
    voucher.reversalCommandId||voucher.reversedAt||voucher.referenceInvoiceId||
    voucher.workshopAdvanceAllocationId||voucher.workshopAdvanceAllocationProof||
    voucher.workshopAdvanceAppliedAt||voucher.relatedDocId||
    voucher.relatedDocType||!/^RCT-[0-9-]+$/.test(String(voucher.voucherNumber||'')))
   fail('WORKSHOP_ALLOCATION_ADVANCE_ALREADY_USED_OR_UNPROVEN');
 if(order.associatedInvoiceId||order.workshopAdvanceAllocationId)
   fail('WORKSHOP_ALLOCATION_ORDER_ALREADY_LINKED');
 if(invoice.type!=='pos'||invoice.isAccountingPosted!==true||
    invoice.isOfficial!==true||!invoice.postedAt||
    !/^INV-[0-9]{4,}$/.test(String(invoice.invoiceNumber||''))||
    invoice.workflowStatus==='quotation'||invoice.printJobId&&
    invoice.printJobId!==order.id||
    invoice.customerId!==order.customerId||
    invoice.subCustomerId||String(invoice.currency||'ILS')!=='ILS'||
    Number(invoice.exchangeRate??1)!==1||
    invoice.workshopAdvanceVoucherId||invoice.workshopAdvanceAllocationId)
   fail('WORKSHOP_ALLOCATION_INVOICE_NOT_ELIGIBLE');
 const amount=minor(voucher.amount),base=minor(voucher.baseAmount),
   total=minor(invoice.totalAmount),
   totalBase=minor(invoice.baseTotalAmount??invoice.totalAmount),
   paid=minor(invoice.paidAmount??0),
   paidBase=minor(invoice.basePaidAmount??0),
   outstanding=minor(invoice.remainingAmount),
   outstandingBase=minor(invoice.baseRemainingAmount??invoice.remainingAmount);
 if(amount===0||amount!==base||total===0||total!==totalBase||
    paid!==0||paidBase!==0||outstanding!==total||
    outstandingBase!==total||amount>total||
    minor(invoice.cashPaidAmount??0)!==0||
    minor(invoice.bankPaidAmount??0)!==0||
    minor(invoice.receiptVoucherTotalBase??0)!==0)
   fail('WORKSHOP_ALLOCATION_INVOICE_PAYMENT_BASELINE_REVIEW');
 if(otherInvoiceReceiptRows.length||correctionRows.length)
   fail('WORKSHOP_ALLOCATION_INVOICE_HISTORY_REVIEW_REQUIRED');
 const originalReceipt=exact(receiptJournalRows,
   'WORKSHOP_ALLOCATION_RECEIPT_JOURNAL_NOT_UNIQUE').value;
 const sale=exact(saleJournalRows,
   'WORKSHOP_ALLOCATION_SALE_JOURNAL_NOT_UNIQUE').value;
 validateJournal(originalReceipt);
 validateJournal(sale);
 if(originalReceipt.referenceId!==voucher.id||
    originalReceipt.referenceType!=='receipt'||
    originalReceipt.id!=='je-receipt-'+voucher.id||
    originalReceipt.lines.length!==2||
    !line(originalReceipt,'1101',amount,true)||
    !line(originalReceipt,'1201',amount,false))
   fail('WORKSHOP_ALLOCATION_RECEIPT_JOURNAL_MISMATCH');
 if(sale.referenceId!==invoice.id||sale.referenceType!=='pos_invoice'||
    !line(sale,'1201',total,true))
   fail('WORKSHOP_ALLOCATION_SALE_RECEIVABLE_UNPROVEN');
 const treasury=exact(treasuryRows,
   'WORKSHOP_ALLOCATION_TREASURY_NOT_UNIQUE').value;
 const movement=(Array.isArray(treasury.transactions)?treasury.transactions:[])
   .filter(tx=>tx.referenceId===voucher.id);
 if(treasury.accountCode!=='CASH-1101'||treasury.type!=='cash_box'||
    movement.length!==1||
    movement[0].id!=='tx-receipt-'+voucher.id||
    movement[0].type!=='deposit'||movement[0].referenceType!=='receipt'||
    movement[0].currency!=='ILS'||
    minor(movement[0].amount)!==amount||
    minor(movement[0].baseAmount)!==base)
   fail('WORKSHOP_ALLOCATION_TREASURY_EVIDENCE_MISMATCH');
 const remaining=(total-amount)/100,complete=remaining===0;
 return {
  commandId,
  changes:[
   {entity:'vouchers',id:voucher.id,expectedVersion:expectedVoucherVersion,
    value:{...voucher,referenceInvoiceId:invoice.id,
      workshopAdvanceAllocationId:commandId,
      workshopAdvanceAllocationProof:proof,
      workshopAdvanceAppliedAt:now}},
   {entity:'printOrders',id:order.id,expectedVersion:expectedOrderVersion,
    value:{...order,associatedInvoiceId:invoice.id,
      workshopAdvanceAllocationId:commandId}},
   {entity:'invoices',id:invoice.id,expectedVersion:expectedInvoiceVersion,
    value:{...invoice,
      paidAmount:amount/100,basePaidAmount:amount/100,
      receiptVoucherTotalBase:amount/100,
      remainingAmount:remaining,baseRemainingAmount:remaining,
      status:complete?'paid':'partial',
      paymentStatus:complete?'paid_cash':'partially_paid_cash',
      workshopAdvanceVoucherId:voucher.id,
      workshopAdvanceAllocationId:commandId}}
  ]
 };
}
