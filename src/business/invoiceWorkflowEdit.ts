import type {Invoice,InvoiceStatusLog} from '../types';

/**
 * Metadata-only invoice edit, called ONLY through the single business command
 * center. No warehouse movement, journal, customer balance or payment write.
 *
 * Financial edits of posted invoices go through the existing PostgreSQL
 * revision endpoint. An unposted invoice becoming ready/delivered needs its
 * own atomic posting workflow and MUST NOT be posted inside a React callback.
 */
const allowed=new Set([
  'workflowStatus','notes','representative','customerName','customCustomerText',
  'userName','paymentNotes',
  'printStartedAt','printStartedBy','printFinishedAt','printFinishedBy',
  'deliveredAt','deliveredBy','isWorkshopVisible'
]);

export type InvoiceWorkflowActor=Readonly<{
  userId?:string;
  userName?:string;
  notes?:string;
}>;

export function buildCentralInvoiceWorkflowEdit(
  original:Invoice,
  updates:Partial<Invoice>,
  actor:InvoiceWorkflowActor,
  now:Date,
  historyId:string,
  allowInitialPosting=false
):Invoice{
  if(!original?.id||!original.invoiceNumber||
     !original.invoiceNumber.startsWith('INV-')&&
     !original.invoiceNumber.startsWith('QUO-'))
    throw new Error('INVOICE_NOT_CONFIRMED_FOR_METADATA_UPDATE');
  if(!updates||typeof updates!=='object'||Array.isArray(updates))
    throw new Error('INVOICE_WORKFLOW_PATCH_INVALID');
  const patchKeys=Object.keys(updates);
  if(!patchKeys.length)return original;
  if(patchKeys.some(key=>!allowed.has(key)))
    throw new Error('INVOICE_FINANCIAL_UPDATE_REQUIRES_CENTRAL_REVISION');
  if(updates.workflowStatus &&
     (original.workflowStatus==='quotation')!==(updates.workflowStatus==='quotation'))
    throw new Error('INVOICE_QUOTATION_CONVERSION_REQUIRES_SEPARATE_POSTING');
  if(!original.isAccountingPosted &&
     ['ready','delivered'].includes(String(updates.workflowStatus||'')) &&
     original.workflowStatus!==updates.workflowStatus && !allowInitialPosting)
    throw new Error('INVOICE_ATOMIC_POSTING_REQUIRED_FOR_WORKFLOW_TRANSITION');

  let updated:Invoice={...original,...updates};
  if(updates.workflowStatus&&
     (updates.workflowStatus!==original.workflowStatus||Boolean(actor.notes?.trim()))){
    const fmt=now.toLocaleTimeString('ar-EG',{
      hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:true
    });
    const newStatus:InvoiceStatusLog={
      id:historyId,
      userName:actor.userName||'المستخدم',
      userId:actor.userId,
      date:now.toISOString().slice(0,10),
      time:fmt,
      previousStatus:original.workflowStatus||'new',
      newStatus:updates.workflowStatus,
      notes:actor.notes||'',
      createdAt:now.toISOString()
    };
    updated={
      ...updated,
      statusHistory:[...(original.statusHistory||[]),newStatus]
    };
    // "delivered" is a workflow state, not a payment-status mutation.
    // Preserve invoice.status, which is financially protected on the server.
    if(updates.workflowStatus==='delivered'){
      updated.deliveredAt=updated.deliveredAt||now.toISOString();
      updated.deliveredBy=updated.deliveredBy||actor.userName||'المستخدم';
    }
  }
  // Keep the immutable business identity, accounting and serial fields,
  // irrespective of what a malformed UI might have included.
  return {...updated,
    id:original.id,invoiceNumber:original.invoiceNumber,
    isAccountingPosted:original.isAccountingPosted,
    isOfficial:original.isOfficial,
    postedAt:original.postedAt,
    createdAt:original.createdAt,
    totalAmount:original.totalAmount,
    items:original.items,
    paidAmount:original.paidAmount,
    remainingAmount:original.remainingAmount
  };
}
