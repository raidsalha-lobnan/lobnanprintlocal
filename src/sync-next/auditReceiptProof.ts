/**
 * A local audit event is NOT a receipt. Confirm only if a durable SQL ACK
 * matches the immutable command ID AND the exact entity/document written.
 * Failed local/rejected commands cannot be mistaken for completed sync.
 * This function is pure and performs no network or financial writes.
 */
export type AuditCommandProof = 'confirmed' | 'queued' | 'rejected' | 'unverified';

export interface AuditChangeRef {
  entity: string;
  id: string;
  version?: number;
}

export interface AuditReceiptRecord {
  requestChanges?: AuditChangeRef[];
  changes?: AuditChangeRef[];
}

export interface AuditQueuedCommand {
  status: 'pending' | 'rejected' | 'conflict';
  changes?: AuditChangeRef[];
}

export function classifyAuditCommandProof(
  entry: {entity:string; documentId:string},
  receipt?: AuditReceiptRecord,
  queued?: AuditQueuedCommand
): AuditCommandProof {
  const matches = (change: AuditChangeRef) =>
    change.entity === entry.entity && change.id === entry.documentId;

  if (Array.isArray(receipt?.requestChanges) &&
      receipt.requestChanges.some(matches) &&
      Array.isArray(receipt.changes) &&
      receipt.changes.some(change => matches(change) &&
        Number.isSafeInteger(change.version) && Number(change.version) >= 1)) {
    return 'confirmed';
  }
  if (queued?.changes?.some(matches)) {
    return queued.status === 'rejected' || queued.status === 'conflict'
      ? 'rejected' : 'queued';
  }
  return 'unverified';
}
