import {InputError} from './sync-domain.mjs';
import {nativeBalances,verifiedCurrencyIssueMinor} from './treasury-currency-book.compiled.mjs';
const fail=(reason)=>{throw new InputError(reason,409)};
const minor=n=>{if(typeof n!=='number'||!Number.isFinite(n)||!Number.isSafeInteger(Math.round(n*100))||Math.abs(n*100-Math.round(n*100))>1e-5)fail('FX_NATIVE_TRANSITION_INVALID');return Math.round(n*100)};
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const eq=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const foreign=x=>x?.currency&&x.currency!=='ILS';
const active=t=>Object.entries(t?.currencyBalances||{}).some(([c,n])=>c!=='ILS'&&Number(n)!==0);
export function validateNativeTreasuryTransition(before,after,command,verifiedVoucherCorrection=null,verifiedAmendment=null,verifiedReversal=null){
 const prev=(before?.transactions||[]).filter(foreign),next=(after?.transactions||[]).filter(foreign);
 if(!active(before)&&!active(after)&&!prev.length&&!next.length&&!(before?.currency&&before.currency!=='ILS'&&before.balance)&&!(after?.currency&&after.currency!=='ILS'&&after.balance))return;
 if(!after||after._deleted)fail('FX_TREASURY_DELETE_REQUIRES_REVIEW');
 const old=before||{currency:'ILS',balance:0,currencyBalances:{ILS:0},transactions:[]};
 const oldMap=nativeBalances(old),newMap=nativeBalances(after);
 if(prev.some(t=>next.filter(x=>x.id===t.id&&eq(x,t)).length!==1)||new Set(next.map(x=>x.id)).size!==next.length)fail('FX_TREASURY_HISTORY_IMMUTABLE');
 const oldIds=new Set(prev.map(t=>t.id)),fresh=next.filter(t=>!oldIds.has(t.id)).reverse();
 let simulated={...old,currencyBalances:{...oldMap},transactions:[...(old.transactions||[])]};
 for(const t of fresh){
  if(!t.id||!t.referenceId||!['deposit','withdrawal','transfer_in','transfer_out'].includes(t.type)||minor(t.amount)<=0)fail('FX_NATIVE_MOVEMENT_INVALID');
  const sign=['deposit','transfer_in'].includes(t.type)?1:-1,b=minor(t.baseAmount);
  if(sign*b<=0)fail('FX_NATIVE_MOVEMENT_INVALID');
  const posted=command.changes.some(c=>c.entity==='journalEntries'&&c.expectedVersion===0&&c.value?.referenceId===t.referenceId&&(c.value.lines||[]).some(l=>['1101','1102'].includes(l.accountCode)));
  if(!posted)fail('FX_NATIVE_MOVEMENT_REQUIRES_ATOMIC_JOURNAL');
  // A server-proven reclassification of an original receipt is not an
  // economic FX withdrawal. Reverse its exact carrying value, not the
  // current weighted average. All other withdrawals keep the standard rule.
  const original=simulated.transactions.find(x=>x.id===t.originalTransactionId);
  const exactCorrection=!!verifiedVoucherCorrection&&
    t.referenceType==='voucher_treasury_correction'&&
    t.voucherTreasuryRevisionId===verifiedVoucherCorrection.commandId&&
    t.referenceId===verifiedVoucherCorrection.voucherId&&
    original?.referenceType==='receipt'&&original.referenceId===t.referenceId&&
    original.currency===t.currency&&original.type==='deposit'&&
    minor(original.amount)===minor(t.amount)&&minor(original.baseAmount)===-b;
  // This is an already proven immutable compensation/replacement from the locked
  // server amendment planner. The public sync endpoint cannot supply this trust.
  const exactAmendment=!!verifiedAmendment&&t.amendmentId===verifiedAmendment.commandId&&t.referenceId===verifiedAmendment.voucherId&&
   verifiedAmendment.changes?.some(c=>c.entity==='treasuries'&&c.value?.transactions?.some(x=>x.id===t.id&&eq(x,t)));
  const exactReversal=!!verifiedReversal&&t.referenceType==='voucher_reversal'&&t.referenceId===verifiedReversal.voucherId&&
   verifiedReversal.changes?.some(c=>c.entity==='treasuries'&&c.value?.transactions?.some(x=>x.id===t.id&&eq(x,t)))&&
   original?.referenceId===t.referenceId&&original.currency===t.currency&&
   minor(original.amount)===minor(t.amount)&&minor(original.baseAmount)===-b;
  if(sign<0&&!exactCorrection&&!exactAmendment&&!exactReversal&&verifiedCurrencyIssueMinor(simulated,t.currency,t.amount)!==-b)fail('FX_CARRYING_COST_POSTING_REQUIRED');
  const amount=minor(simulated.currencyBalances[t.currency]??0)+sign*minor(t.amount);
  if(amount<0)fail('FX_INSUFFICIENT_NATIVE_BALANCE');
  simulated={...simulated,balance:(minor(simulated.balance)+b)/100,currencyBalances:{...simulated.currencyBalances,[t.currency]:amount/100},transactions:[t,...simulated.transactions]};
 }
 const expected=simulated.currencyBalances;
 for(const c of new Set([...Object.keys(expected),...Object.keys(newMap)]))if(c!=='ILS'&&minor(expected[c]??0)!==minor(newMap[c]??0))fail('FX_NATIVE_BALANCE_REQUIRES_MOVEMENT');
 if(minor(simulated.balance)-minor(expected.ILS??0)!==minor(after.balance)-minor(newMap.ILS??0))fail('FX_IMPLICIT_REVALUATION_FORBIDDEN');
}
