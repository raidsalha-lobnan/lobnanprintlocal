import {expenseCategoryDefinition,isCustomExpenseCategoryId,workspaceExpenseRegistry} from '../utils/expenseCategoryRegistry';
export {expenseCategoryDefinition,expenseCategoryOptions,expenseCategoryRegistry,isExpenseCategoryId,isCustomExpenseCategoryId,validateExpenseCategoryRegistry,isOperatingExpenseCode} from '../utils/expenseCategoryRegistry';
import {normalizeExpenseDetails,expenseDetailsTotal,expenseInvoiceTotals} from '../utils/expenseForm';
import {verifiedCurrencyIssueMinor,nativeBalances,fxJournalEffect,FX_GAIN_CODE,FX_LOSS_CODE,FX_GAIN_NAME,FX_LOSS_NAME} from '../utils/treasuryCurrencyBook';
import type {Account,ExpenseItem,ExpenseSettlement,Treasury} from '../types';
import {requiredTreasury,ledgerAccountForTreasury,supportsTreasuryCurrency} from '../utils/treasuryCodes';
import {validateChanges,type ProposedChange} from './types';
export const EXPENSE_PAYABLE_CODE='2190';
export const EXPENSE_PAYABLE_NAME='\u0645\u0635\u0631\u0648\u0641\u0627\u062a \u0645\u0633\u062a\u062d\u0642\u0629';
export type ExpenseRows=Record<string,readonly {id:string;value:any;version?:number}[]>;
type Payment={amount:number;treasuryCode:string;method:'cash'|'bank_transfer';actualRate?:number;notes?:string};
export type ExpenseRevisionData=Pick<ExpenseItem,'category'|'beneficiary'|'notes'|'taxInvoiceNumber'|'expenseDetails'|'overallDiscountAmount'>;
export type ExpenseOperation=
 |{kind:'revise';id:string;requestId:string;date:string;data:ExpenseRevisionData}
 |{kind:'create';id:string;data:Omit<ExpenseItem,'id'|'createdAt'>;payment?:Payment}
 |{kind:'settle';id:string;requestId:string;payment:Payment;date:string}
 |{kind:'reverse';id:string;requestId:string;date:string;reason:string;reversalKind:'refund'|'entry_error';confirmed:boolean;actualRate?:number}
 |{kind:'reclassify';id:string;requestId:string;date:string;expenseAccountCode:string;reason:string};
