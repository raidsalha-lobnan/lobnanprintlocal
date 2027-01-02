import {clearingLegAmounts} from './clearingDiscounts';
import {isInvoicePaymentEvidence} from './invoicePaymentEvidence';
import type {DebtClearingRecord,PaymentVoucher,ExpenseItem,PayrollSheet,Treasury,TreasuryTransaction} from '../types';

const cents=(v:number)=>Math.round(v*100);
const sum=(a:number,b:number)=>(cents(a)+cents(b))/100;
const close=(a:number,b:number)=>Number.isFinite(a)&&Number.isFinite(b)&&cents(a)===cents(b);
export function businessClearings(rows:readonly DebtClearingRecord[]){
 const hidden=new Set<string>();
 for(const r of rows){
  if(!r.reversesId||![2,3].includes(r.transferVersion??0))continue;
  const o=rows.find(x=>x.id===r.reversesId&&[2,3].includes(x.transferVersion??0)&&!x.reversesId);
  if(o&&rows.filter(x=>x.reversesId===o.id).length===1&&close(r.amount,o.amount)&&r.currency===o.currency&&
   r.transferVersion===o.transferVersion&&close(clearingLegAmounts(r).debit,clearingLegAmounts(o).credit)&&close(clearingLegAmounts(r).credit,clearingLegAmounts(o).debit)&&
   r.customerId===o.supplierId&&r.supplierId===o.customerId&&r.creditPartyType===o.debitPartyType&&r.debitPartyType===o.creditPartyType&&
   (r.creditSubCustomerId||'')===(o.debitSubCustomerId||'')&&(r.debitSubCustomerId||'')===(o.creditSubCustomerId||'')){
   hidden.add(r.id);hidden.add(o.id);
  }
 }
 return rows.filter(r=>!hidden.has(r.id));
}
export const businessExpenses=(rows:readonly ExpenseItem[])=>rows.filter(e=>e.status!=='reversed');
export const businessPayrolls=(rows:readonly PayrollSheet[])=>rows.filter(s=>s.status!=='reversed');
export function businessVouchers(rows:readonly PaymentVoucher[],expenses:readonly ExpenseItem[]=[],payrolls:readonly PayrollSheet[]=[]){
 const cancelledPayroll=new Set(payrolls.filter(s=>s.status==='reversed').map(s=>s.id));
 const correctedExpense=new Set(expenses.filter(e=>e.status==='reversed'&&e.reversalKind==='entry_error').map(e=>e.id));
 return rows.filter(v=>v.status!=='reversed'&&v.relatedDocType!=='invoice_revision'&&
  !(v.relatedDocType==='payroll_reversal'||v.relatedDocType==='payroll'&&cancelledPayroll.has(v.relatedDocId||''))&&
  !(v.relatedDocType==='expense_error_reversal'||v.relatedDocType==='expense_settlement'&&correctedExpense.has(v.relatedDocId||'')));
}

/** Registers only; keep full evidence available for audits and treasury history. */
export function independentVouchers(rows:readonly PaymentVoucher[],expenses:readonly ExpenseItem[]=[],payrolls:readonly PayrollSheet[]=[]){
 return businessVouchers(rows,expenses,payrolls).filter(v=>!isInvoicePaymentEvidence(v)&&v.expensePaymentOrigin!=="initial");
}

