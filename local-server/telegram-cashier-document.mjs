import {invoiceTelegramReceipt} from './telegram-invoice-format.mjs';
const kinds={purchases:'purchase',salesReturns:'sales_return',purchaseReturns:'purchase_return'};
export function cashierDocumentChanges(changes){
 return changes.filter(c=>kinds[c.entity]&&c.value&&
  (c.version===1||c.cashierRevision===true||changes.some(j=>j.entity==='journalEntries'&&j.value?.referenceId===c.id&&[kinds[c.entity],kinds[c.entity]+'_correction'].includes(j.value?.referenceType))));
}
export function cashierDocumentTelegramReceipt(change,changes,treasuryNames={}){
 const v=change.value;
 const isReturn=change.entity!=='purchases';
 const paymentMethod=isReturn?(v.settlementType==='cash_refund'?'cash':v.settlementType==='bank_refund'?'bank_transfer':'credit'):v.paymentMethod;
 const paid=isReturn?(v.settlementType==='credit_balance'?0:v.totalAmount):v.paidAmount;
 const names={...treasuryNames};
 for(const row of changes.filter(c=>c.entity==='treasuries'&&c.value)){
  const t=row.value;
  const tx=t.transactions?.find(x=>x.referenceType===kinds[change.entity]&&x.referenceId===change.id);
  if(tx&&t.accountCode)names[t.accountCode]=tx.treasuryName||t.name;
 }
 const partyId=v.counterpartyId||v.supplierId||v.customerId;
 const party=changes.find(c=>c.entity==='parties'&&c.id===partyId)?.value;
 return invoiceTelegramReceipt({...v,invoiceNumber:isReturn?v.returnNumber:v.invoiceNumber,
  originalDocumentNumber:isReturn?(v.purchaseInvoiceNumber||v.invoiceNumber):undefined,
  customerName:v.counterpartyName||v.supplierName||v.customerName||party?.name,
  paidAmount:paid,remainingAmount:Math.max(0,Number(v.totalAmount)-Number(paid||0)),paymentMethod},
  {operation:change.entity,version:change.version,treasuryNames:names});
}
