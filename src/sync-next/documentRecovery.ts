import {buildNewAtomicPosSale} from './atomicPosSaleBuilder';
import {buildAtomicInvoicePosting} from './accountingBundle';
import {isValidVoucherDate} from '../utils/voucherDate';
import {toJsonObject,recordKey,type SyncCommand,type VersionedChange,type JsonObject,type StoredRecord,type AppliedChange} from './types';
import type {InventoryItem,Invoice,Party} from '../types';

export type RecoveryTarget={command:SyncCommand;document:VersionedChange;archiveId?:string;archivedAt?:string;restorable:boolean};
export type RecoveryInspection={record:AppliedChange|null;committed:boolean};
export type RecoveryEdit={date:string;notes:string;paymentNotes?:string;amount?:number;discount?:number;exchangeRate?:number;
 partyId?:string;treasuryId?:string;bankTreasuryId?:string;lines?:{itemId:string;quantity:number;unitPrice:number;discount:number}[];useLocalFinancials?:boolean};
const specialVoucher=(v:JsonObject)=>!!(v.workshopOrderId||v.workshopAdvanceVersion||v.paymentPurpose||v.postingVersion||v.employeeId||
 (v.referenceInvoiceId&&(v.type!=='receipt'||v.relatedDocId||v.relatedDocType))||
 ((v.relatedDocId||v.relatedDocType)&&!(v.type==='payment'&&v.relatedDocType==='purchase_settlement'&&v.relatedDocId&&v.fxLinkedPaymentVersion===1)));
export function recoveryKind(t:RecoveryTarget):'voucher'|'invoice'|'revision'|'administration'|'review' {
 const {command:c,document:d}=t,v=d.value;
 if(!v||v.id!==d.id)return 'review';
 if(c.changes.length===1&&d.entity==='vouchers'&&d.expectedVersion>0&&c.id.startsWith('voucher-admin-')&&
  !c.invoiceRevision&&!c.atomicInvoiceId)return 'administration';
 if(c.changes.length===1&&d.entity==='vouchers'&&d.expectedVersion===0&&c.id.startsWith('receipt-post-')&&
  d.id.startsWith('vch-')&&!specialVoucher(v)&&((v.type==='receipt'&&v.voucherNumber==='AUTO-RECEIPT')||
  (v.type==='payment'&&v.voucherNumber==='AUTO-PAYMENT')))return 'voucher';
 if(d.entity==='invoices'&&v.type==='pos'&&c.invoiceRevision&&c.changes.length===1&&d.expectedVersion>0)return 'revision';
 if(d.entity==='invoices'&&v.type==='pos'&&d.id.startsWith('inv-pos-')&&v.invoiceNumber==='TEMP-'+d.id&&
  d.expectedVersion===0&&c.atomicInvoiceId===d.id&&c.changes.every(x=>['invoices','journalEntries','stockMovements','inventory','parties'].includes(x.entity)&&x.value!==null)&&
  c.changes.filter(x=>x.entity==='invoices').length===1)return 'invoice';
 return 'review';
}
export function recoveryTargets(cmd:SyncCommand,archiveId?:string,archivedAt?:string):RecoveryTarget[]{
 return cmd.changes.filter(d=>['invoices','vouchers'].includes(d.entity)&&!!d.value)
  .map(document=>({command:cmd,document,archiveId,archivedAt,restorable:true}));
}
export function canEditNewInvoice(t:RecoveryTarget){
 const v=t.document.value as unknown as Invoice;
 return recoveryKind(t)==='invoice'&&!v.productionCostBasis&&(!v.counterpartyType||v.counterpartyType==='customer')&&
  !v.subCustomerId&&!v.subCustomerName&&Array.isArray(v.items)&&v.items.length>0;
}
const positive=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>0;
const nonnegative=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
const round=(n:number)=>Math.round((n+Number.EPSILON)*100)/100;
/** Read a versioned treasury from authorized PostgreSQL, never a client balance. */
function recoveryTreasury(rows:StoredRecord[],id:string,currency:string,bankOnly=false){
 const t=rows.find(r=>r.entity==='treasuries'&&r.id===id)?.value;
 if(!t||t.status!=='active'||!/^CASH-\d{4,}$/.test(String(t.accountCode))||
    (t.type==='cash_box')!==(t.accountCode==='CASH-1101')||
    (bankOnly&&t.type==='cash_box')||
    (t.type!=='cash_box'&&t.currency&&t.currency!==currency))
  throw Error('الصندوق غير متاح أو لا يطابق عملة وطريقة الدفع.');
 return t;
}
function routeInvoice(v:Invoice,edit:RecoveryEdit,rows:StoredRecord[]):Invoice{
 if(!edit.bankTreasuryId)return v;
 if(String(v.paymentMethod)==='cheque'||!(Number(v.bankPaidAmount||0)>0||['bank_transfer','card','electronic','e_wallet','pos'].includes(v.paymentMethod)))
  throw Error('لا توجد دفعة بنكية قابلة لتصحيح الصندوق.');
 const t=recoveryTreasury(rows,edit.bankTreasuryId,v.bankCurrency||v.currency||'ILS',true);
 return {...v,bankTreasuryCode:String(t.accountCode),...(v.treasuryAccountCode&&v.treasuryAccountCode!=='CASH-1101'?{treasuryAccountCode:String(t.accountCode)}:{})};
}
/** Only canonical domain payloads are editable. No journal or stock snapshot is
 * edited by hand; the existing POS builder recalculates the whole atomic bundle. */
