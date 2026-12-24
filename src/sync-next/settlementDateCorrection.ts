import type {SyncCommand} from './types';
import {queuedSettlement} from './queuedSettlement';
import {isValidVoucherDate,INVALID_VOUCHER_DATE_MESSAGE} from '../utils/voucherDate';

/** Only new, standalone, unnumbered vouchers with an explicit date rejection.
 * A rejected request is not an official document; no linked settlement or
 * previously posted voucher may be changed by this workflow. */
export function rejectedSettlementWithInvalidDate(cmd:SyncCommand){
  const v=queuedSettlement(cmd);
  if(!v||cmd.status!=='rejected'||cmd.settlementDateCorrection||cmd.atomicInvoiceId||cmd.invoiceRevision||
     !cmd.actorId||v.id!==cmd.changes[0].id||
     !/^vch-[\w-]+$/.test(cmd.changes[0].id)||
     !/^receipt-post-[\w-]+$/.test(cmd.id)||
     (v.type==='receipt'?v.voucherNumber!=='AUTO-RECEIPT':
      v.type!=='payment'||v.voucherNumber!=='AUTO-PAYMENT')||
     v.referenceInvoiceId||v.relatedDocId||v.relatedDocType||v.workshopOrderId||
     v.workshopAdvanceVersion||v.paymentPurpose||v.postingVersion||
     (v.date!=null&&typeof v.date!=='string')||isValidVoucherDate(v.date))return null;
  const allowed=v.type==='receipt'?['RECEIPT_DATE_OR_SERIAL_INVALID']:
    ['PAYMENT_DATE_INVALID','CUSTOMER_PAYMENT_DATE_INVALID','CUSTOMER_PAYMENT_INVALID'];
  if(!allowed.includes(String(cmd.error||'').split(/[:\s]/)[0]))return null;
  return v;
}
export function prepareSettlementDateCorrection(cmd:SyncCommand,date:string,actorId:string):SyncCommand {
  const voucher=rejectedSettlementWithInvalidDate(cmd);
  if(!voucher||!actorId||cmd.actorId!==actorId)
    throw Error('يجب أن يكون السند المرفوض بسبب التاريخ وأن يخص الحساب الحالي.');
  if(!isValidVoucherDate(date))throw Error(INVALID_VOUCHER_DATE_MESSAGE);
  // Reuse both identities. The repair endpoint checks the old command's
  // server receipt and all related effects under the workspace commit lock.
  // The original payload remains in a separate durable local audit entry.
  return {...cmd,changes:[{...cmd.changes[0],value:{...voucher,date}}],
    settlementDateCorrection:{originalDate:typeof voucher.date==='string'?voucher.date:null},
    status:'pending',attempts:0,retryAt:0,error:undefined};
}
