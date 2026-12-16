// Invoice tender IDs are not general-ledger account IDs.
// CASH-1101 = main cash drawer -> GL 1101; every other verified CASH-####
// treasury (bank, POS terminal, digital wallet) -> GL 1102.
// The treasury-specific amount changes remain keyed by CASH-#### so the
// exact physical/digital treasury receives the movement.
const minor=n=>{
 const x=Number(n??0);
 if(!Number.isFinite(x)||!Number.isSafeInteger(Math.round(x*100))||
    Math.abs(x*100-Math.round(x*100))>0.00001)
  throw new Error('REVISION_TENDER_INVALID_MONEY');
 return Math.round(x*100);
};
const glForTreasury=code=>{
 if(!/^CASH-\d{4,}$/.test(code))
  throw new Error('REVISION_TREASURY_CODE_REQUIRED');
 return code==='CASH-1101'?'1101':'1102';
};
const plus=(map,key,delta)=>map.set(key,(map.get(key)||0)+delta);
const moneySplit=(invoice,paid)=>{
 if(!paid)return new Map();
 const rate=Number(invoice.exchangeRate||1);
 if(!Number.isFinite(rate)||rate<=0)throw new Error('REVISION_INVALID_TENDER_RATE');
 let cash=minor(invoice.cashBaseAmount??Number(invoice.cashPaidAmount||0)*rate);
 let bank=minor(invoice.bankBaseAmount??Number(invoice.bankPaidAmount||0)*rate);
 if(cash+bank!==paid){
  // Older invoices sometimes omit tender splits entirely; only their
  // explicit payment method can prove whether the receipt was cash/noncash.
  if(cash!==0||bank!==0)
   throw new Error('REVISION_ORIGINAL_TENDER_SPLIT_UNVERIFIED');
  if(invoice.paymentMethod==='cash')cash=paid;
  else if(['card','bank_transfer','cheque','electronic','e_wallet','pos'].includes(invoice.paymentMethod))bank=paid;
  else throw new Error('REVISION_TENDER_SPLIT_REQUIRED');
 }
 const result=new Map();
 if(cash){
  const code=invoice.cashTreasuryCode||invoice.treasuryAccountCode||'CASH-1101';
  if(code!=='CASH-1101')throw new Error('REVISION_CASH_DRAWER_MISMATCH');
  plus(result,code,cash);
 }
 if(bank){
  const code=invoice.bankTreasuryCode||invoice.treasuryAccountCode;
  if(!code||glForTreasury(code)!=='1102')
   throw new Error('REVISION_NONCASH_TREASURY_REQUIRED');
  plus(result,code,bank);
 }
 return result;
};
const ledgerByTender=tender=>{
 const out=new Map();
 for(const [treasuryCode,amount] of tender)plus(out,glForTreasury(treasuryCode),amount);
 return out;
};
const mapsEqual=(a,b)=>{
 const keys=new Set([...a.keys(),...b.keys()]);
 return [...keys].every(key=>(a.get(key)||0)===(b.get(key)||0));
};
const tenderUnchanged=(old,next)=>
 ['paidAmount','basePaidAmount','cashPaidAmount','bankPaidAmount',
  'cashBaseAmount','bankBaseAmount','cashTreasuryCode','bankTreasuryCode',
  'treasuryAccountCode','paymentMethod','cashCurrency','bankCurrency',
  'cashExchangeRate','bankExchangeRate'].every(key=>
   JSON.stringify(old[key]??null)===JSON.stringify(next[key]??null));

/** Convert two verified treasury tender allocations into accounting GL effects.
 * Never book a wallet's CASH-#### ID as a GL account or infer a prior
 * collected sum from today's wallet balance. */
export function planInvoiceTenderRouting(original,proposed,observedLedger,oldPaid,nextPaid){
 if(tenderUnchanged(original,proposed)&&oldPaid===nextPaid)
  return {nextLedger:new Map(observedLedger),paymentDeltas:{}};
 const oldTender=moneySplit(original,oldPaid);
 const proposedTender=moneySplit(proposed,nextPaid);
 if(!mapsEqual(ledgerByTender(oldTender),observedLedger))
  throw new Error('REVISION_POSTED_TREASURY_GL_CONTROL_MISMATCH');
 const nextLedger=ledgerByTender(proposedTender);
 const paymentDeltas={};
 for(const key of new Set([...oldTender.keys(),...proposedTender.keys()])){
  const delta=(proposedTender.get(key)||0)-(oldTender.get(key)||0);
  if(delta)paymentDeltas[key]=delta;
 }
 return {nextLedger,paymentDeltas};
}

/** A stored 'credit' label must not survive a verified 100% wallet payment.
 * Normalize the derived invoice status on the server, never trusting an old
 * UI selection that was not recomputed after changing counterparty/tender. */
export function normalizeInvoicePaymentStatus(invoice){
 const total=minor(invoice.totalAmount||0),paid=minor(invoice.paidAmount||0);
 const cash=minor(invoice.cashPaidAmount||0),bank=minor(invoice.bankPaidAmount||0);
 if(paid<0||total<0||(paid>total&&(invoice.counterpartyType||'customer')!=='customer'))return invoice;
 let paymentStatus,status;
 if(paid===0){
  paymentStatus=invoice.paymentMethod==='credit'?'credit':'unpaid';
  status='unpaid';
 } else {
  const complete=paid>=total;
  paymentStatus=cash>0&&bank>0?'paid_cash_bank':
    bank>0?(complete?'paid_bank':'partially_paid_bank'):
    cash>0?(complete?'paid_cash':'partially_paid_cash'):
    ['card','bank_transfer','cheque','electronic','e_wallet','pos'].includes(invoice.paymentMethod)
      ?(complete?'paid_bank':'partially_paid_bank')
      :(complete?'paid_cash':'partially_paid_cash');
  status=complete?'paid':'partial';
 }
 return {...invoice,paymentStatus,status};
}
