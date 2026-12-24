import {InputError} from './sync-domain.mjs';
const fail=(code)=>{throw new InputError(code,409)};
const cents=(value)=>{
 const n=Number(value),x=Math.round(n*100);
 if(!Number.isFinite(n)||n<0||!Number.isSafeInteger(x)||Math.abs(n*100-x)>0.00001)
   fail('LINKED_RECEIPT_REVERSAL_INVALID_MONEY');
 return x;
};
const inMoney=c=>c/100;
/**
 * A linked, already-posted ILS receipt may be reversed without guessing its
 * original receivable only if the invoice's settlement accumulator EXACTLY
 * matches EVERY remaining linked receipt on the SQL server.
 *
 * No invoice is re-created and NO sale/COGS journal is adjusted. Reversing
 * the receipt itself will undo the 1201 settlement and the treasury movement.
 * This companion change only restores the invoice's original paid/outstanding
 * balance within the SAME PostgreSQL commit as the reversal journal.
 */
export function planLinkedCustomerReceiptReversal(voucher,invoiceRow,linkedRows){
 if(!voucher?.referenceInvoiceId)return null;
 if(voucher.type!=='receipt'||voucher.partyType==='supplier'||
    voucher.partyType==='employee'||voucher.subCustomerId||
    !['ILS',undefined].includes(voucher.currency)||
    Number(voucher.exchangeRate??1)!==1||
    voucher.discountAmount>0||voucher.baseDiscountAmount>0||
    voucher.fxLinkedReceiptVersion||voucher.receivableReliefBase!==undefined||
    voucher.fxRealizedAmount!==undefined)
   fail('LINKED_RECEIPT_REVERSAL_SPECIAL_SETTLEMENT_REVIEW');
 const inv=invoiceRow?.value;
 if(!inv||invoiceRow.record_id!==voucher.referenceInvoiceId||
    inv.id!==voucher.referenceInvoiceId||
    inv.customerId!==voucher.partyId||
    inv.subCustomerId||inv.isAccountingPosted!==true||
    inv.isOfficial!==true||!inv.postedAt||
    inv.workflowStatus==='quotation'||
    String(inv.currency||'ILS')!=='ILS'||
    Number(inv.exchangeRate??1)!==1)
   fail('LINKED_RECEIPT_REVERSAL_INVOICE_SOURCE_MISMATCH');
 if(!Number.isSafeInteger(Number(invoiceRow.version))||Number(invoiceRow.version)<1)
   fail('LINKED_RECEIPT_REVERSAL_INVOICE_VERSION_INVALID');
 if(!Array.isArray(linkedRows)||!linkedRows.length||
    !linkedRows.some(row=>row.record_id===voucher.id))
   fail('LINKED_RECEIPT_REVERSAL_DOCUMENTS_MISSING');
 const active=linkedRows.filter(row=>row.value&&row.value.status!=='reversed');
 if(!active.some(row=>row.record_id===voucher.id))
   fail('LINKED_RECEIPT_ALREADY_REVERSED');
 if(active.some(row=>{
   const r=row.value;
   return r.type!=='receipt'||r.partyId!==voucher.partyId||
     r.referenceInvoiceId!==inv.id||r.subCustomerId||
     !['ILS',undefined].includes(r.currency)||Number(r.exchangeRate??1)!==1||
     Number(r.discountAmount||0)!==0||Number(r.baseDiscountAmount||0)!==0||
     r.fxLinkedReceiptVersion||r.receivableReliefBase!==undefined||
     !['cash','bank_transfer','e_wallet'].includes(r.paymentMethod);
 }))fail('LINKED_RECEIPT_REVERSAL_MIXED_HISTORY_REVIEW');
 const total=cents(inv.totalAmount),baseTotal=cents(inv.baseTotalAmount??inv.totalAmount),
  paid=cents(inv.paidAmount??0),basePaid=cents(inv.basePaidAmount??inv.paidAmount??0),
  remaining=cents(inv.remainingAmount),baseRemaining=cents(inv.baseRemainingAmount??inv.remainingAmount),
  tracked=cents(inv.receiptVoucherTotalBase),settlement=cents(voucher.amount),
  settlementBase=cents(voucher.baseAmount);
 const activeSum=active.reduce((sum,r)=>sum+cents(r.value.baseAmount),0);
 if(total<=0||baseTotal!==total||paid>total||basePaid!==paid||
    remaining!==total-paid||baseRemaining!==total-basePaid||
    tracked!==activeSum||settlement<=0||settlement!==settlementBase||
    settlement>tracked||settlement>paid)
   fail('LINKED_RECEIPT_REVERSAL_ACCOUNTING_BASELINE_MISMATCH');
 const originalPaid=paid-tracked;
 const originalCash=cents(inv.cashPaidAmount??0),originalBank=cents(inv.bankPaidAmount??0);
 if(originalPaid<0||originalPaid!==originalCash+originalBank)
   fail('LINKED_RECEIPT_REVERSAL_OLDER_PAYMENT_ALLOCATION_REVIEW');
 const remainingReceipts=active.filter(r=>r.record_id!==voucher.id);
 let cash=originalCash,bank=originalBank;
 for(const row of remainingReceipts){
   const n=cents(row.value.amount);
   if(n!==cents(row.value.baseAmount))
     fail('LINKED_RECEIPT_REVERSAL_CURRENCY_SPLIT_REVIEW');
   if(row.value.paymentMethod==='cash')cash+=n;
   else bank+=n;
 }
 const newPaid=paid-settlement,newRemaining=total-newPaid;
 if(cash+bank!==newPaid)fail('LINKED_RECEIPT_REVERSAL_PAYMENT_ROUTES_INCONSISTENT');
 const status=newPaid===0?'unpaid':newPaid===total?'paid':'partial';
 const paymentStatus=newPaid===0?(inv.paymentMethod==='credit'?'credit':'unpaid'):
   cash>0&&bank>0?'paid_cash_bank':
   cash>0?(newPaid===total?'paid_cash':'partially_paid_cash'):
     newPaid===total?'paid_bank':'partially_paid_bank';
 const value={...inv,
   paidAmount:inMoney(newPaid),basePaidAmount:inMoney(newPaid),
   receiptVoucherTotalBase:inMoney(tracked-settlement),
   remainingAmount:inMoney(newRemaining),baseRemainingAmount:inMoney(newRemaining),
   status,paymentStatus
 };
 return {entity:'invoices',id:invoiceRow.record_id,
   expectedVersion:Number(invoiceRow.version),value};
}