const fail=(s:string):never=>{throw Error(s)};
const cents=(n:unknown)=>{if(typeof n!=='number'||!Number.isFinite(n)||!Number.isSafeInteger(Math.round(n*100))||Math.abs(n*100-Math.round(n*100))>0.00001)fail('EXPENSE_INVALID_AMOUNT');return Math.round(Number(n)*100)};
const m=(n:number)=>{if(!Number.isSafeInteger(n))fail('EXPENSE_OVERFLOW');return n/100};
const pos=(n:unknown)=>{const c=cents(n);if(c<=0)fail('EXPENSE_POSITIVE_AMOUNT_REQUIRED');return c};
const validId=(x:string)=>typeof x==='string'&&/^[a-zA-Z0-9-]{1,80}$/.test(x);
const dateValid=(x:string,now:string)=>{if(!/^\d{4}-\d{2}-\d{2}$/.test(x)||!Number.isFinite(Date.parse(x))||new Date(x).toISOString().slice(0,10)!==x||x>now.slice(0,10))fail('EXPENSE_DATE_INVALID');return x};
export const expenseCommandId=(op:ExpenseOperation)=>'expense-posting-'+op.kind+'-'+(op.kind==='create'?op.id:op.requestId);
export function buildExpensePosting(rows:ExpenseRows,op:ExpenseOperation,now:string):ProposedChange[]{
 if(!validId(op.id)||!Number.isFinite(Date.parse(now))||(op.kind!=='create'&&!validId(op.requestId)))fail('EXPENSE_REQUEST_INVALID');
 const registry=workspaceExpenseRegistry(rows.settings);
 const changes=new Map<string,ProposedChange>();
 const get=(e:string,id:string)=>changes.get(e+'|'+id)?.value??rows[e]?.find(x=>x.id===id)?.value;
 const put=(entity:ProposedChange['entity'],id:string,value:object)=>changes.set(entity+'|'+id,{entity,id,value:JSON.parse(JSON.stringify(value))});
 const fresh=(e:string,id:string)=>{if(get(e,id))fail('EXPENSE_DUPLICATE_OPERATION')};
 const accounts=(rows.accounts||[]).filter(x=>!x.value?._deleted);
 const ledger=(code:string,type:Account['type'])=>{
  const found=accounts.filter(x=>x.value.code===code);
  if(code===EXPENSE_PAYABLE_CODE&&found.length===0){
   const id='account-accrued-expenses-2190',value=get('accounts',id);
   if(value&&value.code!==code)fail('EXPENSE_PAYABLE_ID_CONFLICT');
   if(!value)put('accounts',id,{code,name:EXPENSE_PAYABLE_NAME,type:'liability',balance:0,isSystem:true});
   return {id,value:get('accounts',id) as unknown as Account};
  }
  if([FX_GAIN_CODE,FX_LOSS_CODE].includes(code)){
   const name=code===FX_GAIN_CODE?FX_GAIN_NAME:FX_LOSS_NAME,id='account-fx-'+code;
   if(found.length===0){
    const v=get('accounts',id);
    if(v&&(v.code!==code||v.type!==type||v.name!==name))fail('FX_LEDGER_ACCOUNT_CONFLICT');
    if(!v)put('accounts',id,{code,name,type,balance:0,isSystem:true});
    return {id,value:get('accounts',id) as unknown as Account};
   }
   if(found.length!==1||found[0].value.type!==type||found[0].value.name!==name)fail('FX_LEDGER_ACCOUNT_CONFLICT');
  }
  if(found.length!==1||found[0].value.type!==type||code===EXPENSE_PAYABLE_CODE&&found[0].value.name!==EXPENSE_PAYABLE_NAME)fail('EXPENSE_LEDGER_ACCOUNT_INVALID_'+code);
  return {id:found[0].id,value:get('accounts',found[0].id) as unknown as Account};
 };
 const journal=(id:string,ref:string,kind:'expense'|'payment'|'receipt',date:string,desc:string,entries:{code:string;type:Account['type'];dr:number;cr:number}[])=>{
  fresh('journalEntries',id);
  const lines=entries.filter(l=>l.dr||l.cr).map(l=>{
   if(l.dr<0||l.cr<0||l.dr&&l.cr)fail('EXPENSE_JOURNAL_INVALID');
   const a=ledger(l.code,l.type);
   const delta=['asset','expense'].includes(a.value.type)?l.dr-l.cr:l.cr-l.dr;
   put('accounts',a.id,{...a.value,balance:m(cents(a.value.balance)+delta)});
   return {accountCode:l.code,accountName:a.value.name,debit:m(l.dr),credit:m(l.cr),description:desc};
  });
  if(lines.length<2||entries.reduce((s,l)=>s+l.dr-l.cr,0)!==0)fail('EXPENSE_JOURNAL_UNBALANCED');
  put('journalEntries',id,{id,entryNumber:'JE-'+id,date,createdAt:now,referenceType:kind,referenceId:ref,description:desc,expensePostingVersion:1,expenseId:op.id,lines});
 };
 const payable=(dr:number,cr:number)=>({code:EXPENSE_PAYABLE_CODE,type:'liability' as const,dr,cr});
 const cost=(code:string,dr:number,cr:number)=>({code,type:'expense' as const,dr,cr});
 const marker={expensePostingVersion:1,expenseOperation:op,expenseOperationAt:now};
 const settlement=(e:ExpenseItem,p:Payment,date:string,id:string,base:number,refund=false,original?:ExpenseSettlement)=>{
  if(!['cash','bank_transfer'].includes(p.method)||!p.treasuryCode)fail('EXPENSE_TREASURY_REQUIRED');
  const t0=requiredTreasury((rows.treasuries||[]).map(r=>get('treasuries',r.id) as unknown as Treasury),p.method==='cash'?'cash':'noncash',p.treasuryCode);
  if(t0.accountCode!==p.treasuryCode||t0.status!=='active'||!supportsTreasuryCurrency(t0,e.currency||'ILS'))fail('EXPENSE_TREASURY_INVALID');
  const tr=(rows.treasuries||[]).find(r=>r.value.accountCode===t0.accountCode)!;
  const n=pos(p.amount),curr=e.currency||'ILS';
  const isCorrection=refund&&op.kind==='reverse'&&op.reversalKind==='entry_error';
  const rate=curr==='ILS'?1:p.actualRate??(op.kind==='create'?e.exchangeRate:undefined);
  if(rate===undefined||!Number.isFinite(rate)||rate<=0||curr==='ILS'&&p.actualRate!==undefined&&p.actualRate!==1)fail('EXPENSE_ACTUAL_RATE_REQUIRED');
  const actual=isCorrection?cents(original?.actualBaseAmount??original?.baseAmount):Math.round(n*rate);
  const cashBook=refund?(isCorrection?cents(original?.cashBookAmount??original?.baseAmount):actual):verifiedCurrencyIssueMinor(t0,curr,p.amount);
  if(actual<=0||cashBook<=0)fail('EXPENSE_PAYMENT_BASE_INVALID');
  const sign=refund?1:-1;
  const balances=nativeBalances(t0);
  const after=cents(balances[curr]??0)+sign*n,book=cents(t0.balance)+sign*cashBook;
  const vId=(refund?'refund-':'pay-')+id;fresh('vouchers',vId);
  const voucherNumber=(refund?'RC-EXP-':'PV-EXP-')+id;
  if(p.notes!==undefined&&(typeof p.notes!=='string'||p.notes.length>2000))fail('EXPENSE_PAYMENT_NOTES_INVALID');
  const description=(isCorrection?'\u0639\u0643\u0633 \u0642\u064a\u062f ':refund?'\u0627\u0633\u062a\u0631\u062f\u0627\u062f ':'\u0633\u062f\u0627\u062f ')+e.expenseAccountName+' - '+e.beneficiary;
  const gl=ledgerAccountForTreasury(p.method==='cash'?'cash':'noncash');
  put('vouchers',vId,{id:vId,voucherNumber,type:refund?'receipt':'payment',partyId:'',partyName:e.beneficiary,date,amount:m(n),baseAmount:m(actual),...(curr!=='ILS'?{expenseLiabilityRelief:m(base),cashBookAmount:m(cashBook)}:{}),currency:curr,currencySymbol:e.currencySymbol||curr,exchangeRate:rate,paymentMethod:p.method,treasuryAccountCode:t0.accountCode,accountCode:EXPENSE_PAYABLE_CODE,description,...((e.expenseFormVersion===2||op.kind==='settle'&&p.notes!==undefined)&&!refund?{expensePaymentOrigin:op.kind==='create'?'initial':'settlement',paymentNotes:p.notes||''}:{}),relatedDocId:e.id,relatedDocType:isCorrection?'expense_error_reversal':refund?'expense_refund':'expense_settlement',expensePostingVersion:1});
  put('treasuries',tr.id,{...t0,balance:m(book),currencyBalances:{...balances,[curr]:m(after)},transactions:[{id:'tx-'+vId,treasuryId:t0.id,treasuryName:t0.name,date,type:refund?'deposit':'withdrawal',amount:m(n),currency:curr,currencySymbol:e.currencySymbol||curr,exchangeRate:rate,baseCurrency:'ILS',baseAmount:sign*m(cashBook),...(curr!=='ILS'?{actualBaseAmount:sign*m(actual)}:{}),balanceAfter:m(book),balanceAfterCurrency:m(after),referenceType:refund?'receipt':'payment',referenceId:vId,voucherNumber,partyName:e.beneficiary,description},...(t0.transactions||[])]});
  // Relief is historical liability value. Cash is issued at carrying cost.
  // The market-rate difference and the holding difference net into realized FX.
  const originalFx=isCorrection?fxJournalEffect(base-cashBook):undefined;
  const fx=isCorrection?(originalFx?{...originalFx,dr:originalFx.cr,cr:originalFx.dr}:undefined):fxJournalEffect(refund?cashBook-base:base-cashBook);
  journal('je-'+vId,vId,refund?'receipt':'payment',date,description,[payable(refund?0:base,refund?base:0),{code:gl,type:'asset',dr:refund?cashBook:0,cr:refund?0:cashBook},...(fx?[fx]:[])]);
  return {id:vId,date,amount:m(n),baseAmount:m(base),...(curr!=='ILS'?{actualRate:rate,actualBaseAmount:m(actual),cashBookAmount:m(cashBook)}:{}),treasuryAccountCode:t0.accountCode,treasuryName:t0.name,paymentMethod:p.method,voucherNumber} satisfies ExpenseSettlement;
 };
 const applyPayment=(e:ExpenseItem,p:Payment,date:string,id:string)=>{
  const n=pos(p.amount),due=cents(e.remainingAmount),baseDue=cents(e.baseRemainingAmount);

  if(n>due)fail('EXPENSE_PAYMENT_EXCEEDS_DUE');
  const base=n===due?baseDue:Math.round(n*(e.exchangeRate||1));
  if(base<=0||base>baseDue)fail('EXPENSE_PAYMENT_BASE_INVALID');
  const st=settlement(e,p,date,id,base);
  const remaining=due-n;
  return {...e,settlements:[...(e.settlements||[]),st],paidAmount:m(cents(e.paidAmount)+n),basePaidAmount:m(cents(e.basePaidAmount)+base),remainingAmount:m(remaining),baseRemainingAmount:m(baseDue-base),status:remaining?'partial' as const:'paid' as const,paymentMethod:p.method,treasuryAccountCode:st.treasuryAccountCode,treasuryName:st.treasuryName,voucherNumber:st.voucherNumber};
 };
 if(op.kind==='create'){
  fresh('expenses',op.id);
  const d=op.data,n=pos(d.amount),date=dateValid(d.date,now),curr=d.currency||'ILS',rate=d.exchangeRate??1;
  const category=expenseCategoryDefinition(registry,d.category);
  if(!category?.active||category.custom&&d.expenseFormVersion!==2||!/^[A-Z]{3}$/.test(curr)||!Number.isFinite(rate)||rate<=0||curr==='ILS'&&rate!==1||!String(d.beneficiary||'').trim())fail('EXPENSE_FIELDS_INVALID');
  const details=d.expenseFormVersion===1||d.expenseFormVersion===2?normalizeExpenseDetails(d.expenseDetails||[]):undefined;
  const totals=d.expenseFormVersion===2?expenseInvoiceTotals(details||[],d.overallDiscountAmount??0):undefined;
  if(totals&&(!details?.length||totals.net!==d.amount||totals.subtotal!==d.subtotal))fail('EXPENSE_INVOICE_TOTAL_MISMATCH');
  if(d.expenseFormVersion===1&&details?.some(l=>l.discount!==undefined))fail('EXPENSE_DISCOUNT_REQUIRES_VERSION_2');
  if((d.expenseFormVersion===1||d.expenseFormVersion===2)&&(d.expenseAccountCode!==category.code||d.categoryName!==category.label||d.expenseFormVersion===1&&details?.length&&expenseDetailsTotal(details)!==d.amount))fail('EXPENSE_CATEGORY_OR_DETAILS_MISMATCH');
  const a=ledger(d.expenseAccountCode,'expense');if(!a.value.code.startsWith('52')||['5201','5298','5299'].includes(a.value.code))fail('EXPENSE_OPERATING_ACCOUNT_REQUIRED');
  const base=Math.round(n*rate);if(base<=0)fail('EXPENSE_ZERO_BASE');
  const e:ExpenseItem={id:op.id,date,...(d.expenseFormVersion===1||d.expenseFormVersion===2?{expenseFormVersion:d.expenseFormVersion,expenseDetails:details}:{}),...(totals?{subtotal:totals.subtotal,overallDiscountAmount:totals.discount,paymentReceiptNote:d.paymentReceiptNote||''}:{}),expenseAccountCode:a.value.code,expenseAccountName:a.value.name,category:d.category,categoryName:d.categoryName,beneficiary:d.beneficiary,notes:d.notes||'',taxInvoiceNumber:d.taxInvoiceNumber,amount:m(n),totalAmount:m(n),paidAmount:0,remainingAmount:m(n),baseAmount:m(base),basePaidAmount:0,baseRemainingAmount:m(base),currency:curr,currencySymbol:d.currencySymbol||curr,exchangeRate:rate,paymentMethod:'credit',treasuryAccountCode:'',treasuryName:'',createdAt:now,journalEntryId:'je-'+op.id,expensePostingVersion:1,settlements:[],status:'unpaid'};
  journal(e.journalEntryId!,e.id,'expense',date,e.expenseAccountName+' - '+e.beneficiary,[cost(e.expenseAccountCode,base,0),payable(0,base)]);
  put('expenses',e.id,{...(op.payment?applyPayment(e,op.payment,date,e.id):e),...marker});
 }else{
  const e=get('expenses',op.id) as unknown as ExpenseItem;
  if(!e||e.expensePostingVersion!==1||e.status==='reversed'||!Array.isArray(e.settlements))fail('EXPENSE_LEGACY_OR_REVERSED_REVIEW');
  const date=dateValid(op.date,now);
  if(date<e.date||e.settlements!.some(s=>s.date>date))fail('EXPENSE_DATE_BEFORE_EXISTING_EVENT');
  if(op.kind==='revise'){
   const d=op.data;
   const category=expenseCategoryDefinition(registry,d.category),same=d.category===e.category;
   if(e.documentType==='purchase_invoice'||(!same&&!category?.active)||same&&!category&&!isCustomExpenseCategoryId(d.category)||!String(d.beneficiary||'').trim())fail('EXPENSE_REVISION_FIELDS_INVALID');
   const details=normalizeExpenseDetails(d.expenseDetails||[]);if(!details.length)fail('EXPENSE_DETAILS_REQUIRED');
   const totals=expenseInvoiceTotals(details,d.overallDiscountAmount??0),n=pos(totals.net),paid=cents(e.paidAmount),basePaid=cents(e.basePaidAmount),base=Math.round(n*(e.exchangeRate||1)),oldBase=pos(e.baseAmount);
   if(n<paid||base<basePaid||(n===paid)!==(base===basePaid))fail('EXPENSE_REVISION_BELOW_SETTLED_AMOUNT');
   const a=ledger(same?e.expenseAccountCode:category!.code,'expense');
   const delta=base-oldBase,oldCode=e.expenseAccountCode,newCode=a.value.code;
   const entries=oldCode===newCode?[cost(newCode,Math.max(delta,0),Math.max(-delta,0))]:[cost(oldCode,0,oldBase),cost(newCode,base,0)];
   if(delta||oldCode!==newCode)journal('je-'+op.requestId,e.id,'expense',e.date,'تصحيح مصروف '+(e.invoiceNumber||e.id),[...entries,payable(Math.max(-delta,0),Math.max(delta,0))]);
   put('expenses',e.id,{...e,...marker,expenseFormVersion:2,expenseDetails:details,subtotal:totals.subtotal,overallDiscountAmount:totals.discount,amount:m(n),totalAmount:m(n),baseAmount:m(base),remainingAmount:m(n-paid),baseRemainingAmount:m(base-basePaid),status:n===paid?'paid':paid?'partial':'unpaid',category:d.category,categoryName:same&&isCustomExpenseCategoryId(d.category)?e.categoryName:category!.label,expenseAccountCode:newCode,expenseAccountName:a.value.name,beneficiary:d.beneficiary.trim(),notes:d.notes||'',taxInvoiceNumber:d.taxInvoiceNumber});
  }else if(op.kind==='settle')put('expenses',e.id,{...applyPayment(e,op.payment,date,op.requestId),...marker});
  else if(op.kind==='reclassify'){
   const a=ledger(op.expenseAccountCode,'expense');
   if(a.value.code===e.expenseAccountCode||!a.value.code.startsWith('52')||['5201','5298','5299'].includes(a.value.code)||!op.reason.trim())fail('EXPENSE_RECLASSIFICATION_INVALID');
   const base=pos(e.baseAmount);
   journal('je-'+op.requestId,e.id,'expense',date,op.reason,[cost(a.value.code,base,0),cost(e.expenseAccountCode,0,base)]);
   put('expenses',e.id,{...e,...marker,expenseAccountCode:a.value.code,expenseAccountName:a.value.name});
  }else if(op.kind==='reverse'){
   if(e.expenseClearings?.some(c=>!c.reversesId&&!e.expenseClearings?.some(x=>x.reversesId===c.id)))fail('EXPENSE_REVERSE_LINKED_CLEARING_FIRST');
   if(op.confirmed!==true||!op.reason.trim()||!['refund','entry_error'].includes(op.reversalKind))fail('EXPENSE_REVERSAL_CONFIRMATION_REQUIRED');
   // Full actual refund to the original accounts, or explicitly correct an erroneous posting.
   // The original settlements and journals are preserved; no made-up receipt is accepted without confirmation.
   for(const s of e.settlements!){
    settlement(e,{amount:s.amount,treasuryCode:s.treasuryAccountCode,method:s.paymentMethod,actualRate:op.reversalKind==='entry_error'?(s.actualRate??e.exchangeRate):op.actualRate},date,op.requestId+'-'+s.id,cents(s.baseAmount),true,s);
   }
   const base=pos(e.baseAmount);
   journal('je-'+op.requestId,e.id,'expense',date,op.reason,[payable(base,0),cost(e.expenseAccountCode,0,base)]);
   put('expenses',e.id,{...e,...marker,status:'reversed',reversedAt:date,reversalReason:op.reason,reversalKind:op.reversalKind,remainingAmount:0,baseRemainingAmount:0});
  }
 }
 const result=[...changes.values()];validateChanges(result);return result;
}
