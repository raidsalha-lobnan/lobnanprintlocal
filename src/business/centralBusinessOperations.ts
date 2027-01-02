import {supportsStandaloneVoucherAmendment,validVoucherAmendmentPatch,voucherAmendmentUiEnabled,type VoucherAmendmentPatch} from '../sync-next/voucherAmendmentIntent';
import {canonicalJson} from '../sync-next/settingsPatch';
import {applyVoucherAdministrativePatch,receiptAdministrativePatch,type VoucherAdministrativePatch} from '../utils/voucherAdministration';
import type {LocalHttpSyncTransport} from '../sync-next/httpTransport';
import type {SyncCommand,CommitReceipt,StoredRecord,RecordVersion,ProposedChange,JsonObject,EntityName} from '../sync-next/types';
import type {UnifiedRepository} from '../sync-next/repository';
import {enqueueAtomicInvoicePosting,type AtomicInvoicePosting} from '../sync-next/accountingBundle';
import type {PaymentVoucher,Invoice,PrintJobOrder} from '../types';
import {verifyNonFinancialPrintOrder,verifyPrintOrderMetadataPatch} from './printOrderPolicy';
import {buildReceiptAmendment,type EditableReceipt} from '../utils/receiptAmendment';
import type {BusinessCommandBus} from './businessCommandBus';
import {buildCentralInvoiceWorkflowEdit,type InvoiceWorkflowActor} from './invoiceWorkflowEdit';
import {recordKey} from '../sync-next/types';
import {getCurrentSessionActorId} from '../services/secureAuth';

/**
 * The ONLY operation-facing facade. Reuses the same authenticated HTTP
 * transport, durable repository and coordinator created in dataRuntime.
 *
 * The server still owns monetary/stock postings, receipts and serial numbers.
 * This facade never creates a new HTTP client, sync engine or database.
 *
 * The existing voucher API has historically been online-only. Preserve that
 * exact contract here; no fake 'offline saved' receipt is permitted.
 */
export class CentralBusinessOperations {
  constructor(
    readonly workspaceId:string,
    private readonly remote:Pick<LocalHttpSyncTransport,
      'fetchRecordsById'|'fetchReceiptAmendmentContext'|'push'|'reverseVoucher'> &
      Partial<Pick<LocalHttpSyncTransport,'reviseVoucherTreasury'>>,
    private readonly commandBus:BusinessCommandBus,
    private readonly repository:UnifiedRepository
  ){}

  async fetchAuthoritativeAttachmentReferences(
    refs:readonly RecordVersion[]
  ):Promise<StoredRecord[]>{
    if(!refs.length)return [];
    return this.remote.fetchRecordsById(refs);
  }

  /**
   * All locally durable financial bundles share the original IndexedDB
   * transaction and SyncCoordinator. A LOCAL command ID is not a cloud ACK.
   */
  /**
   * Compatibility gateway for existing typed domain bundles (stock opening,
   * settings, returns, payroll, expenses, financial opening, transfers, etc).
   * For safety this is an EXACT pass-through to the existing durable queue:
   * same IDs, expected baselines, atomic payload, and coordinator. Domain
   * validation and PostgreSQL authoritative posting stay unchanged.
   */
  /** Single-record compatibility save via the same validated command bus. */
  async queueRecordSave(entity:EntityName,id:string,value:JsonObject):Promise<string>{
    const saved=await this.commandBus.execute({
      type:'record.save',entity,id,value
    });
    return saved.localCommandId;
  }

  /** Standalone workshop jobs have no deposit, journal, treasury or debtor
   * effect. The same durable outbox is used exactly once; acknowledgement
   * remains separate from successful local storage. */
  async queueStandalonePrintOrder(order:PrintJobOrder):Promise<string>{
    verifyNonFinancialPrintOrder(order);
    if(!order.id||!order.orderNumber||
       !/^job-[a-zA-Z0-9-]{10,}$/.test(order.id))
      throw new Error('PRINT_ORDER_IDENTITY_INVALID');
    return this.queueRecordSave('printOrders',order.id,order as unknown as JsonObject);
  }

