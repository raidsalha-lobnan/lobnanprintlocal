/**
 * Avoid running the full multi-stage sync pass on every fixed timer tick
 * when there is no unacknowledged local write. Remote event heads, explicit
 * user sync, local writes, reconnection and tab visibility all bypass this
 * idle-only budget through their pre-existing immediate callbacks.
 */
export const PENDING_SYNC_RETRY_TICK_MS=30_000;
export const QUIET_SYNC_AUDIT_MS=120_000;
export function shouldRunPeriodicSync(
  pendingCount:number,elapsedSinceAuditMs:number
):boolean{
  return pendingCount>0 ||
    !Number.isFinite(elapsedSinceAuditMs) ||
    elapsedSinceAuditMs>=QUIET_SYNC_AUDIT_MS;
}
