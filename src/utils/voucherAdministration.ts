import type {PaymentVoucher} from '../types';
import type {EditableReceipt} from './receiptAmendment';
import {isInvoicePaymentEvidence} from './invoicePaymentEvidence';

export type VoucherAdministrativePatch=Partial<Pick<PaymentVoucher,'description'|'paymentNotes'>>;
export function canEditVoucherAdministration(v:PaymentVoucher):boolean{
 const raw=v as PaymentVoucher&{expensePostingVersion?:number;employeePostingVersion?:number};
 return v.status!=='reversed'&&!v.reversalCommandId&&!raw.expensePostingVersion&&
  !raw.employeePostingVersion&&!v.workshopAdvanceVersion&&!isInvoicePaymentEvidence(v);
}
const text=(v:unknown)=>String(v??'').trim();
export function receiptAdministrativePatch(v:PaymentVoucher,d:EditableReceipt):VoucherAdministrativePatch|null{
 // Never normalize or recalculate historical FX/base amounts on a prose edit.
 if(d.partyId!==v.partyId||d.date!==v.date||d.amount!==v.amount||
  d.currency!==(v.currency||'ILS')||Number(d.exchangeRate||1)!==Number(v.exchangeRate||1)||
  Number(d.discountAmount||0)!==Number(v.discountAmount||0)||
  d.paymentMethod!==v.paymentMethod||
  d.treasuryAccountCode!==(v.treasuryAccountCode||(v.accountCode.startsWith('CASH-')?v.accountCode:''))||
  text(d.subCustomerName)!==text(v.subCustomerName)||
  text(d.transferReference)!==text(v.transferReference||v.paymentNotes))return null;
 return {description:d.description.trim()};
}
export function applyVoucherAdministrativePatch(v:PaymentVoucher,patch:VoucherAdministrativePatch):PaymentVoucher{
 if(!canEditVoucherAdministration(v))throw Error('هذا السند محمي؛ عدّل المستند المصدر أو استخدم مسار التسوية المعتمد.');
 const next={...v};
 for(const [key,value] of Object.entries(patch)){
  if((key!=='description'&&key!=='paymentNotes')||typeof value!=='string'||value.length>1000)
   throw Error('يسمح فقط بتعديل بيان السند وملاحظة الصرف.');
  next[key]=value.trim();
 }
 return next;
}
