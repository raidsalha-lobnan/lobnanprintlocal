import {InputError} from './sync-domain.mjs';
import {verifyVoucherTreasuryBook} from './voucher-treasury-revision.mjs';
import {verifiedCurrencyIssueMinor} from './treasury-currency-book.compiled.mjs';
export const failure=(code,status=409)=>{throw new InputError('VOUCHER_AMEND_'+code,status)};
export const minor=n=>{
 if(typeof n!=='number'||!Number.isFinite(n)||!Number.isSafeInteger(Math.round(n*100))||Math.abs(n*100-Math.round(n*100))>1e-5)failure('MONEY_INVALID',422);
 return Math.round(n*100);
};
export const money=n=>n/100;
export const cashSign=v=>v.type==='receipt'?1:-1;
export const isLinkedReceipt=v=>v.type==='receipt'&&!!v.referenceInvoiceId&&!v.relatedDocId&&!v.relatedDocType;
export const isLinkedPayment=v=>v.type==='payment'&&v.partyType==='supplier'&&v.relatedDocType==='purchase_settlement'&&!!v.relatedDocId&&!v.referenceInvoiceId;
export const linkedId=v=>isLinkedReceipt(v)?v.referenceInvoiceId:isLinkedPayment(v)?v.relatedDocId:null;
export const currencySymbol=c=>({ILS:'₪',USD:'$',EUR:'€',JOD:'د.أ',EGP:'ج.م',SAR:'ر.س'})[c]||c;
export const convert=(n,r)=>{const x=Math.round(n*r);if(!Number.isSafeInteger(x)||x<0)failure('MONEY_INVALID');return x;};
export function validRate(c,r){
 if(typeof c!=='string'||!(/^[A-Z]{3}$/).test(c)||typeof r!=='number'||!Number.isFinite(r)||r<=0||c==='ILS'&&r!==1)failure('CURRENCY_INVALID',422);
 return r;
}
/** The native amount, cash-book carrying value, party relief and spot value
 * must never be treated as interchangeable. The immutable journal proves
 * the actual stored values, not a later exchange rate. */
export function voucherMoney(v){
 const currency=v.currency||'ILS',rate=validRate(currency,v.exchangeRate??1);
 const native=minor(v.amount),base=minor(v.baseAmount),discount=minor(v.discountAmount??0),discountBase=minor(v.baseDiscountAmount??(currency==='ILS'?v.discountAmount??0:0));
 if(native<=0||base<=0||discount<0||discountBase<0||convert(native,rate)!==base||convert(discount,rate)!==discountBase)failure('OLD_VALUE_NOT_PROVEN');
 const receipt=v.type==='receipt',linked=linkedId(v);
 const book=minor(receipt?v.baseAmount:v.cashBookAmount??v.baseAmount);
 const relief=minor(receipt?v.receivableReliefBase??v.baseAmount:v.payableReliefBase??v.baseAmount);
 const fx=minor(v.fxRealizedAmount??0),expectedFx=receipt?book-relief:relief-book;
 if(book<=0||relief<=0||fx!==expectedFx||!Number.isSafeInteger(relief+discountBase)||
   !linked&&relief!==base||(currency==='ILS'&&(book!==native||relief!==native||fx!==0))||
   linked&&discount!==0||v.type==='payment'&&v.partyType==='customer'&&(currency!=='ILS'||discount!==0))
  failure('OLD_VALUE_NOT_PROVEN');
 return {currency,rate,native,base,discount,discountBase,book,relief,fx};
}
export function moneyEffects(v,m=voucherMoney(v)){
 const receipt=v.type==='receipt',sign=cashSign(v),partyType=v.partyType??'customer',party=partyType==='supplier'?'2101':'1201';
 if(!['customer','supplier'].includes(partyType)||receipt&&partyType!=='customer'||!receipt&&partyType==='customer'&&m.discount!==0||v.accountCode!==party)failure('PARTY_TYPE_OR_DISCOUNT_INVALID');
 const result=new Map([[v.treasuryAccountCode==='CASH-1101'?'1101':'1102',sign*m.book],[party,-sign*(m.relief+m.discountBase)]]);
 if(m.discountBase)result.set(receipt?'5299':'4299',sign*m.discountBase);
 if(m.fx)result.set(m.fx>0?'4198':'5298',-m.fx);
 if([...result.values()].reduce((n,x)=>n+x,0)!==0)failure('LEDGER_NOT_BALANCED');
 return result;
}
/** Exact cancellation of the old issue restores its own carrying amount,
 * then a changed native payment uses the same verified weighted-cost
 * policy as ordinary supplier disbursements. No current spot valuation
 * is applied to pre-existing cash balances. */
export function paymentBook(target,sourceTransactions,currency,native,old,proposed){
 if(currency==='ILS')return native;
 const prior=voucherMoney(old);
 if(old.treasuryAccountCode===proposed.treasuryAccountCode&&prior.currency===currency&&prior.native===native)return prior.book;
 const t=target.value,holdings=verifyVoucherTreasuryBook(t);
 let balance=minor(t.balance);
 const held={...holdings},transactions=[...(t.transactions||[])];
 for(const {row,tx} of sourceTransactions){
  if(row.record_id!==target.record_id)continue;
  const c=tx.currency||'ILS',base=minor(tx.baseAmount),direction=tx.type==='deposit'?1:-1;
  balance-=base;held[c]=money(minor(held[c]??0)-direction*minor(tx.amount));
  transactions.unshift({...tx,id:'preview-amend-undo-'+tx.id,type:direction>0?'withdrawal':'deposit',baseAmount:money(-base)});
 }
 if(balance<0||Object.values(held).some(n=>n<0))failure('INSUFFICIENT_TREASURY_BALANCE');
 try{return verifiedCurrencyIssueMinor({...t,balance:money(balance),currencyBalances:held,transactions},currency,money(native))}
 catch(e){failure('FX_CARRYING_COST_REVIEW: '+e.message);}
}
