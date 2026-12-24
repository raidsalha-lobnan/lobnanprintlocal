import type {SyncCommand} from './types';
import {queuedSettlement,matchesPendingSettlement} from './queuedSettlement';
import {isValidVoucherDate,INVALID_VOUCHER_DATE_MESSAGE} from '../utils/voucherDate';

/** Only new, standalone, unnumbered vouchers with an explicit date rejection.
 * A rejected request is not an official document; no linked settlement or
 * previously posted voucher may be changed by this workflow. */
export function rejectedSettlementWithInvalidDate(cmd:SyncCommand){
  const v=queuedSettlement(cmd);
  if(!v||cmd.status!=='rejected'||cmd.settlementDateCorrection||cmd.atomicInvoiceId||cmd.invoiceRevision||
     v.id!==cmd.changes[0].id||
     !/^vch-[\w-]+$/.test(cmd.changes[0].id)||
     !/^receipt-post-[\w-]+$/.test(cmd.id)||
     (v.type==='receipt'?v.voucherNumber!=='AUTO-RECEIPT':
      v.type!=='payment'||v.voucherNumber!=='AUTO-PAYMENT')||
     v.referenceInvoiceId||v.relatedDocId||v.relatedDocType||v.workshopOrderId||
     v.workshopAdvanceVersion||v.paymentPurpose||v.postingVersion||
     (v.date!=null&&typeof v.date!=='string')||isValidVoucherDate(v.date))return null;
  const allowed=v.type==='receipt'?['RECEIPT_DATE_OR_SERIAL_INVALID']:
    ['PAYMENT_DATE_INVALID','CUSTOMER_PAYMENT_DATE_INVALID','CUSTOMER_PAYMENT_INVALID'];
  // The production coordinator stores String(PermanentSyncError), not
  // just error.message. Accept only the exact leading backend code after
  // the known JS error wrapper; never a code mentioned in unrelated detail.
  const code=String(cmd.error||'').trim().replace(/^(?:PermanentSyncError|Error):\s*/,'').split(/[:\s]/)[0];
  if(!allowed.includes(code))return null;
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

/** An archived request is never a general replay permission. Check active and
 * archived dependencies before restoring even one standalone voucher. */
export function assertNoSettlementCorrectionDependencies(commands:readonly SyncCommand[],original:SyncCommand,corrected:SyncCommand){
  const id=original.changes[0].id;
  const effectIds=new Set(['je-receipt-'+id,'je-payment-'+id,'tx-receipt-'+id,'tx-payment-'+id]);
  for(const other of commands){
    if(other.id===original.id){
      if(JSON.stringify(other)!==JSON.stringify(original))
        throw Error('توجد نسخة أخرى مختلفة من العملية الأصلية. يلزم مراجعتها قبل التصحيح.');
      continue;
    }
    if(other.changes.some(c=>c.entity==='vouchers'&&c.id===id||
      effectIds.has(c.id)||c.value?.referenceId===id||c.value?.voucherId===id||
      (c.entity==='treasuries'&&Array.isArray(c.value?.transactions)&&
       c.value.transactions.some((tx:any)=>tx?.referenceId===id||tx?.voucherId===id||effectIds.has(tx?.id))))||
      matchesPendingSettlement(other,original.changes[0].value!)||
      matchesPendingSettlement(other,corrected.changes[0].value!))
      throw Error('توجد عملية أخرى مرتبطة بهذا السند أو مطابقة له. يلزم مراجعتها قبل التصحيح.');
  }
}
