/**
 * Single-leader event-head polling budget. This changes only how often the
 * existing, read-only /head endpoint is probed; it never queues a write,
 * modifies a cursor or acknowledges/removes a financial operation.
 *
 * A visible, newly active app stays responsive (2.5 seconds). With no server
 * changes the same coordinator gradually reduces read requests. A user
 * returning to the tab gets an immediate probe from watchLatest.
 */
export const HEAD_POLL_ACTIVE_MS=2_500;
export const HEAD_POLL_IDLE_MS=7_500;
export const HEAD_POLL_LONG_IDLE_MS=15_000;
export const HEAD_POLL_HIDDEN_MS=60_000;
export const HEAD_POLL_ERROR_MS=15_000;

export function headPollDelayMs(
  idleMs:number,hidden:boolean,transportError=false
):number{
  if(hidden)return HEAD_POLL_HIDDEN_MS;
  if(transportError)return HEAD_POLL_ERROR_MS;
  if(!Number.isFinite(idleMs)||idleMs<0)return HEAD_POLL_ACTIVE_MS;
  if(idleMs<60_000)return HEAD_POLL_ACTIVE_MS;
  if(idleMs<5*60_000)return HEAD_POLL_IDLE_MS;
  return HEAD_POLL_LONG_IDLE_MS;
}
