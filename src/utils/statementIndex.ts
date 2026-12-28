import type {Invoice, Party, PaymentVoucher, PurchaseInvoice, PurchaseReturn, SalesReturn, JournalEntry, PrintJobOrder} from '../types';
import {invoiceParentCustomerId,subCustomerParentId} from './subCustomerIdentity';
import {isMiniExpenseCounterpartyJournal} from './statementGenerator';
import {independentVouchers} from './businessDocumentProjection';

function group<T>(rows:readonly T[],key:(row:T)=>string|undefined){
  const map=new Map<string,T[]>();
  for(const row of rows){
    const id=key(row);
    if(!id)continue;
    const list=map.get(id);
    if(list)list.push(row);
    else map.set(id,[row]);
  }
  return (id:string)=>map.get(id)??[];
}

type DirectorySource={
 invoices:Invoice[];vouchers:PaymentVoucher[];purchases:PurchaseInvoice[];
 purchaseReturns:PurchaseReturn[];salesReturns:SalesReturn[];journalEntries:JournalEntry[];printOrders:PrintJobOrder[];
};
// Scoped to one immutable directory calculation. Full invoice, order and voucher
// arrays remain available to resolve cross-document references and numbering.
export function directoryStatementIndex(source:DirectorySource){
  const sales=group(source.invoices,invoiceParentCustomerId);
  const supplierSales=group(source.invoices,i=>i.counterpartyId||i.customerId);
  const purchases=group(source.purchases,p=>p.counterpartyId||p.supplierId);
  const returns=group(source.purchaseReturns,p=>p.counterpartyId||p.supplierId);
  const salesReturns=group(source.salesReturns,r=>r.customerId);
  const orders=group(source.printOrders,o=>o.customerId);
  const eligible=independentVouchers(source.vouchers);
  const vouchers=group(eligible,v=>v.partyId);
  const journalEntries=source.journalEntries.filter(e=>!e.referenceType||e.referenceType==='manual'||e.referenceType==='cheque'||isMiniExpenseCounterpartyJournal(e));
  return (party:Party)=>{
    const id=party.id;
    const parent=party.isSubCustomer?subCustomerParentId(party):'';
    // When both parent and child have receipts, retain original order for ties.
    const candidates=parent&&parent!==id
      ? (vouchers(id).length?eligible.filter(v=>v.partyId===id||v.partyId===parent):vouchers(parent))
      : vouchers(id);
    return {
      invoiceCandidates:party.type==='supplier'?supplierSales(id):sales(parent||id),
      voucherCandidates:candidates,orderCandidates:orders(id),
      purchases:purchases(id),purchaseReturns:returns(id),salesReturns:salesReturns(id),journalEntries
    };
  };
}
