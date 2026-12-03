import {InputError} from './sync-domain.mjs';
const fail=(code)=>{throw new InputError(code,409)};
const minor=n=>{if(typeof n!=='number'||!Number.isFinite(n)||!Number.isSafeInteger(Math.round(n*100))||Math.abs(n*100-Math.round(n*100))>1e-5)fail('EXPENSE_CLEARING_INVALID_AMOUNT');return Math.round(n*100)};
/** Only an already recognized expense liability can be settled. No cash leg.
 * Native amount is authoritative; the base relief uses the original book rate.
 */
export function applyExpenseClearing(e,{id,date,nativeAmount,reverseOf,originalBaseAmount}){
 if(!e||e.expensePostingVersion!==1||e.status==='reversed'||!Array.isArray(e.settlements)||date<e.date)fail('EXPENSE_CLEARING_REQUIRES_POSTED_EXPENSE');
 const n=minor(nativeAmount),total=minor(e.amount),baseTotal=minor(e.baseAmount),paid=minor(e.paidAmount),paidBase=minor(e.basePaidAmount),due=minor(e.remainingAmount),baseDue=minor(e.baseRemainingAmount);
 const events=e.expenseClearings||[];
 if(n<=0||paid+due!==total||paidBase+baseDue!==baseTotal||events.some(x=>x.id===id))fail('EXPENSE_CLEARING_INVALID_BALANCE');
 const rate=e.exchangeRate||1;
 if(!Number.isFinite(rate)||rate<=0)fail('EXPENSE_CLEARING_RATE_INVALID');
 let base,sign=1;
 if(reverseOf){
  const original=events.find(x=>x.id===reverseOf&&!x.reversesId);
  if(!original||events.some(x=>x.reversesId===reverseOf)||minor(original.amount)!==n||minor(original.baseAmount)!==minor(originalBaseAmount)||date<original.date)fail('EXPENSE_CLEARING_REVERSAL_MISMATCH');
  base=minor(original.baseAmount);sign=-1;
 }else{
  if(n>due)fail('EXPENSE_CLEARING_EXCEEDS_DUE');
  base=n===due?baseDue:Math.round(n*rate);
 }
 const nextPaid=paid+sign*n,nextBasePaid=paidBase+sign*base,left=total-nextPaid,leftBase=baseTotal-nextBasePaid;
 if(base<=0||nextPaid<0||nextBasePaid<0||left<0||leftBase<0||(left===0)!==(leftBase===0))fail('EXPENSE_CLEARING_INVALID_BALANCE');
 return {baseAmount:base/100,before:-baseDue/100,after:-leftBase/100,value:{...e,paidAmount:nextPaid/100,basePaidAmount:nextBasePaid/100,remainingAmount:left/100,baseRemainingAmount:leftBase/100,status:left===0?'paid':nextPaid?'partial':'unpaid',expenseClearings:[...events,{id,date,amount:n/100,baseAmount:base/100,currency:e.currency||'ILS',...(reverseOf?{reversesId:reverseOf}:{})}]}};
}
