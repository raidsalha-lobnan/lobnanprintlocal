import {isVoucherAmendmentIntent} from './voucherAmendmentIntent';
import {queuedSettlement} from './queuedSettlement';
import type {EntityName,LocalView,StoredRecord,SyncCommand} from './types';
import {composeLocalSettingsDraft,type SettingsFieldPatch} from './settingsPatch';

/**
 * ONE read-only projection for all UI access paths (single-entity, grouped
 * hydration, and exact-ID refresh). Keep the current grouped-read semantics.
 *
 * The authoritative PostgreSQL copy is never written, acknowledged, deleted,
 * rebased, renumbered or changed here. The durable outbox is only inspected.
 * A rejected/conflicting command and a posted invoice revision do not create
 * speculative screen values. Existing settings field patches remain composable.
 */
export function projectLocalVisibleRecords(
  records:readonly StoredRecord[],
  commands:readonly SyncCommand[],
  includes:(entity:EntityName,id:string)=>boolean
):Map<EntityName,Map<string,LocalView>> {
  const indexed=new Map<EntityName,Map<string,LocalView>>();
  const bucket=(entity:EntityName)=>{
    let map=indexed.get(entity);
    if(!map){map=new Map<string,LocalView>();indexed.set(entity,map);}
    return map;
  };
  for(const row of records){
    if(!includes(row.entity,row.id))continue;
    bucket(row.entity).set(row.id,{
      id:row.id,value:row.value,version:row.version,pending:false
    });
  }
  // Copy before sorting: a read may not modify the queue's in-memory order.
  const ordered=[...commands].sort(
    (a,b)=>a.createdAt-b.createdAt || a.id.localeCompare(b.id)
  );
  for(const cmd of ordered){
    if(isVoucherAmendmentIntent(cmd)){
      for(const c of cmd.changes){if(!includes(c.entity,c.id))continue;const collection=bucket(c.entity),prior=collection.get(c.id);if(prior)collection.set(c.id,{...prior,pending:true});}
      continue;
    }
    if(cmd.documentRecovery||cmd.invoiceRevision||cmd.status!=='pending'||queuedSettlement(cmd))continue;
    for(const change of cmd.changes){
      if(!includes(change.entity,change.id))continue;
      const collection=bucket(change.entity);
      const previous=collection.get(change.id);
      const visibleVersion=previous?.version;
      const fieldPatch=change.entity==='settings' &&
        change.value?._settingsPatchV1===true;
      // A stale optimistic edit must never replace a newer committed record.
      if(!fieldPatch && visibleVersion!==undefined &&
        change.expectedVersion<visibleVersion)continue;
      // No committed row or preceding local draft: do not invent a baseline.
      // A second queued edit is allowed when the first is already visible.
      if(!fieldPatch && visibleVersion===undefined &&
        change.expectedVersion!==0)continue;
      const value=fieldPatch
        ? composeLocalSettingsDraft(previous?.value,change.value as unknown as SettingsFieldPatch)
        : change.value;
      collection.set(change.id,{
        id:change.id,value,
        version:fieldPatch?(visibleVersion??change.expectedVersion):change.expectedVersion,
        pending:true
      });
    }
  }
  return indexed;
}
