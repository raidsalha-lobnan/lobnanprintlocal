import type {AppliedChange,JsonObject,SyncCommand} from './types';
import {canonicalJson} from './settingsPatch';
import type {PaymentVoucher} from '../types';
import {isInvoicePaymentEvidence} from '../utils/invoicePaymentEvidence';

/** Intent only: a queued request never changes the displayed voucher or
 * creates a local journal/treasury/party write. */
export type VoucherAmendmentPatch=Partial<Pick<PaymentVoucher,'amount'|'discountAmount'|'date'|'partyId'|'partyType'|'treasuryAccountCode'|'description'|'paymentNotes'|'transferReference'|'currency'|'exchangeRate'>>&{chequeCorrectionReference?:string};
const keys=new Set(['amount','discountAmount','date','partyId','partyType','treasuryAccountCode','description','paymentNotes','transferReference','currency','exchangeRate','chequeCorrectionReference']);
export function validVoucherAmendmentPatch(p:unknown):p is VoucherAmendmentPatch{
 return !!p&&typeof p==='object'&&!Array.isArray(p)&&Object.keys(p).length>0&&Object.entries(p).every(([k,v])=>keys.has(k)&&
  (['amount','discountAmount','exchangeRate'].includes(k)?typeof v==='number'&&Number.isFinite(v):typeof v==='string'&&v.length<=1000));
}
export function isVoucherAmendmentIntent(cmd:Pick<SyncCommand,'id'|'changes'>):boolean{
 return cmd.id.startsWith('vam-')||cmd.changes.some(c=>c.entity==='vouchers'&&c.value?._voucherAmendmentIntentV1!==undefined);
}
export function voucherAmendmentRequest(cmd:SyncCommand){
 const c=cmd.changes[0],patch=c?.value?._voucherAmendmentIntentV1;
 if(!/^vam-[a-zA-Z0-9-]{1,100}$/.test(cmd.id)||cmd.changes.length!==1||c.entity!=='vouchers'||c.value?.id!==c.id||
  !Number.isSafeInteger(c.expectedVersion)||c.expectedVersion<1||!validVoucherAmendmentPatch(patch))return null;
 return {voucherId:c.id,expectedVersion:c.expectedVersion,commandId:cmd.id,patch};
}
/** Staging-only until all accounting domains and period policy are proven. */
export function voucherAmendmentUiEnabled():boolean{
 return import.meta.env?.VITE_ENABLE_VOUCHER_AMENDMENTS==='1';
}
export function linkedVoucherAmendmentDocument(v:PaymentVoucher):{entity:'invoices'|'purchases';id:string}|null{
 if(v.type==='receipt'&&v.referenceInvoiceId&&!v.relatedDocId&&!v.relatedDocType)return {entity:'invoices',id:v.referenceInvoiceId};
 if(v.type==='payment'&&v.partyType==='supplier'&&v.relatedDocType==='purchase_settlement'&&v.relatedDocId&&!v.referenceInvoiceId)return {entity:'purchases',id:v.relatedDocId};
 return null;
}
export function supportsStandaloneVoucherAmendment(v:PaymentVoucher):boolean{
 const raw=v as unknown as Record<string,unknown>,currency=v.currency||'ILS',rate=Number(v.exchangeRate??1),
  linked=linkedVoucherAmendmentDocument(v),cheque=v.paymentMethod==='cheque';
 const chequeProof=!cheque||!!v.chequeNumber?.trim()&&!!v.chequeBank?.trim()&&!!v.chequeDueDate&&
  v.chequeDueDate<=v.date&&!!(v.transferReference||v.receiptNumber||v.paymentNotes)?.trim();
 return (v.type==='receipt'?/^RCT-[0-9-]+$/:/^PAY-[0-9-]+$/).test(v.voucherNumber||'')&&v.status!=='reversed'&&
  /^[A-Z]{3}$/.test(currency)&&Number.isFinite(rate)&&rate>0&&(currency!=='ILS'||rate===1)&&
  (v.partyType!=='customer'||v.type!=='payment'||currency==='ILS')&&
  ['cash','bank_transfer','e_wallet','card','pos','electronic','cheque'].includes(v.paymentMethod)&&/^CASH-\d{4,}$/.test(v.treasuryAccountCode||'')&&
  chequeProof&&(!v.chequeNumber||cheque)&&
  !['pt-cust-1','pt-cash-supplier'].includes(v.partyId)&&!isInvoicePaymentEvidence(v)&&
  (!(v.relatedDocId||v.relatedDocType||v.referenceInvoiceId)||!!linked)&&
  !['workshopOrderId','workshopAdvanceVersion','employeeId','employeePostingVersion','expensePostingVersion','expensePaymentOrigin','paymentPurpose','reversalCommandId','reversedAt','subCustomerId','subCustomerName'].some(k=>Boolean(raw[k]))&&
  (v.type==='receipt'?(v.partyType??'customer')==='customer':['customer','supplier'].includes(v.partyType||''));
}
/** Check exact immutable request history, not matching amounts or dates alone. */
export async function completeVoucherAmendmentReceipt(cmd:SyncCommand,changes:AppliedChange[]){
 const request=voucherAmendmentRequest(cmd);
 if(!request||!Array.isArray(changes))return false;
 const r=changes.find(c=>c.entity==='vouchers'&&c.id===request.voucherId);
 if(!r?.value||r.version!==request.expectedVersion+1||r.value.id!==request.voucherId||
  r.value.voucherNumber!==cmd.changes[0].value?.voucherNumber||r.value._voucherAmendmentIntentV1!==undefined)return false;
 const history=r.value.voucherRevisionHistory;
 const last=Array.isArray(history)?history.at(-1):null;
 if(!last||typeof last!=='object'||Array.isArray(last)||last.commandId!==request.commandId||last.expectedVersion!==request.expectedVersion)return false;
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(canonicalJson(request)));
 const hash=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
 const linked=linkedVoucherAmendmentDocument(cmd.changes[0].value as unknown as PaymentVoucher);
 if(linked&&!changes.some(c=>c.entity===linked.entity&&c.id===linked.id&&!!c.value&&c.version>1))return false;
 return last.requestFingerprint===hash&&changes.some(c=>c.entity==='journalEntries'&&c.id==='je-vam-post-'+cmd.id&&c.value?.referenceId===r.id)&&
  changes.some(c=>c.entity==='treasuries'&&Array.isArray(c.value?.transactions)&&c.value.transactions.some(t=>!!t&&typeof t==='object'&&!Array.isArray(t)&&t.id==='tx-vam-post-'+cmd.id&&t.referenceId===r.id));
}
