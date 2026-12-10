import {InputError} from './sync-domain.mjs';
import {settingsVisibleToUser} from './workspace-settings-public.mjs';

/**
 * Version-aware, authenticated workspace identity lookup.
 * Unchanged clients receive only the small version marker, not megabytes of
 * embedded letterhead/stamp images every polling interval.
 * PostgreSQL remains the source of truth for both POS and Telegram PDFs.
 */
export async function currentWorkspaceSettings(pool,workspace,access,known={}){
  const requestedId=['global','workspace-settings'].includes(known?.id)?known.id:'';
  const requestedVersion=Number.isSafeInteger(known?.version)&&known.version>0
    ?known.version:0;
  const result=await pool.query(
    `SELECT record_id,version,
       CASE WHEN record_id=$2 AND version=$3 THEN NULL ELSE value END AS shared_value
       FROM sync_records
       WHERE workspace=$1 AND entity='settings'
         AND record_id IN ('global','workspace-settings') AND value IS NOT NULL
       ORDER BY CASE WHEN record_id='global' THEN 0 ELSE 1 END
       LIMIT 1`,
    [workspace,requestedId,requestedVersion]
  );
  const row=result.rows[0];
  if(!row)return {id:null,version:0,record:null};
  const id=String(row.record_id);
  const version=Number(row.version);
  if(!Number.isSafeInteger(version)||version<1)
    throw new InputError('SETTINGS_VERSION_INVALID',503);
  if(!access?.canRead?.('settings',{id},id))
    throw new InputError('SETTINGS_READ_PERMISSION_DENIED',403);
  if(id===requestedId&&version===requestedVersion)
    return {id,version,unchanged:true};
  if(!row.shared_value||typeof row.shared_value!=='object'||Array.isArray(row.shared_value))
    throw new InputError('SETTINGS_SNAPSHOT_INVALID',503);
  return {id,version,record:{
    key:'settings\u001f'+id,entity:'settings',id,version,
    value:settingsVisibleToUser(row.shared_value,access)
  }};
}
