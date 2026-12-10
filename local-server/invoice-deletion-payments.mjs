import {nativeBalances} from './treasury-currency-book.compiled.mjs';
import {InputError} from './sync-domain.mjs';
import {minor,invoiceAmounts} from './invoice-revision-ledger.mjs';
const fail=reason=>{throw new InputError('INVOICE_DELETE_PAYMENT_REVIEW_REQUIRED',409,{reason});};
const money=n=>n/100;
const isBank=type=>type!=='cash_box';
/** Reverse only the exact treasury legs created by the original server POS
 * transaction. No new receipt/voucher is fabricated and other money is untouched. */
export function buildVerifiedInvoiceDeletionPayments({invoice,paymentDeltas,treasuryRows,vouchers=[],commandId,now}){
 // Tender deltas are keyed by the EXACT treasury CASH-#### account, not by
 // general-ledger 1101/1102. Never collapse all bank wallets into GL 1102
 // or authorize withdrawal from a different wallet with the same GL code.
 const expected=new Map(Object.entries(paymentDeltas||{}).map(([k,v])=>[k,-v]));
 if([...expected].some(([k,v])=>!/^CASH-\d{4,}$/.test(k)||!Number.isSafeInteger(v)||v<=0)||
    [...expected.values()].reduce((s,n)=>s+n,0)!==invoiceAmounts(invoice).paid)fail('PAYMENT_LEDGER_MISMATCH');
 const matched=new Map(),changes=[],voucherIds=[];
 for(const row of treasuryRows){
  const t=row.value;
  if(!t||!Array.isArray(t.transactions))fail('TREASURY_HISTORY_MISSING');
  const linked=t.transactions.filter(tx=>tx.referenceId===invoice.id||
   (!tx.referenceId&&[invoice.invoiceNumber,invoice.tempInvoiceNumber,'TEMP-'+invoice.id].filter(Boolean).includes(tx.voucherNumber)));
  if(!linked.length)continue;
  if(linked.length!==1)fail('AMBIGUOUS_TREASURY_HISTORY');
  const tx=linked[0],kind=isBank(t.type)?'bank':'cash';
  const code=kind==='cash'?(invoice.cashTreasuryCode||'CASH-1101'):(invoice.bankTreasuryCode||invoice.treasuryAccountCode);
  if(matched.has(code)||!expected.has(code)||t.status!=='active'||t.accountCode!==code||
    !/^CASH-\d{4,}$/.test(code||'')|| (kind==='cash')!==(code==='CASH-1101')||
    tx.referenceId!==invoice.id||tx.type!=='deposit'||tx.treasuryId!==row.id)
   fail('TREASURY_SOURCE_NOT_PROVEN');
  const standard=tx.referenceType==='pos_sale'&&tx.id==='tx-pos-'+invoice.id+'-'+kind;
  const mini=invoice.id.startsWith('inv-pos-')&&tx.referenceType==='sale'&&tx.id==='tx-mini-'+invoice.id.slice(8)+'-'+kind;
  if(!standard&&!mini)fail('TREASURY_SOURCE_NOT_PROVEN');
  const base=minor(tx.baseAmount),actual=minor(tx.actualAmount??tx.amount),currency=tx.currency;
  const rate=Number(tx.exchangeRate),storedBase=minor(t.balance);
  if(base!==expected.get(code)||actual<=0||!Number.isFinite(rate)||rate<=0||
    !/^[A-Z]{3}$/.test(currency||'')||Math.abs(Math.round(actual*rate)-base)>1||
    (currency==='ILS'&&(actual!==base||rate!==1)))
   fail('TREASURY_AMOUNT_OR_RATE_MISMATCH');
  if(mini){
   const voucher=vouchers.find(v=>v.id==='vch-mini-'+invoice.id.slice(8)+'-'+kind),v=voucher?.value;
   if(!v||v.type!=='receipt'||v.relatedDocType!=='sale'||v.relatedDocId!==invoice.id||v.partyId!==invoice.customerId||v.treasuryAccountCode!==code||v.accountCode!=='4101'||v.postingVersion||v.employeePostingVersion||minor(v.baseAmount??v.amount)!==base||currency!=='ILS')fail('MINI_SALE_VOUCHER_NOT_PROVEN');
   voucherIds.push(voucher.id);changes.push({entity:'vouchers',id:voucher.id,expectedVersion:Number(voucher.version),value:null});
  }
  const balances=nativeBalances(t);
  const held=minor(balances[currency]??0);
  if(storedBase<base||held<actual)fail('TREASURY_INSUFFICIENT_BALANCE');
  balances[currency]=money(held-actual);
  const reversal={id:'tx-invoice-delete-'+commandId+'-'+kind,treasuryId:row.id,treasuryName:t.name,
   date:now.slice(0,10),type:'withdrawal',amount:money(actual),actualAmount:money(actual),
   currency,currencySymbol:tx.currencySymbol||currency,exchangeRate:rate,baseCurrency:'ILS',
   baseAmount:-money(base),balanceAfter:money(storedBase-base),balanceAfterCurrency:balances[currency],
   referenceType:'invoice_delete',referenceId:invoice.id,voucherNumber:invoice.invoiceNumber,
   partyName:invoice.customerName||'',description:'إلغاء تحصيل الفاتورة '+invoice.invoiceNumber,
   originalTransactionId:tx.id,paymentMethod:invoice.paymentMethod};
  changes.push({entity:'treasuries',id:row.id,expectedVersion:Number(row.version),value:{...t,balance:money(storedBase-base),
   currencyBalances:balances,transactions:[reversal,...t.transactions]}});
  matched.set(code,base);
 }
 if(matched.size!==expected.size||voucherIds.length!==vouchers.length)fail('ORIGINAL_TREASURY_PAYMENT_NOT_FOUND');
 return {changes,voucherIds};
}
