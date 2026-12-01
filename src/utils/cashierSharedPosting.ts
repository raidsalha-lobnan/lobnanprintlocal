import type {InventoryItem,PurchaseInvoice,SalesReturn,PurchaseReturn,Invoice,StockMovement} from '../types';
import {calculateLinkedPurchaseReturn} from '../sync-next/linkedPurchaseReturn';
import {quoteLinkedSalesReturn} from '../sync-next/linkedSalesReturnQuote';
import type {CashierOperation} from './cashierOperationMode';
const money=(n:number)=>Number(n.toFixed(2));
export type CashierRow={itemId:string;itemName:string;quantity:number;unitPrice:number;discount:number;notes?:string;unit?:string;itemCode?:string;barcode?:string;hasDimensions?:boolean;length?:number;width?:number;count?:number};
export const isCashierReturn=(m:CashierOperation)=>m==='saleReturn'||m==='purchaseReturn';
export function cashierPurchasePrice(item:InventoryItem,rate:number){if(!Number.isFinite(rate)||rate<=0)throw Error('PURCHASE_RATE_INVALID');return Number((Number(item.purchasePrice||0)/rate).toFixed(4));}
export function calculateCashierPurchase(rows:CashierRow[],taxRate:number,overall:number,discountType:'amount'|'percent',extra:number){
 if(![taxRate,overall,extra].every(Number.isFinite)||taxRate<0||taxRate>100||overall<0||extra<0)throw Error('PURCHASE_TOTAL_INVALID');
 const lines=rows.map(r=>{const gross=money(r.quantity*r.unitPrice);if(!r.itemId||!Number.isFinite(gross)||r.quantity<=0||r.unitPrice<0||!Number.isFinite(r.discount)||r.discount<0||r.discount>gross)throw Error('PURCHASE_LINE_INVALID');return {...r,gross,net:money(gross-r.discount)};});
 const gross=money(lines.reduce((n,r)=>n+r.gross,0)),net=money(lines.reduce((n,r)=>n+r.net,0)),global=money(discountType==='percent'?gross*overall/100:overall);
 if(global>net)throw Error('PURCHASE_DISCOUNT_EXCEEDS_NET');
 let allocated=0;
 const items=lines.map((r,i)=>{const share=i===lines.length-1?money(global-allocated):net?money(global*r.net/net):0;allocated=money(allocated+share);const total=money(r.net-share);if(total<0)throw Error('PURCHASE_LINE_NET_NEGATIVE');const tax=money(total*taxRate/100);const {gross,net:unused,...rest}=r;return {...rest,discount:money(r.discount+share),total,tax,totalAfterTax:money(total+tax)};});
 const subtotal=money(items.reduce((n,r)=>n+r.total,0)+extra),taxAmount=money(items.reduce((n,r)=>n+r.tax,0));
 return {items,gross,discountTotal:money(gross+extra-subtotal),overallDiscountAmount:global,subtotal,taxAmount,totalAmount:money(subtotal+taxAmount)};
}
export function cashierReturnQuote(mode:CashierOperation,source:Invoice|PurchaseInvoice,priorSale:SalesReturn[],priorPurchase:PurchaseReturn[],movements:StockMovement[],rows:Pick<CashierRow,'itemId'|'quantity'>[]){
 if(mode==='saleReturn')return quoteLinkedSalesReturn(source as Invoice,priorSale,movements,rows);
 if(mode==='purchaseReturn')return calculateLinkedPurchaseReturn(source as PurchaseInvoice,priorPurchase,rows);
 throw Error('RETURN_MODE_INVALID');
}
export function cashierReturnSettlement(cash:number,bank:number,total:number,invoiceCurrency:string,cashCurrency:string,bankCurrency:string,bankCode:string){
 if(![cash,bank,total].every(Number.isFinite)||cash<0||bank<0||total<=0)throw Error('RETURN_SETTLEMENT_INVALID');
 if(!cash&&!bank)return {settlementType:'credit_balance' as const,treasuryAccountCode:undefined};
 if(cash&&bank||money(cash+bank)!==money(total)||cash>0&&cashCurrency!==invoiceCurrency||bank>0&&bankCurrency!==invoiceCurrency)throw Error('RETURN_FULL_SINGLE_TENDER_REQUIRED');
 if(bank>0&&(!bankCode||bankCode==='CASH-1101'))throw Error('RETURN_BANK_REQUIRED');
 return {settlementType:cash>0?'cash_refund' as const:'bank_refund' as const,treasuryAccountCode:cash>0?'CASH-1101':bankCode};
}

/** Read-only presentation adapter. Never pass these records to sale posting. */
export function cashierHistoryRows(mode:CashierOperation,purchases:PurchaseInvoice[],salesReturns:SalesReturn[],purchaseReturns:PurchaseReturn[]):Invoice[]{
 if(mode==='sale')return [];
 const docs=mode==='purchase'?purchases:mode==='saleReturn'?salesReturns:purchaseReturns;
 return docs.map((d):Invoice=>{
  const purchase='paidAmount' in d,paid=purchase?Number(d.paidAmount||0):d.settlementType==='credit_balance'?0:d.totalAmount;
  const remaining=money(d.totalAmount-paid),method=purchase?d.paymentMethod:d.settlementType==='cash_refund'?'cash':d.settlementType==='bank_refund'?'bank_transfer':'credit';
  return {id:d.id,invoiceNumber:'returnNumber' in d?d.returnNumber:d.invoiceNumber,date:d.date,createdAt:d.createdAt,customerId:'customerName' in d?d.customerId:d.counterpartyId||d.supplierId,customerName:'customerName' in d?d.customerName:d.supplierName,type:'standard',items:d.items.map(i=>({...i,discount:'discount' in i?Number(i.discount||0):0,tax:'tax' in i?Number(i.tax||0):0})),subtotal:d.subtotal,discountTotal:purchase?Number(d.overallDiscountAmount||0):0,taxRate:d.taxRate,taxAmount:d.taxAmount,totalAmount:d.totalAmount,paidAmount:paid,remainingAmount:remaining,paymentMethod:method,status:remaining<=0?'paid':paid>0?'partial':'unpaid',workflowStatus:'new',currency:d.currency,currencySymbol:d.currencySymbol,exchangeRate:d.exchangeRate,branchId:d.branchId,notes:d.notes};
 });
}
