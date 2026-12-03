import type {CashierOperation} from './cashierOperationMode';
import type {Invoice,PurchaseInvoice,PurchaseReturn,SalesReturn} from '../types';
import {cashierHistoryRows} from './cashierSharedPosting';
export type RevisionEntity='purchases'|'salesReturns'|'purchaseReturns';
export type RevisionDocument=PurchaseInvoice|SalesReturn|PurchaseReturn;
export type CashierRevisionTarget={entity:RevisionEntity;id:string;version:number;number:string;commandId:string;document:RevisionDocument};
export function revisionEntity(mode:CashierOperation):RevisionEntity|undefined{return mode==='purchase'?'purchases':mode==='saleReturn'?'salesReturns':mode==='purchaseReturn'?'purchaseReturns':undefined;}
export function revisionSource(target:CashierRevisionTarget){const d=target.document;return 'purchaseInvoiceId' in d?d.purchaseInvoiceId||'':'invoiceId' in d?d.invoiceId||'':'';}
export function cashierRevisionDisplay(mode:CashierOperation,target:CashierRevisionTarget,branches:{id:string;name:string}[],warehouses:{id:string;name:string}[]):Invoice{
 const d=target.document, purchase=target.entity==='purchases',p=d as PurchaseInvoice;
 const base=cashierHistoryRows(mode,purchase?[p]:[],target.entity==='salesReturns'?[d as SalesReturn]:[],target.entity==='purchaseReturns'?[d as PurchaseReturn]:[])[0];
 if(!base)throw Error('REVISION_MODE_MISMATCH');
 const type='counterpartyType' in d?d.counterpartyType:undefined;
 return {...base,counterpartyType:type||(target.entity==='salesReturns'?'customer':'supplier'),counterpartyId:'counterpartyId' in d?d.counterpartyId:undefined,branch:branches.find(b=>b.id===d.branchId)?.name||'',warehouse:warehouses.find(w=>w.id===d.warehouseId)?.name||'',additionalCharges:purchase?p.additionalCharges:0,discountTotal:base.items.reduce((s,i)=>s+Number(i.discount||0),0),paymentNotes:purchase?p.paymentReceiptNote:undefined,treasuryAccountCode:d.treasuryAccountCode,cashTreasuryCode:purchase?p.cashTreasuryAccountCode:base.paymentMethod==='cash'?d.treasuryAccountCode:undefined,bankTreasuryCode:purchase?p.bankTreasuryAccountCode:base.paymentMethod==='bank_transfer'?d.treasuryAccountCode:undefined,cashPaidAmount:purchase?p.cashPaidAmount:base.paymentMethod==='cash'?base.paidAmount:0,bankPaidAmount:purchase?p.bankPaidAmount:base.paymentMethod==='bank_transfer'?base.paidAmount:0,cashCurrency:purchase?p.cashPaymentCurrency:base.currency,bankCurrency:purchase?p.bankPaymentCurrency:base.currency,cashExchangeRate:purchase?p.cashPaymentExchangeRate:base.exchangeRate,bankExchangeRate:purchase?p.bankPaymentExchangeRate:base.exchangeRate};
}
