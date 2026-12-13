import type {LocalHttpSyncTransport} from '../sync-next/httpTransport';
import type {SyncRecordRef} from '../sync-next/localDb';
import type {SyncCommand,CommitReceipt,StoredRecord} from '../sync-next/types';
import type {PaymentVoucher,Invoice} from '../types';
import {buildReceiptAmendment,type EditableReceipt} from '../utils/receiptAmendment';
import type {BusinessCommandBus} from './businessCommandBus';
import type {InvoiceWorkflowActor} from './invoiceWorkflowEdit';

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
      'fetchRecordsById'|'fetchReceiptAmendmentContext'|'push'>,
    private readonly commandBus:BusinessCommandBus
  ){}

  async fetchAuthoritativeAttachmentReferences(
    refs:readonly SyncRecordRef[]
  ):Promise<StoredRecord[]>{
    if(!refs.length)return [];
    return this.remote.fetchRecordsById(refs.map(ref=>({...ref,version:1})));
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

  async amendReceiptAtomic(
    id:string,baseline:PaymentVoucher,updates:EditableReceipt,commandId:string
  ):Promise<CommitReceipt>{
    if(!id||!baseline||baseline.id!==id||baseline.type!=='receipt')
      throw new Error('CENTRAL_RECEIPT_AMENDMENT_IDENTITY_MISMATCH');
    const snapshot=await this.remote.fetchReceiptAmendmentContext(
      id,updates.partyId,updates.treasuryAccountCode);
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

  async updateInvoiceWorkflow(
    invoiceId:string,updates:Partial<Invoice>,actor:InvoiceWorkflowActor
  ){
    return this.commandBus.execute({
      type:'invoice.workflow.update',invoiceId,updates,actor
    });
  }
}
