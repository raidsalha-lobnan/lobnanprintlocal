import type {UnifiedRepository} from '../sync-next/repository';
import {recordKey,type EntityName,type JsonObject,type LocalView} from '../sync-next/types';
import {SYNC_ENTITY_LABELS} from '../sync-next/entityCoverage';
import type {Invoice} from '../types';
import {buildCentralInvoiceWorkflowEdit,type InvoiceWorkflowActor} from './invoiceWorkflowEdit';

/**
 * The first, intentionally narrow command boundary for legacy record writes.
 *
 * Never calls a server, changes the active data source or acknowledges a
 * transaction. The repository performs the existing durable IndexedDB/outbox
 * write and requests synchronization through its one coordinator.
 *
 * Atomic accounting operations (posted invoices, vouchers, stock and ledgers)
 * keep their existing specialized routes until their full accounting contracts
 * are migrated and tested together. Do not split such transactions here.
 */
export type BusinessRecordCommand =
  | Readonly<{
      type:'record.save';
      entity:EntityName;
      id:string;
      value:JsonObject;
      merge?:boolean;
    }>
  | Readonly<{
      type:'record.delete';
      entity:EntityName;
      id:string;
    }>
  | Readonly<{
      type:'invoice.workflow.update';
      invoiceId:string;
      updates:Partial<Invoice>;
      actor:InvoiceWorkflowActor;
    }>;

export type LocallySavedCommand = Readonly<{
  localCommandId:string;
  state:'saved-locally';
}>;

type RecordRepository = Pick<UnifiedRepository,'getVisibleByIds'|'put'|'tombstone'>;

export class BusinessCommandBus {
  constructor(
    private readonly repository:RecordRepository,
    private readonly secureLoginEnabled:()=>boolean
  ) {}

  /**
   * Success confirms only that the existing local durable queue accepted the
   * operation. Cloud approval is a separate authoritative server receipt.
   */
  async execute(command:Extract<BusinessRecordCommand,{type:'record.save'|'record.delete'}>):Promise<LocallySavedCommand>;
  async execute(command:Extract<BusinessRecordCommand,{type:'invoice.workflow.update'}>):Promise<LocallySavedCommand|Readonly<{state:'unchanged'}>>;
  async execute(command:BusinessRecordCommand):Promise<LocallySavedCommand|Readonly<{state:'unchanged'}>>{
    // Specialised financial-document metadata remains in the same durable
    // repository and coordinator, but may NOT become a second sales posting.
    if(command?.type==='invoice.workflow.update'){
      if(!this.secureLoginEnabled())
        throw new Error('INVOICE_WORKFLOW_REQUIRES_SECURE_CENTRAL_ACCOUNTING');
      const id=command.invoiceId;
      if(typeof id!=='string'||!id||/[\\/\u001f]/.test(id))
        throw new Error('BUSINESS_COMMAND_INVALID_RECORD_ID');
      // The exact-ID local projection already includes pending operations;
      // do not read the entire outbox twice for the same workflow update.
      const previous=(await this.repository.getVisibleByIds([
        {entity:'invoices',id}
      ]))[recordKey('invoices',id)];
      if(previous?.pending)
        throw new Error('INVOICE_HAS_PENDING_LOCAL_CHANGES_REVIEW_FIRST');
      if(!previous?.value||previous.version<1||previous.value.id!==id)
        throw new Error('INVOICE_CONFIRMED_BASELINE_REQUIRED');
      const original=previous.value as unknown as Invoice;
      const next=buildCentralInvoiceWorkflowEdit(original,command.updates,
        command.actor,new Date(),'st-'+crypto.randomUUID());
      if(JSON.stringify(original)===JSON.stringify(next))return {state:'unchanged'};
      const localCommandId=await this.repository.put('invoices',id,
        next as unknown as JsonObject,previous.value);
      // If a concurrent tab queued an edit after our point read, the durable
      // transaction refuses this stale whole-record replacement.
      return {localCommandId,state:'saved-locally'};
    }
    if(!command || (command.type!=='record.save'&&command.type!=='record.delete'))
      throw new Error('BUSINESS_COMMAND_NOT_SUPPORTED');
    const {entity,id}=command;
    if(typeof entity!=='string'||
       !Object.prototype.hasOwnProperty.call(SYNC_ENTITY_LABELS,entity))
      throw new Error('BUSINESS_ENTITY_NOT_SUPPORTED');
    if(typeof id!=='string'||!id||/[\/\u001f]/.test(id))
      throw new Error('BUSINESS_COMMAND_INVALID_RECORD_ID');

    // These restrictions were already enforced by the legacy local writer;
    // keeping them inside the command boundary prevents future bypasses.
    if(entity==='cheques')throw new Error('CHEQUE_SNAPSHOTS_ARE_SERVER_OWNED');
    if(this.secureLoginEnabled()&&(entity==='users'||entity==='roles'))
      throw new Error('USER_AND_ROLE_MANAGEMENT_REQUIRES_SERVER_ADMIN_API');

    let localCommandId:string;
    if(command.type==='record.delete'){
      // Repository rejects financial tombstones: reversal is not deletion.
      localCommandId=await this.repository.tombstone(entity,id);
    }else{
      const value=command.value;
      if(!value||typeof value!=='object'||Array.isArray(value))
        throw new Error('Invalid payload');
      // Preserve pending local edits when merging. A single-key projection
      // avoids loading the entire invoice/stock collection for a field edit.
      const previous:LocalView|null=command.merge
        ? (await this.repository.getVisibleByIds([{entity,id}]))[recordKey(entity,id)]??null
        : null;
      localCommandId=await this.repository.put(entity,id,{
        ...(previous?.value??{}),...value,id
      },command.merge?(previous?.value??null):undefined);
    }
    return {localCommandId,state:'saved-locally'};
  }
}
