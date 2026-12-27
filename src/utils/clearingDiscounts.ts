import type {DebtClearingRecord} from '../types';
/** Optional discount fields are absent on old immutable documents. */
export const clearingHasDiscounts=(r:Pick<DebtClearingRecord,'sourceDiscount'|'targetDiscount'>)=>Number(r.sourceDiscount||0)>0||Number(r.targetDiscount||0)>0;
const sum=(a:number,b:number)=>(Math.round(a*100)+Math.round(b*100))/100;
export function clearingLegAmounts(r:Pick<DebtClearingRecord,'amount'|'balanceSide'|'sourceDiscount'|'targetDiscount'>){
 const sourceDiscount=r.sourceDiscount??0,targetDiscount=r.targetDiscount??0;
 const sourceTotal=sum(r.amount,sourceDiscount),targetTotal=sum(r.amount,targetDiscount);
 const isDebit=r.balanceSide!=='credit';
 return {sourceDiscount,targetDiscount,sourceTotal,targetTotal,
  debit:isDebit?targetTotal:sourceTotal,credit:isDebit?sourceTotal:targetTotal,
  debitDiscount:isDebit?targetDiscount:sourceDiscount,creditDiscount:isDebit?sourceDiscount:targetDiscount,
  journalTotal:sum(sum(r.amount,sourceDiscount),targetDiscount)};
}