  async queueStandalonePrintOrderDelete(order:PrintJobOrder):Promise<string>{
    verifyNonFinancialPrintOrder(order);
    const saved=await this.commandBus.execute({
      type:'record.delete',entity:'printOrders',id:order.id
    });
    return saved.localCommandId;
  }

  /** Metadata-only update; a linked invoice's workflow stays controlled
   * by its own accounting command, never a React setState callback. */
  async queuePrintOrderMetadata(
    id:string,patch:Partial<PrintJobOrder>
  ):Promise<string>{
    const current=(await this.repository.getVisibleByIds([{
      entity:'printOrders',id
    }]))[recordKey('printOrders',id)];
    if(!current?.value)throw new Error('PRINT_ORDER_BASELINE_NOT_FOUND');
    verifyPrintOrderMetadataPatch(
      current.value as unknown as PrintJobOrder,patch);
    const saved=await this.commandBus.execute({
      type:'record.save',entity:'printOrders',id,
      value:patch as unknown as JsonObject,merge:true
    });
    return saved.localCommandId;
  }

  async queueDurableChanges(
    changes:ProposedChange[],commandId?:string,atomicInvoiceId?:string,
    expectedValues?:ReadonlyMap<string,JsonObject|null>
  ):Promise<string>{
    return this.repository.commit(changes,commandId,atomicInvoiceId,expectedValues);
  }

  async queueAtomicPosSale(posting:AtomicInvoicePosting):Promise<string>{
    return enqueueAtomicInvoicePosting(this.repository,posting);
  }

  async queueAtomicPurchase(
    changes:ProposedChange[],commandId:string,
    expectedValues:ReadonlyMap<string,JsonObject|null>
  ):Promise<string>{
    if(!commandId.startsWith('purchase-')||!changes.some(change=>
      change.entity==='purchases'&&change.value))
      throw new Error('CENTRAL_PURCHASE_BUNDLE_INVALID');
    return this.repository.commit(changes,commandId,undefined,expectedValues);
  }

  async queuePostedInvoiceRevision(
    invoiceId:string,expectedVersion:number,proposed:Invoice
  ):Promise<string>{
    if(!invoiceId||proposed?.id!==invoiceId||
       !Number.isSafeInteger(expectedVersion)||expectedVersion<1)
      throw new Error('CENTRAL_INVOICE_REVISION_IDENTITY_INVALID');
    // LocalSyncDb.enqueue locks the confirmed invoice row, verifies its
    // exact version AND refuses any pending edit inside the SAME durable
    // IndexedDB transaction. A separate pre-read here would increase local
    // I/O and could be stale before the final enqueue.
    const local=this.repository.getLocalDb();
    const command=await local.enqueue([{
      entity:'invoices',id:invoiceId,
      value:proposed as unknown as JsonObject
    }],crypto.randomUUID(),undefined,expectedVersion);
    this.repository.requestSync();
    return command.id;
  }

  async postVoucherAtomic(command:SyncCommand):Promise<CommitReceipt>{
    if(!command||command.workspaceId!==this.workspaceId||
       command.changes?.length!==1||
       command.changes[0].entity!=='vouchers'||
       command.changes[0].expectedVersion!==0||
       !['receipt','payment'].includes(String(command.changes[0].value?.type)))
      throw new Error('CENTRAL_VOUCHER_ATOMIC_COMMAND_INVALID');
    // The same immutable command ID is sent to the existing server. No
    // client-side journal, cash, party or serial allocation occurs here.
    return this.remote.push(command);
  }

