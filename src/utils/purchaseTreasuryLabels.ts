import type {PurchaseInvoice,Treasury,PaymentVoucher} from '../types';

/** Read-only display of original purchase disbursement, never an assumed default box. */
export function purchaseTreasuryLabels(invoice:PurchaseInvoice,treasuries:readonly Treasury[],vouchers:readonly PaymentVoucher[]=[]):string[]{
 const paid=Number(invoice.basePaidAmount??Number(invoice.paidAmount||0)*Number(invoice.exchangeRate||1));
 if(!(paid>0))return [];
 const labels=new Map<string,string>();
 const add=(code:string|undefined,name?:string)=>{
  if(!code&&!name)return;
  const treasury=code?treasuries.find(t=>t.accountCode===code):undefined;
  labels.set(code||name!,name?.trim()||treasury?.name||code!);
 };
 for(const t of treasuries){
  for(const tx of t.transactions||[]){
   if(tx.referenceType==='purchase'&&tx.referenceId===invoice.id&&tx.type==='withdrawal'&&Math.abs(Number(tx.baseAmount??tx.amount))>0)
    add(t.accountCode,tx.treasuryName||t.name);
  }
 }
 const cash=Number(invoice.cashBasePaidAmount??invoice.cashPaidAmount??0)>0;
 const bank=Number(invoice.bankBasePaidAmount??invoice.bankPaidAmount??0)>0;
 // Only include a split leg when money was actually paid through it.
 if(cash&&invoice.cashTreasuryAccountCode&&!labels.has(invoice.cashTreasuryAccountCode))add(invoice.cashTreasuryAccountCode);
 if(bank&&invoice.bankTreasuryAccountCode&&!labels.has(invoice.bankTreasuryAccountCode))add(invoice.bankTreasuryAccountCode);
 for(const v of vouchers){
  if(v.type==='payment'&&v.relatedDocType==='purchase'&&v.relatedDocId===invoice.id&&Number(v.baseAmount??v.amount)>0&&v.treasuryAccountCode&&!labels.has(v.treasuryAccountCode))
   add(v.treasuryAccountCode);
 }
 if(!labels.size&&!cash&&!bank)add(invoice.treasuryAccountCode);
 if(!labels.size&&(cash!==bank))add(invoice.treasuryAccountCode);
 return labels.size?[...labels.values()]:['غير محدد في السجل'];
}
