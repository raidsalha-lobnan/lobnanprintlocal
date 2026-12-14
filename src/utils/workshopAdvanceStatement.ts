import type {Invoice,PaymentVoucher,PrintJobOrder} from '../types';

/**
 * Label an already-posted workshop advance on the shared customer statement.
 * It must NEVER create a new movement, alter AR, or infer that a receipt has
 * been allocated from a matching description/amount alone.
 *
 * A posted advance is a single receipt even after it is allocated to an
 * invoice. Invoice receiptVoucherTotalBase already removes that amount from
 * the invoice's synthetic immediate-payment row.
 */
export function workshopAdvanceStatementInfo(
 voucher:PaymentVoucher,
 orders:readonly PrintJobOrder[],
 invoices:readonly Invoice[]
):{typeLabel:string;description:string}|null{
 if(voucher.type!=='receipt'||voucher.workshopAdvanceVersion!==1||
    typeof voucher.workshopOrderId!=='string'||!voucher.workshopOrderId.trim())
   return null;
 const typeLabel='عربون أمر ورشة';
 const order=orders.find(job=>job.id===voucher.workshopOrderId&&
   job.customerId===voucher.partyId);
 if(!order)return {
   typeLabel,
   description:'عربون ورشة مسجل بسند قبض؛ ربط أمر التشغيل يحتاج مراجعة'
 };
 const prefix=`عربون لأمر التشغيل ${order.orderNumber}`;
 const invoiceId=voucher.referenceInvoiceId;
 if(!invoiceId){
   if(order.associatedInvoiceId||voucher.workshopAdvanceAllocationId)
     return {typeLabel,description:prefix+' — تخصيص العربون يحتاج مراجعة'};
   return {typeLabel,description:prefix+' — لم يُخصص لفاتورة بعد'};
 }
 const linked=invoices.find(inv=>inv.id===invoiceId&&
   inv.customerId===voucher.partyId&&
   inv.isAccountingPosted===true&&
   inv.workshopAdvanceVoucherId===voucher.id&&
   order.associatedInvoiceId===inv.id&&
   inv.workshopAdvanceAllocationId===voucher.workshopAdvanceAllocationId&&
   Boolean(voucher.workshopAdvanceAllocationId));
 if(!linked)return {
   typeLabel,description:prefix+' — ارتباط العربون بالفاتورة يحتاج مراجعة'
 };
 return {
   typeLabel,
   description:prefix+' — خُصص للفـاتورة '+linked.invoiceNumber
 };
}
