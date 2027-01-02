import {isRecoverablePartyOpening,completePartyOpeningReceipt} from './partyOpeningRecovery';
import type {LocalSyncDb} from './localDb';
import type {CommitReceipt,SyncCommand} from './types';
import type {Invoice} from '../types';
import {verifyPosEditReceipt} from '../utils/posEditReceiptVerification';
import {queuedSettlement,completeSettlementReceipt} from './queuedSettlement';
import {isNewAtomicPosSale} from './atomicRecoveryPolicy';
import {matchesCommittedAtomicPosReceipt} from './atomicReceiptProof';
import {getCurrentSessionActorId,getCurrentSessionToken,secureLoginEnabled} from '../services/secureAuth';

export type BackgroundOutcome={commandId:string;fingerprint:string;status:'committed'|'conflict'|'rejected';attempts:number;error:string;receipt:CommitReceipt|null};
export type BackgroundStatus={running:boolean;pending?:number;committed?:number;review?:number;authorizationRequired?:number};
type Bridge={
  backgroundSyncAcquire?:(actor:string)=>Promise<string|null>;
  backgroundSyncDrain?:(lease:string)=>Promise<void>;
  backgroundSyncRelease?:(lease:string)=>Promise<void>;
  backgroundSyncOutcomes?:(lease:string,token:string)=>Promise<BackgroundOutcome[]>;
  backgroundSyncStatus?:()=>Promise<BackgroundStatus>;
};
export const backgroundBridge=()=>(globalThis as unknown as {electronAPI?:Bridge}).electronAPI;
export async function backgroundFingerprint(cmd:SyncCommand){
  const payload=JSON.stringify({id:cmd.id,workspaceId:cmd.workspaceId,actorId:cmd.actorId,
    atomicInvoiceId:cmd.atomicInvoiceId,invoiceRevision:cmd.invoiceRevision,
    settlementDateCorrection:cmd.settlementDateCorrection,documentRecovery:cmd.documentRecovery,changes:cmd.changes});
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
}
export function validBackgroundReceipt(cmd:SyncCommand,receipt:CommitReceipt|null):receipt is CommitReceipt{
  if(!receipt||receipt.commandId!==cmd.id||!Array.isArray(receipt.changes)||!receipt.changes.length||
    !receipt.changes.every(c=>c&&typeof c.entity==='string'&&typeof c.id==='string'&&Number.isSafeInteger(c.version)&&c.version>0&&
      (c.value===null||typeof c.value==='object'&&!Array.isArray(c.value))))return false;
  if(!completePartyOpeningReceipt(cmd,receipt.changes))return false;
  const settlement=queuedSettlement(cmd);
  if(settlement&&!completeSettlementReceipt(settlement,receipt.changes))return false;
  if(cmd.documentRecovery&&!cmd.invoiceRevision){
    const original=cmd.documentRecovery.original;
    if(!receipt.changes.some(c=>c.entity===original.entity&&c.id===original.id&&c.value)||
      (isNewAtomicPosSale(cmd)&&!matchesCommittedAtomicPosReceipt(cmd,receipt)))return false;
  }
  if(cmd.invoiceRevision){
    const [change]=cmd.changes;
    const proposed=change?.value as unknown as Invoice;
    const row=receipt.changes.find(c=>c.entity==='invoices'&&c.id===change?.id);
    if(cmd.changes.length!==1||change?.entity!=='invoices'||!proposed||!Array.isArray(proposed.items)||!row?.value||
      row.version<change.expectedVersion||verifyPosEditReceipt(row.value as unknown as Invoice,change.id,
      proposed.items.map(item=>({...item,inventoryItemId:item.itemId})),proposed.notes||'',proposed.paymentNotes||'',proposed.date,proposed))return false;
  }
  return true;
}
/** Acquire before opening the user's cache. Native receipts are applied by
 * the existing durable acknowledgement transaction ONLY after online directory
 * verification. Unmatched/older receipts never remove an outbox item. */
export async function holdBackgroundActor(){
  const actor=getCurrentSessionActorId(),bridge=backgroundBridge();
  const lease=secureLoginEnabled()&&actor&&bridge?.backgroundSyncAcquire?await bridge.backgroundSyncAcquire(actor):null;
  let released=false;
  const release=async()=>{
    if(released)return;released=true;
    if(lease)await bridge?.backgroundSyncRelease?.(lease);
  };
  if(lease&&actor!==getCurrentSessionActorId()){await release();throw Error('SESSION_CHANGED_DURING_BACKGROUND_HANDOFF');}
  return {release,async drain(){if(lease&&!released)await bridge?.backgroundSyncDrain?.(lease);},async reconcile(local:LocalSyncDb){
    if(!lease||released||actor!==getCurrentSessionActorId())return;
    const token=getCurrentSessionToken();
    if(!token)return;
    const outcomes=await bridge?.backgroundSyncOutcomes?.(lease,token);
    if(!outcomes?.length)return;
    const exact=new Map(outcomes.map(outcome=>[outcome.commandId+'|'+outcome.fingerprint,outcome]));
    for(const cmd of await local.pending()){
      if(released||actor!==getCurrentSessionActorId()||token!==getCurrentSessionToken())return;
      if(cmd.actorId!==actor||(cmd.status!=='pending'&&!isRecoverablePartyOpening(cmd)))continue;
      const outcome=exact.get(cmd.id+'|'+await backgroundFingerprint(cmd));
      if(!outcome||released||actor!==getCurrentSessionActorId()||token!==getCurrentSessionToken())continue;
      if(outcome.status==='committed'){
        if(validBackgroundReceipt(cmd,outcome.receipt))await local.ack(cmd.id,outcome.receipt.changes,cmd);
        // Otherwise leave it to the normal, idempotent authenticated transport.
      }else if(outcome.attempts===cmd.attempts){
        await local.markError(cmd.id,outcome.status,outcome.error||'BACKGROUND_REVIEW_REQUIRED');
      }
    }
  }};
}
