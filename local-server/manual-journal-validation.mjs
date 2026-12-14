import {InputError} from './sync-domain.mjs';
import {isDeepStrictEqual} from 'node:util';
import {buildManualJournalPosting,manualJournalCommandId} from '../src/sync-next/manualJournalPosting.mjs';

const fail=(message,detail=null)=>{throw new InputError(message,409,detail)};

// Called INSIDE the existing locked PostgreSQL workspace transaction.
// A manual journal posts exactly one balanced journal plus the verified
// account deltas in the same versioned command. No treasury/party control
// balances may be changed by this route.
export async function validateManualJournalCommand(client,workspace,command){
 const requested=command.id.startsWith('manual-journal-');
 const relevant=command.changes.filter(c=>c.entity==='journalEntries'&&
   (c.value?.referenceType==='manual'||c.value?.manualJournalVersion===1));
 if(!requested){
  // Compatibility window: legacy pending manual commands may already exist
  // offline on devices. Never silently drop them or break known old clients.
  // New v1 manual commands MUST use the atomic command ID and be verified.
  if(relevant.some(c=>c.value?.manualJournalVersion===1))
   fail('MANUAL_JOURNAL_ATOMIC_COMMAND_ID_REQUIRED');
  return false;
 }
 const roots=relevant.filter(c=>c.expectedVersion===0&&c.value?.manualJournalVersion===1&&
   c.value?.manualJournalRequest&&manualJournalCommandId(c.value.manualJournalRequest)===command.id);
 if(roots.length!==1||relevant.length!==1)
   fail('MANUAL_JOURNAL_REQUEST_INVALID');
 const request=roots[0].value.manualJournalRequest;
 const entities=['accounts','journalEntries'];
 const db=(await client.query(
  "SELECT entity,record_id,version,value FROM sync_records WHERE workspace=$1 AND entity=ANY($2::text[]) AND value IS NOT NULL",
  [workspace,entities]
 )).rows;
 const rows={accounts:[],journalEntries:[]};
 for(const row of db)if(rows[row.entity]&&row.value&&!row.value._deleted)
  rows[row.entity].push({id:row.record_id,version:Number(row.version),value:row.value});
 let expected;
 try{expected=buildManualJournalPosting(rows,request)}
 catch(error){fail('MANUAL_JOURNAL_RECALCULATION_FAILED',{reason:String(error.message||error)})}
 if(expected.length!==command.changes.length)
  fail('MANUAL_JOURNAL_EFFECT_COUNT');
 for(const change of expected){
  const submitted=command.changes.find(c=>c.entity===change.entity&&c.id===change.id);
  const record=rows[change.entity].find(c=>c.id===change.id);
  const version=record?.version||0;
  if(!submitted||submitted.expectedVersion!==version||
    !isDeepStrictEqual(submitted.value,change.value))
   fail('MANUAL_JOURNAL_EFFECT_MISMATCH',{entity:change.entity,id:change.id});
 }
 return true;
}
