import type {LocalView,StoredRecord,SyncCommand} from './types';

/** Audit-log commands with a lost historical receipt are NOT safe to replay.
 * Check only the CURRENT record against a freshly read PostgreSQL row,
 * with no local write or conflict overlay. This proves the current document
 * is in sync, NOT that an old command ID was individually acknowledged.
 */
function stable(value:unknown):string {
  if(Array.isArray(value))return '['+value.map(stable).join(',')+']';
  if(value!==null && typeof value==='object')
    return '{'+Object.keys(value as Record<string,unknown>).sort().map(
      key=>JSON.stringify(key)+':'+stable((value as Record<string,unknown>)[key])
    ).join(',')+'}';
  return JSON.stringify(value)??'undefined';
}

export function canArchiveHistoricalSyncEvent(
  entity:string,
  id:string,
  local:LocalView|null|undefined,
  server:StoredRecord|null|undefined,
  queue:readonly SyncCommand[]
): boolean {
  if(!entity||!id||!local||!server||local.pending||local.id!==id||
     server.entity!==entity||server.id!==id||server.key!==entity+'\u001f'+id||
     !Number.isSafeInteger(local.version)||!Number.isSafeInteger(server.version)||
     local.version<1||server.version<1||local.version!==server.version||
     local.value===null||server.value===null) return false;
  if(queue.some(cmd=>cmd.changes.some(change=>change.entity===entity&&change.id===id)))
    return false;
  return stable(local.value)===stable(server.value);
}
