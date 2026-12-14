import type {Invoice,PaymentMethod,PaymentVoucher,PrintJobOrder} from '../types';

const amountCents=(n:unknown):number=>{
 if(typeof n!=='number'||!Number.isFinite(n)||n<0||
    !Number.isSafeInteger(Math.round(n*100))||
    Math.abs(n*100-Math.round(n*100))>0.00001)
  throw Error('PRINT_ORDER_RECEIPT_AMOUNT_INVALID');
 return Math.round(n*100);
};
/**
 * A workshop ticket is not its own revenue source. A payment is allowed only
 * through the ALREADY POSTED original sales invoice and the existing,
 * PostgreSQL-atomic customer receipt service. This must never create a
 * second invoice or silently infer which bank/wallet received the money.
 */
export function prepareLinkedPrintOrderCashReceipt(
 order:PrintJobOrder,invoice:Invoice,amount:number,method:PaymentMethod,date:string
):Omit<PaymentVoucher,'id'|'voucherNumber'>{
 if(method!=='cash')throw Error('PRINT_ORDER_NONCASH_TREASURY_SELECTION_REQUIRED');
 if(!order?.id||!order.associatedInvoiceId||order.associatedInvoiceId!==invoice?.id||
    !invoice.isAccountingPosted||!invoice.isOfficial||!invoice.postedAt||
    !invoice.customerId||invoice.customerId!==order.customerId||
    invoice.subCustomerId)
  throw Error('PRINT_ORDER_LINKED_POSTED_INVOICE_REQUIRED');
 for(const field of ['totalPrice','depositPaid','remainingBalance','unitCost'] as const){
   if(amountCents(order[field])!==0)
     throw Error('PRINT_ORDER_HISTORICAL_FINANCIAL_EVIDENCE_REVIEW');
 }
 if(String(invoice.currency||'ILS')!=='ILS'||Number(invoice.exchangeRate??1)!==1)
   throw Error('PRINT_ORDER_FX_SETTLEMENT_REVIEW');
 const total=amountCents(invoice.totalAmount),
   paid=amountCents(invoice.paidAmount),
   remaining=amountCents(invoice.remainingAmount),
   cash=amountCents(amount);
 if(total<=0||paid>total||remaining!==total-paid||
    cash<=0||cash>remaining)
   throw Error('PRINT_ORDER_RECEIPT_OUTSTANDING_BALANCE_INVALID');
 if(!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date)||
    !Number.isFinite(Date.parse(date+'T00:00:00Z'))||
    new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date)
   throw Error('PRINT_ORDER_RECEIPT_DATE_INVALID');
 return {
   type:'receipt',date,
   partyId:invoice.customerId,partyName:invoice.customerName||order.customerName,
   partyType:'customer',amount:cash/100,baseAmount:cash/100,
   currency:'ILS',currencySymbol:'₪',exchangeRate:1,
   paymentMethod:'cash',treasuryAccountCode:'CASH-1101',
   accountCode:'1201',referenceInvoiceId:invoice.id,
   description:'سداد مرتبط بفاتورة '+invoice.invoiceNumber+
     ' لأمر تشغيل '+order.orderNumber
 };
}