type Tx=TreasuryTransaction&{originalTransactionId?:string;cashierRevisionId?:string};
const direction=(t:TreasuryTransaction)=>t.type==='deposit'||t.type==='transfer_in'?1:-1;
const native=(t:TreasuryTransaction)=>Math.abs(Number(t.actualAmount??t.amount));
const curr=(t:TreasuryTransaction)=>t.currency||t.actualCurrency||'ILS';
const base=(t:TreasuryTransaction)=>Math.abs(Number(t.baseAmount??native(t)*(t.exchangeRate||1)));
const sameEffect=(a:Tx,b:Tx)=>a.treasuryId===b.treasuryId&&curr(a)===curr(b)&&direction(a)===-direction(b)&&close(native(a),native(b))&&close(base(a),base(b));
const correctionTypes=new Set(['invoice_delete','purchase_delete','purchase_correction','sales_return_correction','purchase_return_correction','voucher_reversal','voucher_treasury_correction','voucher_amendment']);
export function projectBusinessTreasury(t:Treasury,vouchers:readonly PaymentVoucher[]=[],expenses:readonly ExpenseItem[]=[],payrolls:readonly PayrollSheet[]=[]){
 const raw=(t.transactions||[]) as Tx[],hidden=new Set<string>(),replaced=new Map<string,Tx>();
 // Only suppress exact immutable reversal pairs, not real returns or transfers.
 for(const r of raw){
  if(!r.originalTransactionId||!correctionTypes.has(String(r.referenceType)))continue;
  const o=raw.find(x=>x.id===r.originalTransactionId);
  if(o&&!hidden.has(o.id)&&!hidden.has(r.id)&&r.referenceId===o.referenceId&&sameEffect(o,r)){
   hidden.add(o.id);hidden.add(r.id);
  }
 }
 // Employee and expense entry-error cancellation pairs have voucher evidence.
 const visibleVoucherIds=new Set(businessVouchers(vouchers,expenses,payrolls).map(v=>v.id));
 const excluded=new Set(vouchers.filter(v=>!visibleVoucherIds.has(v.id)&&v.relatedDocType!=='invoice_revision').map(v=>v.id));
 const groups=new Map<string,Tx[]>(),voucherById=new Map(vouchers.map(v=>[v.id,v]));
 for(const x of raw){
  if(hidden.has(x.id))continue;
  const v=voucherById.get(x.referenceId||'');
  if(!v||!excluded.has(v.id)||!v.relatedDocId)continue;
  const key=v.relatedDocId+'|'+curr(x);
  groups.set(key,[...(groups.get(key)||[]),x]);
 }
 for(const rows of groups.values()){
  if(rows.length<2)continue;
  const n=rows.reduce((s,x)=>s+direction(x)*cents(native(x)),0),b=rows.reduce((s,x)=>s+direction(x)*cents(base(x)),0);
  if(n===0&&b===0)for(const x of rows)hidden.add(x.id);
 }
 // Invoice amendments are settlement DELTAS, not independent receipts.
 // Consolidate the original invoice payment and its signed deltas per native
 // currency in this treasury. Unknown legacy movements remain for review.
 const revisions=raw.filter(x=>!hidden.has(x.id)&&x.referenceId&&x.referenceType==='invoice'&&String(x.notes||'').startsWith('revision-'));
 const keys=new Set(revisions.map(x=>x.referenceId+'|'+curr(x)));
 for(const key of keys){
  const group=raw.filter(x=>!hidden.has(x.id)&&x.referenceId+'|'+curr(x)===key&&
   (['pos_sale','sale'].includes(String(x.referenceType))||x.referenceType==='invoice'));
  const originals=group.filter(x=>!revisions.includes(x));
  if(originals.length>1||!group.length||group.some(x=>!Number.isFinite(native(x))||!Number.isFinite(base(x))))continue;
  const n=group.reduce((s,x)=>s+direction(x)*cents(native(x)),0),b=group.reduce((s,x)=>s+direction(x)*cents(base(x)),0);
  if(n<0||b<0||(!n)!==(!b))continue;
  const first=originals[0]||group[0];
  group.forEach(x=>hidden.add(x.id));
  if(n){hidden.delete(first.id);replaced.set(first.id,{...first,type:'deposit',amount:n/100,actualAmount:n/100,baseAmount:b/100,exchangeRate:b/n,description:first.voucherNumber||first.referenceId||first.description});}
 }
 const rows=raw.filter(x=>!hidden.has(x.id)).map(x=>replaced.get(x.id)||x);
 // Recalculate from the committed closing balance. Same-day ordering retains
 // the storage order; the source audit timestamps/amounts remain untouched.
 const sorted=rows.map((x,i)=>({x,i})).sort((a,b)=>b.x.date.localeCompare(a.x.date)||a.i-b.i);
 let balance=t.balance;
 return sorted.map(({x})=>{
  const projected={...x,balanceAfter:balance};
  balance=sum(balance,-direction(x)*base(x));
  return projected;
 });
}
