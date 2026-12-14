import {InputError} from './sync-domain.mjs';
const fail=(code,status=409)=>{throw new InputError(code,status)};
const money=['totalPrice','depositPaid','remainingBalance','unitCost'];
const zero=v=>typeof v==='number'&&Number.isFinite(v)&&v===0;
/**
 * A workshop-only ticket can contain tasks, images and production status,
 * but it NEVER independently posts an invoice, customer receivable, revenue,
 * deposit or treasury entry. Monetary orders must use one trusted server
 * accounting workflow (not this generic sync path).
 *
 * This guard applies even if an old client writes directly to /push.
 */
export function assertPrintOrderAccountingIsolation(previous,next,id,{allowInvoiceLink=null}={}){
 if(previous===null||previous===undefined){
   if(!next ||next.id!==id||typeof next.customerId!=='string'||
      !next.customerId.trim()||typeof next.customerName!=='string'||
      !next.customerName.trim()||typeof next.orderNumber!=='string'||
      !(/^JOB-[0-9]{4}-[0-9]{4,12}$/.test(next.orderNumber)||
        next.orderNumber==='TEMP-JOB-'+id)||
      !Array.isArray(next.items)||!next.items.length||
      !next.items.every(item=>item&&typeof item.itemId==='string'&&
        item.itemId.trim()&&typeof item.itemName==='string'&&
        item.itemName.trim()))
     fail('PRINT_ORDER_NEW_METADATA_INVALID',422);
   if(money.some(field=>!zero(next[field]))||next.associatedInvoiceId)
     fail('PRINT_ORDER_FINANCIAL_POSTING_REQUIRES_ATOMIC_SERVER',409);
   return;
 }
 if(next===null){
   if(money.some(field=>!zero(previous[field]))||previous.associatedInvoiceId)
     fail('PRINT_ORDER_FINANCIAL_DELETE_REQUIRES_LEDGER_REVERSAL');
   return;
 }
 if(next.id!==id||next.id!==previous.id||
    next.orderNumber!==previous.orderNumber||
    next.createdAt!==previous.createdAt||
    next.customerId!==previous.customerId)
   fail('PRINT_ORDER_IDENTITY_IMMUTABLE');
 if(next.isOfficial!==previous.isOfficial||
    next.tempOrderNumber!==previous.tempOrderNumber)
   fail('PRINT_ORDER_SERVER_SERIAL_FIELDS_IMMUTABLE');
 const linkChanged=(next.associatedInvoiceId||'')!==
    (previous.associatedInvoiceId||'');
 const verifiedLink=!!allowInvoiceLink&&
   !previous.associatedInvoiceId&&
   next.associatedInvoiceId===allowInvoiceLink.invoiceId&&
   next.workshopAdvanceAllocationId===allowInvoiceLink.commandId;
 if(money.some(field=>next[field]!==previous[field])||
    (linkChanged&&!verifiedLink))
   fail('PRINT_ORDER_FINANCIAL_UPDATE_REQUIRES_ATOMIC_SERVER');
 if(previous.associatedInvoiceId&&next.status!==previous.status)
   fail('PRINT_ORDER_LINKED_STATUS_REQUIRES_INVOICE_WORKFLOW');
}
