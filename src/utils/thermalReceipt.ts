import type {Invoice,InvoiceItem} from '../types';
import {displayDimension,hasVisibleInvoiceDimensions} from './invoiceDimensions';
export const receiptMoney=(v:unknown)=>v!=null&&Number.isFinite(Number(v))?Number(v).toFixed(2):'-';
export function receiptCalculation(item:InvoiceItem):string[]{
 return [...(hasVisibleInvoiceDimensions(item)?[displayDimension(item.length,true),'×',displayDimension(item.width,true),'×',displayDimension(item.count,true),'=']:[]),String(item.quantity),'×',receiptMoney(item.unitPrice)];
}
export function receiptPayment(invoice:Invoice,treasuries:readonly {accountCode?:string;name?:string}[]=[]){
 if(!(Number(invoice.paidAmount||0)>0))return null;
 const bank=Number(invoice.bankPaidAmount||0)>0,cash=Number(invoice.cashPaidAmount||0)>0;
 const bankOnly=!cash&&(bank||invoice.paymentMethod==='bank_transfer'||invoice.paymentMethod==='card');
 const code=invoice.bankTreasuryCode||invoice.treasuryAccountCode;
 return {bankOnly,method:bankOnly?'بنكي':bank&&cash?'نقدي وبنكي':invoice.paymentMethod==='cash'||cash?'نقدًا':'',
 treasury:bankOnly?(treasuries.find(t=>t.accountCode===code)?.name||code||''):'',
 note:bankOnly?(invoice.paymentNotes||'').trim():''};
}
