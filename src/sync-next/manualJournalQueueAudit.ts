import type {SyncCommand} from './types';

/** Local-only migration inventory, with no journal contents or money amounts.
 * This only observes the CURRENT device's outbox, not other devices or PostgreSQL.
 * No retry, acknowledgement, conflict-resolution or deletion is performed.
 */
export type ManualJournalQueueAudit={
  reviewedCommandCount:number;
  manualCommandCount:number;
  legacyManualCount:number;
  legacyPendingCount:number;
  legacyBlockedCount:number;
  atomicV1Count:number;
  atomicPendingCount:number;
  atomicBlockedCount:number;
};

export function reviewManualJournalQueueReadOnly(
  commands:readonly SyncCommand[]
):ManualJournalQueueAudit{
  const result:ManualJournalQueueAudit={
    reviewedCommandCount:commands.length,manualCommandCount:0,
    legacyManualCount:0,legacyPendingCount:0,legacyBlockedCount:0,
    atomicV1Count:0,atomicPendingCount:0,atomicBlockedCount:0
  };
  for(const command of commands){
    const rows=command.changes.filter(change=>change.entity==='journalEntries');
    const hasManual=rows.some(change=>change.value?.referenceType==='manual'||
      change.value?.manualJournalVersion!==undefined)||
      command.id.startsWith('manual-journal-');
    if(!hasManual)continue;
    result.manualCommandCount++;
    const newStyle=command.id.startsWith('manual-journal-mj-')&&rows.length===1&&
      rows[0]?.value?.referenceType==='manual'&&rows[0]?.value?.manualJournalVersion===1&&
      rows[0]?.value?.manualJournalRequest!==undefined;
    const isPending=command.status==='pending';
    if(newStyle){
      result.atomicV1Count++;
      if(isPending)result.atomicPendingCount++;
      else result.atomicBlockedCount++;
    }else{
      result.legacyManualCount++;
      if(isPending)result.legacyPendingCount++;
      else result.legacyBlockedCount++;
    }
  }
  return result;
}
