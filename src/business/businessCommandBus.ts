import type {UnifiedRepository} from '../sync-next/repository';
import {recordKey,type EntityName,type JsonObject,type LocalView} from '../sync-next/types';
import {SYNC_ENTITY_LABELS} from '../sync-next/entityCoverage';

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
  async execute(command:BusinessRecordCommand):Promise<LocallySavedCommand>{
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
      });
    }
    return {localCommandId,state:'saved-locally'};
  }
}
