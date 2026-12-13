import {InputError} from './sync-domain.mjs';
const fail=(code)=>{throw new InputError(code,409)};
const minor=(value)=>{
 const n=Number(value??0),c=Math.round(n*100);
 if(!Number.isFinite(n)||!Number.isSafeInteger(c)||Math.abs(c-n*100)>0.00001||
    n<0||n>1e10)fail('INITIAL_POSTING_TENDER_MONEY_INVALID');
 return c;
};
const nonnegative=(original,field)=>minor(original[field]);
/**
 * Existing, UNPOSTED sales sometimes already have a customer payment recorded
 * IN THE INVOICE, without any journal, voucher or cash transaction. Only
 * complete ILS tender splits can be reconstructed without guessing a bank,
 * inventing historical receipts, or duplicating already-posted cash.
 *
 * Separate financial evidence is prohibited by the caller's SQL probe.
 * Actual cash/bank selection and balances are verified inside the SAME
 * PostgreSQL transaction by settleAtomicPosPaymentTreasuries.
 */
export function verifiedInitialInvoiceTender(invoice){
 const paid=nonnegative(invoice,'paidAmount');
 const cash=nonnegative(invoice,'cashPaidAmount');
 const bank=nonnegative(invoice,'bankPaidAmount');
 const total=nonnegative(invoice,'totalAmount');
 const base=nonnegative(invoice,'baseTotalAmount')||total;
 const basePaid=invoice.basePaidAmount===undefined?paid:nonnegative(invoice,'basePaidAmount');
 const remaining=invoice.remainingAmount===undefined?total-paid:nonnegative(invoice,'remainingAmount');
 const baseRemaining=invoice.baseRemainingAmount===undefined?base-basePaid:nonnegative(invoice,'baseRemainingAmount');
 if(total<=0||paid>total||paid!==basePaid||total!==base||
    remaining!==total-paid||baseRemaining!==base-basePaid)
   fail('INITIAL_POSTING_TENDER_TOTALS_MISMATCH');
 for(const field of ['cashBaseAmount','bankBaseAmount']){
   if(invoice[field]!==undefined){
     const expected=field==='cashBaseAmount'?cash:bank;
     if(nonnegative(invoice,field)!==expected)
       fail('INITIAL_POSTING_TENDER_BASE_SPLIT_MISMATCH');
   }
 }
 for(const field of ['cashExchangeRate','bankExchangeRate']){
   if(invoice[field]!==undefined && Number(invoice[field])!==1)
     fail('INITIAL_POSTING_TENDER_EXCHANGE_RATE_REVIEW');
 }
 if(paid===0){
   if(cash!==0||bank!==0||
      ['paid','partial'].includes(String(invoice.status))||
      ['paid','partial'].includes(String(invoice.paymentStatus)))
     fail('INITIAL_POSTING_PRIOR_PAYMENT_STATUS_REVIEW');
   return {paidAmount:0,cashPaidAmount:0,bankPaidAmount:0};
 }
 if(String(invoice.currency||'ILS')!=='ILS'||Number(invoice.exchangeRate??1)!==1||
    !['ILS',undefined].includes(invoice.cashCurrency)||
    !['ILS',undefined].includes(invoice.bankCurrency))
   fail('INITIAL_POSTING_PAID_FX_REQUIRES_RECONCILIATION');
 if(cash+bank!==paid||(!cash&&!bank))
   fail('INITIAL_POSTING_PAID_WITHOUT_PROVEN_TENDER_SPLIT');
 if(cash>0&&invoice.cashTreasuryCode&&invoice.cashTreasuryCode!=='CASH-1101')
   fail('INITIAL_POSTING_CASH_TREASURY_NOT_MAIN');
 const bankCode=invoice.bankTreasuryCode||invoice.treasuryAccountCode;
 if(bank>0&&(!/^CASH-\d{4,}$/.test(String(bankCode||''))||
    bankCode==='CASH-1101'||
    (invoice.bankTreasuryCode&&invoice.treasuryAccountCode&&
     invoice.bankTreasuryCode!==invoice.treasuryAccountCode)))
   fail('INITIAL_POSTING_BANK_TREASURY_REQUIRED');
 if(paid===total && ['unpaid','partial'].includes(String(invoice.status)))
   fail('INITIAL_POSTING_PRIOR_PAYMENT_STATUS_REVIEW');
 if(paid<total&&['paid','unpaid'].includes(String(invoice.status)))
   fail('INITIAL_POSTING_PRIOR_PAYMENT_STATUS_REVIEW');
 if(invoice.paymentStatus==='paid'&&paid!==total)
   fail('INITIAL_POSTING_PRIOR_PAYMENT_STATUS_REVIEW');
 if((invoice.paymentStatus==='unpaid'&&paid>0)||
    (invoice.paymentStatus==='partial'&&paid===total))
   fail('INITIAL_POSTING_PRIOR_PAYMENT_STATUS_REVIEW');
 return {
   paidAmount:paid/100,cashPaidAmount:cash/100,bankPaidAmount:bank/100,
   cashCurrency:'ILS',bankCurrency:'ILS',
   cashExchangeRate:1,bankExchangeRate:1,
   ...(cash>0?{cashTreasuryCode:'CASH-1101'}:{}),
   ...(bank>0?{bankTreasuryCode:bankCode,treasuryAccountCode:bankCode}:{})
 };
}