  async queueVoucherAmendment(baseline:PaymentVoucher,patch:VoucherAmendmentPatch):Promise<string>{
    if(!voucherAmendmentUiEnabled()||!supportsStandaloneVoucherAmendment(baseline)||!validVoucherAmendmentPatch(patch))
      throw Error('هذا السند يحتاج إلى مسار تسوية محاسبي معتمد.');
    const id=baseline.id,key=recordKey('vouchers',id);
    const row=(await this.repository.getVisibleByIds([{entity:'vouchers',id}]))[key];
    if(!row?.value||row.version<1||row.pending||canonicalJson(row.value)!==canonicalJson(baseline))
      throw Error('السند غير متاح أو تغير أو له تعديل معلق؛ راجع مركز المعالجة وأعد فتحه.');
    return this.repository.commit([{entity:'vouchers',id,value:{...row.value,_voucherAmendmentIntentV1:patch} as JsonObject}],
      'vam-'+crypto.randomUUID(),undefined,new Map([[key,row.value]]));
  }

  async queueVoucherAdministration(baseline:PaymentVoucher,patch:VoucherAdministrativePatch):Promise<PaymentVoucher>{
    const id=baseline.id,key=recordKey('vouchers',id);
    const current=(await this.repository.getVisibleByIds([{entity:'vouchers',id}]))[key];
    if(!current?.value||current.version<1||current.pending)
      throw Error('السند غير متاح أو له تعديل معلق؛ راجع مركز المعالجة.');
    const old=current.value as unknown as PaymentVoucher;
    // Preserve the exact stored snapshot; refuse edits of a stale form.
    if(canonicalJson(old)!==canonicalJson(baseline))
      throw Error('تغير السند؛ حدث البيانات وأعد فتحه قبل الحفظ.');
    const next=applyVoucherAdministrativePatch(old,patch);
    if(JSON.stringify(next)===JSON.stringify(old))return old;
    await this.repository.commit([{entity:'vouchers',id,value:next as unknown as JsonObject}],
      'voucher-admin-'+crypto.randomUUID(),undefined,new Map([[key,current.value]]));
    return next;
  }

  async amendReceiptAtomic(
    id:string,baseline:PaymentVoucher,updates:EditableReceipt,commandId:string
  ):Promise<CommitReceipt>{
    if(!id||!baseline||baseline.id!==id||baseline.type!=='receipt')
      throw new Error('CENTRAL_RECEIPT_AMENDMENT_IDENTITY_MISMATCH');
    const metadata=receiptAdministrativePatch(baseline,updates);
    if(metadata){
      const rows=await this.remote.fetchRecordsById([{entity:'vouchers',id,version:1}]);
      const row=rows.find(r=>r.entity==='vouchers'&&r.id===id&&r.value);
      if(!row?.value||canonicalJson(row.value)!==canonicalJson(baseline))
        throw Error('تغير السند؛ حدث البيانات وأعد فتحه.');
      const next=applyVoucherAdministrativePatch(row.value as unknown as PaymentVoucher,metadata);
      if(JSON.stringify(next)===JSON.stringify(row.value))return {commandId,changes:[row]};
      const receipt=await this.remote.push({id:commandId,workspaceId:this.workspaceId,
        changes:[{entity:'vouchers',id,expectedVersion:row.version,value:next as unknown as JsonObject}],
        createdAt:Date.now(),attempts:0,retryAt:0,status:'pending'});
      if(receipt.commandId!==commandId||!receipt.changes.some(r=>r.entity==='vouchers'&&r.id===id&&r.version>row.version))
        throw Error('CENTRAL_RECEIPT_AMENDMENT_ACK_INVALID');
      await this.repository.getLocalDb().ack(commandId,receipt.changes);
      this.repository.requestSync();return receipt;
    }
    const snapshot=await this.remote.fetchReceiptAmendmentContext(
      id,updates.partyId,updates.treasuryAccountCode);
    if(snapshot.linkedJournal&&baseline.treasuryAccountCode!==updates.treasuryAccountCode){
      const same=updates.partyId===baseline.partyId&&updates.date===baseline.date&&
        updates.amount===baseline.amount&&updates.currency===(baseline.currency||'ILS')&&
        Number(updates.exchangeRate||1)===Number(baseline.exchangeRate||1)&&
        Number(updates.discountAmount||0)===Number(baseline.discountAmount||0)&&
        updates.description.trim()===(baseline.description||'').trim()&&
        (updates.subCustomerName||'').trim()===(baseline.subCustomerName||'').trim()&&
        (updates.transferReference||'').trim()===(baseline.transferReference||baseline.paymentNotes||'').trim()&&
        updates.paymentMethod!=='cheque';
      if(!same)throw Error('لتصحيح الصندوق في سند معتمد، اترك بقية بيانات السند دون تغيير.');
      return this.reviseVoucherTreasuryAtomic(baseline,updates.treasuryAccountCode,commandId,snapshot.records);
    }
    const command=buildReceiptAmendment(snapshot.records,id,baseline,
      updates,commandId,snapshot.linkedJournal);
    const receipt=await this.remote.push(command);
    if(receipt.commandId!==commandId||
       !Array.isArray(receipt.changes)||
       !receipt.changes.some(row=>row.entity==='vouchers'&&row.id===id&&
         row.version>0&&row.value?.id===id))
      throw new Error('CENTRAL_RECEIPT_AMENDMENT_ACK_INVALID');
    return receipt;
  }

