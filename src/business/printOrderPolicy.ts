import type {PrintJobOrder} from '../types';

type NewPrintOrder=Omit<PrintJobOrder,'id'|'orderNumber'|'createdAt'>;
const finite=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
const financial=['totalPrice','depositPaid','remainingBalance','unitCost'] as const;

/** The standalone workshop ticket is a non-financial document. New orders
 * with deposits, sales totals, invoices or debtor balances must be posted by
 * a trusted atomic financial endpoint, never independent React callbacks.
 */
export function verifyNonFinancialPrintOrder(order:NewPrintOrder|PrintJobOrder):void{
  for(const field of financial){
    if(!finite(order[field])||order[field]!==0)
      throw new Error('PRINT_ORDER_FINANCIAL_POSTING_REQUIRES_ATOMIC_SERVER');
  }
  if(order.associatedInvoiceId)
    throw new Error('PRINT_ORDER_INVOICE_LINK_REQUIRES_VERIFIED_WORKFLOW');
  if(!order.customerName?.trim()||!order.customerId?.trim()||
     !Array.isArray(order.items)||order.items.length===0||
     !order.items.every(x=>x?.itemId&&x.itemName?.trim()))
    throw new Error('PRINT_ORDER_METADATA_INVALID');
}
/** No mutable money or linked invoice status may slip through a metadata edit.
 * This contract protects older records containing financial values, too.
 * Editing price/deposit in a workshop note must never create a journal.
 */
export function verifyPrintOrderMetadataPatch(
 original:PrintJobOrder,updates:Partial<PrintJobOrder>
):void{
 if(!original?.id||!original.orderNumber||!updates||
    typeof updates!=='object'||Array.isArray(updates))
  throw new Error('PRINT_ORDER_METADATA_BASELINE_REQUIRED');
 if('id' in updates&&updates.id!==original.id||
    'orderNumber' in updates&&updates.orderNumber!==original.orderNumber||
    'createdAt' in updates&&updates.createdAt!==original.createdAt||
    'customerId' in updates&&updates.customerId!==original.customerId)
  throw new Error('PRINT_ORDER_IDENTITY_IMMUTABLE');
 for(const field of financial){
  if(field in updates && updates[field]!==original[field])
    throw new Error('PRINT_ORDER_FINANCIAL_EDIT_REQUIRES_ATOMIC_SERVER');
 }
 if('associatedInvoiceId' in updates &&
    updates.associatedInvoiceId!==original.associatedInvoiceId)
  throw new Error('PRINT_ORDER_INVOICE_LINK_REQUIRES_VERIFIED_WORKFLOW');
 if(original.associatedInvoiceId&&updates.status&&updates.status!==original.status)
  throw new Error('PRINT_ORDER_LINKED_INVOICE_STATUS_REQUIRES_INVOICE_WORKFLOW');
}