export function prepareDocumentRecovery(t:RecoveryTarget,inspection:RecoveryInspection,edit:RecoveryEdit,rows:StoredRecord[],actor:string):SyncCommand{
 const {command,document:d}=t,old=d.value!;
 if(!actor||command.actorId!==actor||!t.restorable)throw Error('لا يمكن معالجة عملية مستخدم آخر أو عملية سبق استعادتها.');
 if(!isValidVoucherDate(edit.date))throw Error('أدخل تاريخًا صحيحًا للمستند.');
 if(inspection.committed||inspection.record&&!['revision','administration'].includes(recoveryKind(t)))throw Error('المستند موجود على السيرفر؛ لا يمكن إعادة ترحيله. راجع النسخة المعتمدة.');
 const kind=recoveryKind(t);
 let changes:VersionedChange[];
 if(kind==='voucher'){
  if(!positive(edit.amount)||!nonnegative(edit.discount)||!positive(edit.exchangeRate))throw Error('تحقق من المبلغ والخصم وسعر الصرف.');
  if(old.currency==='ILS'&&edit.exchangeRate!==1)throw Error('سعر صرف الشيكل يجب أن يكون 1.');
  const v:JsonObject={...old,date:edit.date,description:edit.notes,amount:edit.amount!,discountAmount:edit.discount!,
   exchangeRate:edit.exchangeRate!,baseAmount:round(edit.amount!*edit.exchangeRate!),baseDiscountAmount:round(edit.discount!*edit.exchangeRate!)};
  if(edit.partyId&&edit.partyId!==old.partyId){
   if(old.referenceInvoiceId||old.relatedDocId||old.subCustomerId||old.subCustomerName)throw Error('السند المرتبط بزبون فرعي يحتاج مراجعة خاصة.');
   const party=rows.find(r=>r.entity==='parties'&&r.id===edit.partyId)?.value;
   if(!party||party.isSubCustomer||!(party.type===old.partyType||party.type==='both'))throw Error('الطرف غير متاح أو نوع الحساب غير مطابق.');
   v.partyId=edit.partyId;v.partyName=party.name;
  }
  if(edit.treasuryId){
   if(old.paymentMethod==='cheque'||old.chequeNumber)throw Error('الشيك يحتاج مساره المحاسبي الخاص.');
   const t=recoveryTreasury(rows,edit.treasuryId,String(old.currency||'ILS'));
   v.treasuryAccountCode=t.accountCode;
   v.paymentMethod=t.type==='cash_box'?'cash':t.type==='digital_wallet'?'e_wallet':'bank_transfer';
  }
  changes=[{...d,value:toJsonObject(v)}];
 }else if(kind==='invoice'){
  if(!canEditNewInvoice(t)){
   if(edit.date!==old.date||edit.notes!==String(old.notes||'')||edit.lines||edit.bankTreasuryId||edit.partyId!==undefined&&edit.partyId!==old.customerId)
    throw Error('هذه الفاتورة تحتوي على ارتباطات خاصة؛ يمكن إعادة إرسال الحزمة الأصلية فقط.');
   changes=command.changes;
  }else{
   const inv=routeInvoice(old as unknown as Invoice,edit,rows);
   const customer=edit.partyId||inv.customerId;
   const byKey=new Map(rows.filter(r=>r.value).map(r=>[recordKey(r.entity,r.id),r]));
   const party=byKey.get(recordKey('parties',customer))?.value as unknown as Party|undefined;
   if(!party||party.isSubCustomer||!['customer','both'].includes(party.type))throw Error('الزبون غير متاح في النسخة المعتمدة.');
   if(!edit.lines||edit.lines.length!==inv.items.length)throw Error('تعذر التحقق من أصناف الفاتورة.');
   const items=inv.items.map((line,i)=>{
    const e=edit.lines![i],item=byKey.get(recordKey('inventory',line.itemId))?.value as unknown as InventoryItem|undefined;
    if(!item||e.itemId!==line.itemId||!positive(e.quantity)||!nonnegative(e.unitPrice)||!nonnegative(e.discount))
      throw Error('تحقق من الصنف والكمية والسعر والخصم.');
    if(line.hasDimensions&&e.quantity!==line.quantity)throw Error('الكمية المرتبطة بالمقاسات لا تعدّل من هذا المحرر.');
    return {...line,...e,item};
   });
   const views=(entity:string)=>rows.filter(r=>r.entity===entity&&r.value).map(r=>({id:r.id,value:r.value,version:r.version,pending:false}));
   const overallDiscount=round(Number(inv.discountTotal||0)-inv.items.reduce((s,l)=>s+Number(l.discount||0),0));
   const {posting}=buildNewAtomicPosSale({
    invoiceId:d.id,commandId:command.id,createdAt:inv.createdAt,items,customerId:customer,customerName:party.name,
    paymentMethod:inv.paymentMethod,notes:edit.notes,vatRate:inv.taxRate||0,
    inventory:views('inventory'),parties:views('parties'),options:{
     ...inv,date:edit.date,counterpartyId:customer,overallDiscount,
    }
   });
   changes=buildAtomicInvoicePosting(posting).map(c=>({...c,value:toJsonObject(c.value!),
    expectedVersion:byKey.get(recordKey(c.entity,c.id))?.version||0}));
   if(changes[0].id!==d.id||changes[0].expectedVersion!==0)throw Error('تعذر إثبات هوية الفاتورة.');
  }
 }else if(kind==='administration'){
  const row=inspection.record;
  if(!row?.value||row.id!==d.id||row.entity!=='vouchers'||row.version<d.expectedVersion||
     edit.date!==row.value.date||edit.amount!==undefined||edit.discount!==undefined||edit.exchangeRate!==undefined||
     edit.partyId!==undefined||edit.treasuryId||edit.bankTreasuryId||edit.lines)
   throw Error('التعديل الإداري لا يسمح بتغيير أي بيانات مالية.');
  const v={...row.value,description:edit.notes.trim(),...(edit.paymentNotes!==undefined?{paymentNotes:edit.paymentNotes.trim()}:{})};
  if(v.description.length>1000||String(v.paymentNotes||'').length>1000)throw Error('الملاحظة طويلة جدًا.');
  changes=[{...d,value:v,expectedVersion:row.version}];
 }else if(kind==='revision'){
  const row=inspection.record;
  if(!row?.value||row.id!==d.id||row.entity!=='invoices'||row.version<d.expectedVersion)throw Error('النسخة المعتمدة غير متاحة.');
  // The operator explicitly picks a coherent financial proposal, never a mix
  // of line totals and payment fields from different versions. The SQL
  // financial revision engine validates and generates ONLY the delta.
  const chosen=routeInvoice((edit.useLocalFinancials?old:row.value) as unknown as Invoice,edit,rows);
  const v={...chosen,id:d.id,invoiceNumber:row.value.invoiceNumber,date:edit.date,notes:edit.notes};
  changes=[{...d,expectedVersion:row.version,value:toJsonObject(v as unknown as JsonObject)}];
 }else throw Error('المستند يحتاج مسار التعديل المحاسبي الخاص به؛ لم يتم تغييره.');
 const {settlementDateCorrection,baseRecords,autoRecoveryAttempts,autoRecoveryOriginalError,error,...stable}=command;
 return {...stable,changes,documentRecovery:{original:command.documentRecovery?.original||d},
  attempts:0,retryAt:0,status:'pending'};
}
export function recoveryCatalogKeys(t:RecoveryTarget,edit:RecoveryEdit){
 const treasuryKeys=edit.treasuryId||edit.bankTreasuryId?[{entity:'treasuries' as const,id:(edit.treasuryId||edit.bankTreasuryId)!,version:1}]:[];
 if(recoveryKind(t)==='voucher')return [...treasuryKeys,...(edit.partyId&&edit.partyId!==t.document.value?.partyId?[{entity:'parties' as const,id:edit.partyId,version:1}]:[])];
 if(!canEditNewInvoice(t))return treasuryKeys;
 const v=t.document.value as unknown as Invoice;
 return [...new Map([...treasuryKeys,{entity:'parties' as const,id:edit.partyId||v.customerId,version:1},
  ...v.items.map(l=>({entity:'inventory' as const,id:l.itemId,version:1}))].map(k=>[recordKey(k.entity,k.id),k])).values()];
}
export function assertRecoveryDependencies(t:RecoveryTarget,others:SyncCommand[]){
 const d=t.document;
 const refers=(c:VersionedChange)=>c.entity===d.entity&&c.id===d.id||
  !!c.value&&['referenceId','voucherId','sourceInvoiceId','invoiceId','referenceInvoiceId','relatedDocId'].some(k=>c.value![k]===d.id);
 if(others.some(c=>c.id!==t.command.id&&c.changes.some(refers)))
  throw Error('توجد عملية أخرى مرتبطة بهذا المستند. عالج العمليات المرتبطة أولًا.');
}