  async reviseVoucherTreasuryAtomic(baseline:PaymentVoucher,treasuryAccountCode:string,
    commandId:string,records?:StoredRecord[]):Promise<CommitReceipt>{
    if(!this.remote.reviseVoucherTreasury)throw Error('يلزم تحديث الخادم لدعم تصحيح الصندوق.');
    const id=baseline.id;
    const local=(await this.repository.getVisibleByIds([{entity:'vouchers',id}]))[recordKey('vouchers',id)];
    if(local?.pending)throw Error('يوجد طلب محلي معلق لهذا السند؛ عالجه في مركز المعالجة أولاً.');
    const rows=records??await this.remote.fetchRecordsById([{entity:'vouchers',id,version:1}]);
    const row=rows.find(r=>r.entity==='vouchers'&&r.id===id&&r.value&&r.version>0);
    const old=row?.value as unknown as PaymentVoucher|undefined;
    if(!row||!old||old.id!==id||old.voucherNumber!==baseline.voucherNumber||
       old.type!==baseline.type||old.status==='reversed'||old.partyId!==baseline.partyId||
       old.amount!==baseline.amount||old.baseAmount!==baseline.baseAmount||
       old.cashBookAmount!==baseline.cashBookAmount||old.currency!==baseline.currency||
       old.exchangeRate!==baseline.exchangeRate||old.discountAmount!==baseline.discountAmount||
       old.date!==baseline.date||old.treasuryAccountCode!==baseline.treasuryAccountCode||
       old.paymentMethod!==baseline.paymentMethod)
      throw Error('تغير السند المعتمد؛ حدث البيانات وأعد فتحه قبل تصحيح الصندوق.');
    const correctionId='vtr-'+commandId;
    const receipt=await this.remote.reviseVoucherTreasury({voucherId:id,expectedVersion:row.version,
      commandId:correctionId,treasuryAccountCode,confirmed:true});
    if(receipt.commandId!==correctionId||!receipt.changes?.some(r=>r.entity==='vouchers'&&
      r.id===id&&r.version>row.version&&r.value?.treasuryAccountCode===treasuryAccountCode&&
      r.value?.voucherNumber===baseline.voucherNumber))
      throw Error('لم يؤكد الخادم تصحيح الصندوق؛ أعد المزامنة قبل المحاولة.');
    // Apply only authenticated newer rows to the durable local mirror. If a
    // local write fails after server commit, refresh rather than retry posting.
    try{await this.repository.getLocalDb().ack(correctionId,receipt.changes);}
    catch{this.repository.requestSync();throw Error('أقر السيرفر التصحيح لكن حفظ النسخة المحلية لم يكتمل؛ حدّث المزامنة قبل إعادة المحاولة.');}
    this.repository.requestSync();
    return receipt;
  }

  async reverseVoucherAtomic(id:string,reason:string):Promise<CommitReceipt>{
    if(!id||typeof reason!=='string'||reason.trim().length<6)
      throw new Error('VOUCHER_REVERSAL_AUDIT_REQUIRED');
    // Read the exact PostgreSQL row, not an entire ledger snapshot. Never
    // assume a local projection is the current authority for cash reversal.
    const rows=await this.remote.fetchRecordsById([{entity:'vouchers',id,version:1}]);
    const confirmed=rows.find(row=>row.entity==='vouchers'&&row.id===id&&
      row.value!==null&&row.version>=1);
    if(!confirmed)throw new Error('VOUCHER_POSTGRES_BASELINE_NOT_VISIBLE');
    if(confirmed.value?.status==='reversed'){
      // A lost HTTP ACK must not trick the operator into reversing a second
      // time. Reconfirm only the exact same server-authorized, original
      // actor/reason reversal from a targeted authenticated PostgreSQL row.
      const commandId='voucher-reversal-'+id;
      const actor=getCurrentSessionActorId();
      if(!actor||confirmed.value.reversalCommandId!==commandId||
         confirmed.value.reversedBy!==actor||
         confirmed.value.reversalReason!==reason.trim())
        throw new Error('VOUCHER_ALREADY_REVERSED_BY_PREVIOUS_APPROVAL');
      this.repository.requestSync();
      return {commandId,changes:[{
        entity:'vouchers' as const,id,
        version:confirmed.version,value:confirmed.value
      }]};
    }
    const receipt=await this.remote.reverseVoucher({
      voucherId:id,expectedVersion:confirmed.version,confirmed:true,reason
    });
    const voucher=receipt.changes?.find(row=>row.entity==='vouchers'&&
      row.id===id&&row.value?.status==='reversed');
    if(!voucher||voucher.version<=confirmed.version||
       voucher.value?.voucherNumber!==confirmed.value?.voucherNumber)
      throw new Error('VOUCHER_REVERSAL_ACK_UNVERIFIED');
    if(confirmed.value?.referenceInvoiceId &&
       !receipt.changes?.some(row=>row.entity==='invoices'&&
         row.id===confirmed.value?.referenceInvoiceId&&row.value?.id===row.id))
      throw new Error('LINKED_RECEIPT_INVOICE_COMMIT_ACK_MISSING');
    this.repository.requestSync();
    return receipt;
  }

  async updateInvoiceWorkflow(
    invoiceId:string,updates:Partial<Invoice>,actor:InvoiceWorkflowActor
  ){
    // Only the transition that CREATES financial evidence needs the trusted
    // PostgreSQL invoice-revision transport. It is still ONE durable local
    // command in the existing outbox, never a new invoice or POS sale ID.
    if(['ready','delivered'].includes(String(updates?.workflowStatus||''))){
      const row=(await this.repository.getVisibleByIds([
        {entity:'invoices',id:invoiceId}
      ]))[recordKey('invoices',invoiceId)];
      if(row?.pending)throw Error('INVOICE_HAS_PENDING_LOCAL_CHANGES_REVIEW_FIRST');
      const original=row?.value as unknown as Invoice|undefined;
      if(original?.isAccountingPosted===false &&
         original.workflowStatus!==updates.workflowStatus){
        if(!Number.isSafeInteger(row?.version)||!row||row.version<1)
          throw Error('INVOICE_CONFIRMED_BASELINE_REQUIRED');
        const next=buildCentralInvoiceWorkflowEdit(original,updates,actor,
          new Date(),'st-'+crypto.randomUUID(),true);
        const localCommandId=await this.queuePostedInvoiceRevision(
          invoiceId,row.version,next);
        return {state:'saved-locally' as const,localCommandId};
      }
    }
    return this.commandBus.execute({
      type:'invoice.workflow.update',invoiceId,updates,actor
    });
  }
}
