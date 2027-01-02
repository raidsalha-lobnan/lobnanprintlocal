import {isVoucherAmendmentIntent,completeVoucherAmendmentReceipt} from './voucherAmendmentIntent';
import {isRecoverablePartyOpening,completePartyOpeningReceipt} from './partyOpeningRecovery';
import {queuedSettlement,completeSettlementReceipt} from './queuedSettlement';
import { LocalSyncDb } from './localDb';
import type {ManualJournalLedgerReadinessReport} from './manualJournalLedgerReadiness';
import type {SubledgerAuditCountReport} from './subledgerAuditCounts';
import {planConflictResolution,planAtomicCommandAlreadyConfirmed} from './conflictResolution';
import {isLegacyInvoiceDelete,planExactReceiptReplay} from './safeQueueRecovery';
import {recordKey,type StoredRecord,type RecordVersion} from './types';
import {getCurrentSessionActorId,getCurrentSessionToken,secureLoginEnabled} from '../services/secureAuth';
import {isSafeAutoCodeRetryCandidate} from './catalogAutoRecovery';
import {canIndependentSaleBypassKey,isRecoverableRejectedAtomicSale,isNewAtomicPosSale} from './atomicRecoveryPolicy';
import {matchesCommittedAtomicPosReceipt} from './atomicReceiptProof';
import {mayProcessForCurrentActor} from './actorAffinity';
import {fingerprintSyncCommand,type SettingsReceiptProof,type VerifiedSettingsReceipt} from './settingsPatch';
import {shouldRunPeriodicSync} from './backgroundSyncBudget';

import {
  sleep, PermanentSyncError,
  AppliedChange, ServerCursor, SyncCommand,
  VersionConflict
} from './types';

export interface SyncTransport {
  push(command: SyncCommand): Promise<{
    commandId: string;
    changes: any[];
  }>;

  pull(
    cursor: ServerCursor | null,
    pageSize?: number
  ): Promise<Array<{
    commandId: string;
    changes: any[];
    cursor: ServerCursor;
  }>>;

  supportsLegacyInvoiceDeleteRecovery?():Promise<boolean>;
  deleteConfirmedInvoice?(request:{commandId:string;invoiceId:string;expectedVersion:number;confirmed:true;recoverLegacy?:true},entity?:'invoices'|'purchases'):Promise<{commandId:string;changes:AppliedChange[]}>;
  fetchAuthoritativeBootstrap?():Promise<{records:StoredRecord[];cursor:ServerCursor}>;
  fetchManualJournalLedgerReadiness?():Promise<ManualJournalLedgerReadinessReport>;
  fetchSubledgerAuditCounts?():Promise<SubledgerAuditCountReport>;
  /** Read-only PostgreSQL identity/version audit (NOT a full bootstrap). */
  fetchRecordManifest?():Promise<{records:RecordVersion[];cursor:ServerCursor}>;
  fetchRecordsById?(keys:readonly RecordVersion[]):Promise<StoredRecord[]>;
  /** Small version-gated read of the one canonical workspace settings record. */
  fetchCurrentWorkspaceSettings?(known:{id:string;version:number}|null):Promise<{
    id:string|null;version:number;unchanged?:true;record?:StoredRecord|null
  }>;
  checkSettingsReceipts?(proofs:SettingsReceiptProof[]):Promise<VerifiedSettingsReceipt[]>;
  checkAtomicPosReceipts?(proofs:SettingsReceiptProof[]):Promise<Array<{commandId:string;changes:AppliedChange[]}>>;
  /** True only when the authenticated SQL server advertises the tested rebase. */
  supportsAtomicPosRebase?():Promise<boolean>;
  supportsPartyOpeningRebase?():Promise<boolean>;

  watchLatest(
    onChanged: () => void,
    onError: (error: unknown) => void,
    onRecovered?: () => void
  ): () => void;
}

export interface SyncState {
  running: boolean;
  pending: number;
  conflict: number;
  archived?: number; // Locally quarantined, NOT server acknowledged.
  lastRecordAuditAt?:number|null;
  lastRecordRepairCount?:number;
  lastRecordMissingCount?:number;
  lastSuccessAt: number | null;
  lastError: string | null;
  isLeader: boolean;
}

export class SyncCoordinator {
  private started = false;
  private busy = false;
  private drainTimer: ReturnType<typeof setTimeout>|null=null;
  private requested = false;
  private queueMaintenance = false;
  // Avoid fetching a full PostgreSQL snapshot on every 30-second pass when
  // rejected/conflicting commands and the authoritative event cursor are unchanged.
  private lastReviewedConflictSignature: string | null = null;
  private forceConflictReview = false;
  // Older gateways may not provide records/resolve. Only one scoped
  // attempt is ever made before falling back to their existing bootstrap.
  private scopedConflictReadsUnsupported=false;
  // IDs changed by authenticated incremental events since the previous
  // conflict check. Unrelated invoices must not trigger a huge SQL bootstrap.
  private recentlyPulledKeys = new Set<string>();
  private lastManifestCheckAt=0;
  private manifestUnavailableUntil=0;
  private readonly manifestIntervalMs=5*60*1000;
  // The 2.5-second SQL event head handles normal updates. This independent
  // cheap settings-version watchdog repairs a missed event without fetching
  // invoices, private credentials, or multi-megabyte print images each time.
  private lastSettingsCheckAt=0;
  private settingsUnavailableUntil=0;
  private readonly settingsIntervalMs=15_000;
  private seenSettings:{id:string;version:number}|null=null;
  private seenSettingsActor:string|null=null;

  private lastQuietPeriodicAuditAt=0;
  private timer: ReturnType<typeof setInterval> | null = null;
  private unsubscribe: (() => void) | null = null;

  private listeners =
    new Set<(state: SyncState) => void>();
  private appliedListeners = new Set<(changes: AppliedChange[]) => void>();

  private state: SyncState = {
    running: false,
    pending: 0,
    conflict: 0,
    archived: 0,
    lastRecordAuditAt:null,
    lastRecordRepairCount:0,
    lastRecordMissingCount:0,
    lastSuccessAt: null,
    lastError: null,
    isLeader: false
  };

  // LAN remains reachable even when the browser reports no public internet.
  private online = () => true;

  private cloudAllowed = () => {
    try {
      if (typeof localStorage !== 'undefined' && localStorage.getItem(import.meta.env.VITE_SYNC_BACKEND === 'local-postgres' ? 'lobnan_postgres_reconciliation_required' : 'lobnan_sync_reconciliation_required') === 'true') {
        return false;
      }
      // Local-only is an explicit operator preference, not a side effect of
      // navigator.onLine. Respect it even when the central source is PostgreSQL.
      // No pending, rejected, or conflicted command is discarded.
      return typeof localStorage === 'undefined' ||
        localStorage.getItem('accounting_is_local_only_mode') !== 'true';
    } catch { return true; }
  };

  // Network recovery should flush only *pending transport failures* promptly.
  // Never turn a rejected accounting/permission command back into a write.
  private onlineHandler = () => {
    if(!this.started||!this.cloudAllowed())return;
    if(!this.state.isLeader){this.requestSync();return;}
    this.lastSettingsCheckAt=0;
    void this.releaseTransportBackoffAfterReconnect().then(
      () => this.requestSync(),
      error => this.report({lastError:String(error)})
    );
  };

  private async releaseTransportBackoffAfterReconnect():Promise<void>{
    // One transaction, including the status check, across all affected commands.
    if(typeof this.local.releasePendingRetryDelays==='function'){
      await this.local.releasePendingRetryDelays(true);
      return;
    }
    const commands=await this.local.pending();
    for(const command of commands){
      if(command.status!=='pending'||!command.error)continue;
      if(!/(?:LOCAL_SYNC_HTTP_(?:429|500|502|503|504)|NETWORK|FAILED TO FETCH|TIMEOUT|ECONN|FETCHERROR|OFFLINE)/i.test(command.error))continue;
      await this.local.retryCommand(command.id);
    }
  }

  private visibilityHandler = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      // A tab returning after absence may have missed a local record even when
      // the SQL event head has not changed. Re-audit IDs, not invoice payloads.
      if(Date.now()-this.lastManifestCheckAt>60_000)this.lastManifestCheckAt=0;
      this.lastSettingsCheckAt=0;
      this.requestSync();
    }
  };

  private lockAbortController: AbortController | null = null;
  private lockRelease: (() => void) | null = null;
  private coordChannel: BroadcastChannel | null = null;

  constructor(
    private local: LocalSyncDb,
    private remote: SyncTransport,
    private workspaceId: string = 'default'
  ) {
    if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
      this.coordChannel = new BroadcastChannel(`lobnan-coord-${this.local.coordinationKey??this.workspaceId}`);
      this.coordChannel.onmessage = (ev) => {
        if (ev.data === 'REQUEST_SYNC' && this.state.isLeader) {
          this.requestSync();
        }
      };
    }
  }

  onState(
    fn: (state: SyncState) => void
  ): () => void {
    this.listeners.add(fn);
    fn({ ...this.state });

    return () => this.listeners.delete(fn);
  }

  onApplied(listener: (changes: AppliedChange[]) => void): () => void {
    this.appliedListeners.add(listener);
    return () => this.appliedListeners.delete(listener);
  }

  private emitApplied(changes: AppliedChange[]) {
    // A settings receipt/event invalidates the watchdog cooldown. The same
    // leader checks the current workspace version once after draining the batch.
    if(changes.some(change=>change.entity==='settings'))this.lastSettingsCheckAt=0;
    for (const callback of this.appliedListeners) {
      try { callback(changes); } catch (error) {
        console.error('Unable to refresh synced UI records', error);
      }
    }
  }

  private report(partial: Partial<SyncState>) {
    const next = { ...this.state, ...partial };
    // Avoid broadcasting a new React state when no observable state changed.
    // Retry attempts and no-op polling must not keep re-rendering the UI.
    if ((Object.keys(next) as Array<keyof SyncState>)
      .every(key => Object.is(next[key], this.state[key]))) return;
    this.state = next;
    for (const fn of this.listeners) fn({ ...this.state });
  }

  async start() {
    if (this.started) return;

    this.started = true;

    if (typeof window !== 'undefined') {
      window.addEventListener(
        'online',
        this.onlineHandler
      );

      document.addEventListener(
        'visibilitychange',
        this.visibilityHandler
      );
    }

    // Single-leader election using Web Locks when available
    if (typeof window !== 'undefined' && typeof navigator !== 'undefined' && (navigator as any).locks?.request) {
      this.lockAbortController = new AbortController();
      (navigator as any).locks.request(
        `lobnan_sync_leader_${this.local.coordinationKey??this.workspaceId}`,
        { signal: this.lockAbortController.signal },
        async () => {
          this.report({ isLeader: true });
          this.timer = setInterval(
            () => this.periodicSync(),
            30000
          );
          this.unsubscribe = this.remote.watchLatest(
            () => this.requestSync(),
            error => this.report({
              lastError: String(error)
            }),
            this.onlineHandler
          );
          this.requestSync();
          return new Promise<void>(resolve => {
            this.lockRelease = resolve;
          });
        }
      ).catch(() => {
        // Lock released or aborted on stop
      });
    } else {
      // Environments without Web Locks (e.g. node:test or non-browser) act as direct leader
      this.report({ isLeader: true });
      this.timer = setInterval(
        () => this.periodicSync(),
        30000
      );
      this.unsubscribe = this.remote.watchLatest(
        () => this.requestSync(),
        error => this.report({
          lastError: String(error)
        }),
        this.onlineHandler
      );
      this.requestSync();
    }
  }

  stop() {
    this.started = false;
    if(this.drainTimer!==null){clearTimeout(this.drainTimer);this.drainTimer=null;}
    this.requested=false;

    if (this.timer) clearInterval(this.timer);

    this.timer = null;
    this.unsubscribe?.();
    this.unsubscribe = null;

    if (this.lockRelease) {
      this.lockRelease();
      this.lockRelease = null;
    }

    if (this.lockAbortController) {
      this.lockAbortController.abort();
      this.lockAbortController = null;
    }

    if (this.coordChannel) {
      this.coordChannel.close();
      this.coordChannel = null;
    }

    if (typeof window !== 'undefined') {
      window.removeEventListener(
        'online',
        this.onlineHandler
      );

      document.removeEventListener(
        'visibilitychange',
        this.visibilityHandler
      );
    }

    this.report({ isLeader: false });
  }

  /** Archive only while this browser is the inactive network leader.
   * Never remove a command while a push may still be in flight.
   */
  async withPausedQueueMaintenance<T>(action:()=>Promise<T>):Promise<T>{
    if(!this.started||!this.state.isLeader)
      throw new Error('QUEUE_MAINTENANCE_REQUIRES_SYNC_LEADER_TAB');
    if(this.queueMaintenance)throw new Error('QUEUE_MAINTENANCE_ALREADY_ACTIVE');
    this.queueMaintenance=true;
    try{
      // Halt NEW network work, then allow an in-flight push to reach its ACK
      // before touching the outbox. If it changed, the backup fingerprint
      // check below will reject archival rather than hide a committed write.
      for(let i=0;i<100&&this.busy;i++)await sleep(75);
      if(this.busy)throw new Error('SYNC_IN_PROGRESS_RETRY_AFTER_IDLE');
      return await action();
    }finally{this.queueMaintenance=false;this.requestSync();}
  }

  private periodicSync(){
    // This timer continues to wake every 30s but performs NO IndexedDB
    // or PostgreSQL request while the application is merely idle.
    // Local writes and /head changes already call requestSync immediately.
    // Pending offline work must still retry on the established 30s cadence.
    const now=Date.now();
    if(!shouldRunPeriodicSync(this.state.pending,now-this.lastQuietPeriodicAuditAt))
      return;
    this.lastQuietPeriodicAuditAt=now;
    this.requestSync();
  }

  requestSync() {
    if (!this.started || !this.cloudAllowed() || this.queueMaintenance) return;

    if (!this.state.isLeader) {
      // Non-leader tab requests the active leader tab to drain outbox
      this.coordChannel?.postMessage('REQUEST_SYNC');
      void this.refreshCounts().catch(error =>
        this.report({
          lastError: String(error)
        })
      );
      return;
    }

    this.requested = true;

    void this.refreshCounts().catch(error =>
      this.report({
        lastError: String(error)
      })
    );

    this.scheduleDrain();
  }

  private scheduleDrain(){
    if(this.busy||this.drainTimer!==null)return;
    // Yield after the local-save receipt so keyboard/paint/input work does not
    // start behind a chain of sync microtasks. Existing leader/queue checks remain.
    if(typeof window==='undefined'){void this.drain();return;}
    this.drainTimer=setTimeout(()=>{
      this.drainTimer=null;
      if(this.started)void this.drain();
    },0);
  }

  private async drain() {
    if (this.busy || this.queueMaintenance || !this.online() || !this.cloudAllowed()) return;

    this.busy = true;
    // Every network pass starts with a clean transient error marker; failures
    // reported by receipt checks, pulls or pushes must not be overwritten by
    // a misleading new 'lastSuccessAt' timestamp.
    this.report({ running: true, lastError: null });

    try {
      while (
        this.requested &&
        this.started &&
        this.online() && this.cloudAllowed()
      ) {
        this.requested = false;

        // First receive other devices' committed changes. Otherwise every
        // ordinary offline edit tries to write against an obsolete version.
        const pulledFirst=!!this.remote.fetchAuthoritativeBootstrap;
        if(pulledFirst)await this.pullAllPages();
        if(!this.started||!this.cloudAllowed())break;
        // Only skip the second pull when no command could have written to
        // the server. Enqueues during this pass signal another drain iteration.
        const hasWork=typeof this.local.hasQueuedCommands==='function'
          ? await this.local.hasQueuedCommands() : (await this.local.pending()).length>0;
        if(hasWork){
          await this.confirmCommittedSettingsReceipts();
          await this.confirmCommittedAtomicPosReceipts();
          await this.recoverLegacyQueue();
          await this.recoverPartyOpeningConflicts();
          await this.reconcileConflicts();
          await this.pushPending();
        }else{
          this.recentlyPulledKeys.clear();
        }
        if(!pulledFirst||hasWork)await this.pullAllPages();
        await this.reconcileCanonicalWorkspaceSettings();
        await this.reconcileMissingAuthoritativeRecords();
      }

      await this.refreshCounts();

      if (this.state.pending === 0 && this.state.conflict === 0 && !this.state.lastError) {
        // Only an error-free pass with an empty local outbox is confirmed.
        // Archived historical work is separately disclosed, never claimed posted.
        this.report({lastSuccessAt:Date.now()});
      }
    } catch (error) {
      this.report({
        lastError: String(error)
      });
    } finally {
      this.busy = false;
      this.report({ running: false });

      if (this.requested && this.started) {
        this.scheduleDrain();
      }
    }
  }

  async refreshCounts() {
    const commands = await this.local.pending();

    // Existing test stubs and legacy sync clients might not expose the new
    // archive API. It is informational, never a prerequisite for sending.
    const archives=typeof this.local.listQuarantinedArchives==='function'
      ? await this.local.listQuarantinedArchives() : [];
    this.report({
      archived:archives.filter(x=>!x.reviewedAt).reduce((n,x)=>n+x.counts.quarantined,0),
      // Separate queued transport work from conflicts/rejections. Mixing them
      // made the dashboard's waiting count and success banners misleading.
      pending: commands.filter(c => c.status === 'pending').length,
      conflict: commands.filter(
        c => c.status !== 'pending'
      ).length
    });
  }

  private async confirmCommittedSettingsReceipts():Promise<void> {
    if(!this.remote.checkSettingsReceipts)return;
    const outstanding=(await this.local.pending()).filter(cmd=>
      cmd.changes.length===1 && cmd.changes[0].entity==='settings' &&
      ['global','workspace-settings'].includes(cmd.changes[0].id)
    );
    if(!outstanding.length)return;
    try {
      for(let i=0;i<outstanding.length;i+=24){
        const group=outstanding.slice(i,i+24);
        const proofs=await Promise.all(group.map(async cmd=>({
          id:cmd.id,fingerprint:await fingerprintSyncCommand(cmd),
        })));
        // Authentication + exact command fingerprint + owner + committed receipt
        // are verified on PostgreSQL BEFORE the browser removes anything.
        const verified=await this.remote.checkSettingsReceipts(proofs);
        if(verified.length){
          // A lost settings ACK does not justify downloading every invoice,
          // stock movement, attachment and journal in the workspace.
          // Resolve only the exact settings IDs from server-verified receipts.
          // Multiple receipts may share one ID: the latest authoritative
          // version must cover every acknowledged operation.
          if(this.remote.fetchRecordsById){
            const versions=new Map<string,number>();
            for(const proof of verified){
              for(const change of proof.changes||[]){
                if(change.entity!=='settings'||
                   !['global','workspace-settings'].includes(change.id)||
                   !Number.isSafeInteger(change.version)||change.version<1)
                  continue;
                versions.set(change.id,Math.max(versions.get(change.id)||0,change.version));
              }
            }
            if(versions.size){
              const records=await this.remote.fetchRecordsById(
                [...versions].map(([id,version])=>({entity:'settings',id,version}))
              );
              // Missing, inaccessible or stale records must NEVER clear the
              // durable outbox, even if the original receipt was found.
              for(const [id,version] of versions){
                if(!records.some(row=>row.entity==='settings'&&row.id===id&&
                  row.value!==null&&row.version>=version))
                  throw new Error('SETTINGS_VERIFIED_RECEIPT_TARGET_NOT_VISIBLE');
              }
              await this.local.installAuthoritativeSettingsRows(records);
            }
          }else if(this.remote.fetchAuthoritativeBootstrap){
            // Compatibility only for older transport mocks. The production
            // HTTP transport exposes the scoped records/resolve API.
            const snapshot=await this.remote.fetchAuthoritativeBootstrap();
            await this.local.installAuthoritativeSettingsRows(snapshot.records);
          }
        }
        // This IndexedDB transaction independently checks that the proven
        // authoritative versions were installed before removing each command.
        await this.local.acknowledgeVerifiedSettingsReceipts(verified);
      }
    }catch(error){
      // A receipt-check outage must never discard the queue or prevent sync of
      // unrelated financial records.
      this.report({lastError:'SETTINGS_RECEIPT_CHECK_FAILED: '+String(error)});
    }
  }

  /** Close stale POS conflicts only after the logged-in original actor has
   * cryptographically proven the exact command's committed PostgreSQL receipt.
   * This also covers cases where the local event cursor outran a lost ACK.
   */
  private async confirmCommittedAtomicPosReceipts():Promise<void>{
    if(!this.remote.checkAtomicPosReceipts)return;
    const outstanding=(await this.local.pending()).filter(cmd=>
      !cmd.documentRecovery && isNewAtomicPosSale(cmd) && mayProcessForCurrentActor(
        cmd,getCurrentSessionActorId(),secureLoginEnabled()
      )
    );
    if(!outstanding.length)return;
    try{
      for(let i=0;i<outstanding.length;i+=8){
        const group=outstanding.slice(i,i+8);
        const proofs=await Promise.all(group.map(async cmd=>({
          id:cmd.id,fingerprint:await fingerprintSyncCommand(cmd)
        })));
        const verified=await this.remote.checkAtomicPosReceipts(proofs);
        for(const receipt of verified){
          const original=group.find(cmd=>cmd.id===receipt.commandId);
          if(!original || !matchesCommittedAtomicPosReceipt(original,receipt))
            throw new Error('INVALID_VERIFIED_ATOMIC_POS_RECEIPT');
          // A verified receipt is stronger evidence than comparing old stock
          // snapshots: the server may have recalculated stock and party totals.
          await this.local.ack(receipt.commandId,receipt.changes,original);
          this.emitApplied(receipt.changes);
        }
      }
    }catch(error){
      // A receipt-check outage never blocks independent pending writes.
      this.report({lastError:'ATOMIC_POS_RECEIPT_CHECK_FAILED: '+String(error)});
    }
  }

  /** Evidence-based recovery across ALL entities, not a one-off invoice patch.
   * Identical authoritative state is confirmed without posting again;
   * disjoint non-financial contact edits are rebased using their saved base;
   * monetary, same-field and unknown-base differences stay visible for review.
   */
  private async recoverLegacyQueue():Promise<void>{
    if(!this.remote.fetchRecordsById)return;
    const actor=getCurrentSessionActorId();
    if(!secureLoginEnabled()||!actor)return;
    const queued=await this.local.pending();
    let legacySupported:boolean|undefined;
    for(const cmd of queued){
      if(!this.started||cmd.documentRecovery||isVoucherAmendmentIntent(cmd)||cmd.actorId!==actor)continue;
      const dependent=queued.some(other=>other.id!==cmd.id&&other.changes.some(c=>cmd.changes.some(x=>x.entity===c.entity&&x.id===c.id)));
      if(dependent)continue;
      try{
        if(this.remote.deleteConfirmedInvoice&&isLegacyInvoiceDelete(cmd,actor)&&cmd.retryAt<=Date.now()){
          if(legacySupported===undefined)legacySupported=await this.remote.supportsLegacyInvoiceDeleteRecovery?.()===true;
          if(!legacySupported)continue;
          const c=cmd.changes[0];
          const receipt=await this.remote.deleteConfirmedInvoice({commandId:cmd.id,invoiceId:c.id,expectedVersion:c.expectedVersion,confirmed:true,recoverLegacy:true},'invoices');
          const tombstone=receipt.changes?.find(r=>r.entity==='invoices'&&r.id===c.id);
          if(receipt.commandId!==cmd.id||!tombstone||tombstone.value!==null||tombstone.version<=c.expectedVersion)throw new Error('LEGACY_DELETE_RECEIPT_MISMATCH');
          await this.local.ack(cmd.id,receipt.changes,cmd);
          this.emitApplied(receipt.changes);
          continue;
        }
        if(cmd.status!=='pending'||!cmd.error||!cmd.changes.length||cmd.changes.length>80||
           cmd.changes.some(c=>c.entity!=='vouchers'||!c.value||c.expectedVersion<1))continue;
        const rows=await this.remote.fetchRecordsById(cmd.changes.map(c=>({entity:c.entity,id:c.id,version:c.expectedVersion})));
        const confirmed=planExactReceiptReplay(cmd,rows,actor,dependent);
        if(confirmed&&await this.local.reconcileAlreadyConfirmed(cmd.id,confirmed,'EXACT_PENDING_VOUCHER_STATE_VERIFIED')){
          this.emitApplied(confirmed.map(r=>({entity:r.entity,id:r.id,version:r.version,value:r.value})));
        }
      }catch(error){
        if(isLegacyInvoiceDelete(cmd,actor)){
          // Permanent authorization, version or accounting errors stay visible; do not retry indefinitely.
          const permanent=error instanceof PermanentSyncError||error instanceof VersionConflict;
          await this.local.markError(cmd.id,'rejected',permanent?('LEGACY_DELETE_RECOVERY_REVIEW: '+String(error)):String(cmd.error||'FINANCIAL_RECORD_REQUIRES_REVERSAL'),permanent?Number.MAX_SAFE_INTEGER:Date.now()+60000);
        }
        this.report({lastError:'LEGACY_QUEUE_RECOVERY: '+String(error)});
      }
    }
  }

  private async recoverPartyOpeningConflicts():Promise<void>{
    if(!this.remote.supportsPartyOpeningRebase)return;
    const candidates=(await this.local.pending()).filter(cmd=>isRecoverablePartyOpening(cmd)&&
      (!secureLoginEnabled()||!!cmd.actorId)&&
      mayProcessForCurrentActor(cmd,getCurrentSessionActorId(),secureLoginEnabled()));
    if(!candidates.length)return;
    let supported=false;
    try{supported=await this.remote.supportsPartyOpeningRebase();}catch{return;}
    if(!supported)return;
    for(const cmd of candidates)
      await this.local.scheduleVerifiedPartyOpeningRecovery(cmd.id,String(cmd.error||''));
  }

  private async reconcileConflicts():Promise<void>{
    const queued=await this.local.pending();
    const unresolved=queued.filter(c=>!isVoucherAmendmentIntent(c) && !c.documentRecovery && !c.invoiceRevision && !queuedSettlement(c) && (c.status==='conflict'||c.status==='rejected'));
    const pulledKeys=this.recentlyPulledKeys;
    this.recentlyPulledKeys=new Set<string>();
    if(!unresolved.length||
       (!this.remote.fetchAuthoritativeBootstrap&&!this.remote.fetchRecordsById))return;
    // Recheck only a new/changed blocked operation, an authenticated event
    // affecting one of its record IDs, or an explicit manual review. A daily
    // sale on an unrelated invoice must NEVER download the whole SQL workspace.
    const relevantServerChange=unresolved.some(cmd=>{
      // Shared inventory and debtor balance rows change during independent
      // sales. A conflicted atomic POS sale is uniquely identified by its
      // own invoice ID; unrelated stock movement is not proof of resolution.
      if(isNewAtomicPosSale(cmd) && cmd.atomicInvoiceId)
        return pulledKeys.has(recordKey('invoices',cmd.atomicInvoiceId));
      return cmd.changes.some(change=>
        pulledKeys.has(recordKey(change.entity,change.id)));
    });
    const identity=JSON.stringify([
      this.workspaceId,getCurrentSessionActorId(),
      ...unresolved.map(cmd=>[cmd.id,cmd.status,cmd.error||''])
    ]);
    const storageKey='lobnan_conflict_review_'+(this.local.coordinationKey??this.workspaceId);
    let previouslyReviewed=this.lastReviewedConflictSignature===identity;
    if(!previouslyReviewed && typeof sessionStorage!=='undefined'){
      try{previouslyReviewed=sessionStorage.getItem(storageKey)===identity;}
      catch{/* Storage access is not guaranteed on all browsers. */}
    }
    if(previouslyReviewed && !this.forceConflictReview && !relevantServerChange)return;
    this.forceConflictReview=false;
    // A conflict on a known record needs only the IDs in the blocked
    // command, not every financial document and attachment in PostgreSQL.
    // Preserve the full-bootstrap behavior for new records, tombstones,
    // oversized batches and legacy gateways: those situations require
    // stronger proof that a record ID is genuinely absent.
    const requested=new Map<string,RecordVersion>();
    for(const cmd of unresolved){
      for(const change of cmd.changes){
        const key=recordKey(change.entity,change.id);
        const earlier=requested.get(key);
        if(!earlier||earlier.version<change.expectedVersion)
          requested.set(key,{entity:change.entity,id:change.id,
            version:change.expectedVersion});
      }
    }
    const scoped=!!this.remote.fetchRecordsById &&
      !this.scopedConflictReadsUnsupported &&
      requested.size>0&&requested.size<=80 &&
      unresolved.every(cmd=>cmd.changes.length>0&&cmd.changes.every(c=>
        c.expectedVersion>=1&&c.value!==null));
    let authoritative:StoredRecord[];
    if(scoped&&this.remote.fetchRecordsById){
      try{
        const rows=await this.remote.fetchRecordsById([...requested.values()]);
        const byKey=new Map(rows.map(r=>[recordKey(r.entity,r.id),r]));
        // records/resolve omits deleted or unauthorized rows. Absence must
        // NEVER mean server-confirmed deletion or permission to retry an ID.
        if(byKey.size!==rows.length||[...requested].some(([key,ref])=>{
          const row=byKey.get(key);
          return !row||row.value===null||row.version<ref.version;
        })){
          this.report({lastError:'CONFLICT_SCOPED_RECORD_NOT_PROVEN_KEEP_OUTBOX'});
          this.lastReviewedConflictSignature=identity;
          if(typeof sessionStorage!=='undefined'){
            try{sessionStorage.setItem(storageKey,identity);}catch{}
          }
          return;
        }
        authoritative=rows;
      }catch(error){
        if(!/LOCAL_SYNC_HTTP_(404|405|501)/.test(String(error))||
           !this.remote.fetchAuthoritativeBootstrap)throw error;
        // Compatibility with an older SQL server: subsequent reviews use
        // the historical one-bootstrap path with no repeated failing probe.
        this.scopedConflictReadsUnsupported=true;
        authoritative=(await this.remote.fetchAuthoritativeBootstrap()).records;
      }
    }else{
      if(!this.remote.fetchAuthoritativeBootstrap)return;
      authoritative=(await this.remote.fetchAuthoritativeBootstrap()).records;
    }
    const index=new Map(authoritative.map(r=>[recordKey(r.entity,r.id),r]));
    let reviewFailed=false;
    let supportsRepairedAtomicPos:boolean|null=null;
    // Verify every harmless bystander in a rejected historical bulk snapshot
    // against authenticated PostgreSQL. Preserve the original queued command.
    try{await this.local.recordVerifiedRejectedBulkBystanders(unresolved,authoritative);}
    catch(error){reviewFailed=true;this.report({lastError:'BULK_BYSTANDER_PROOF_UNAVAILABLE: '+String(error)});}
    for(const cmd of unresolved){
      try{
      if(!this.started)return;
      // Different program users share a browser's IndexedDB database, but
      // only the original actor may reconcile or resend their own outbox.
      // Older untagged commands remain preserved for manual provenance review.
      if(!mayProcessForCurrentActor(cmd,getCurrentSessionActorId(),
         secureLoginEnabled()))continue;
      const keys=new Set(cmd.changes.map(c=>recordKey(c.entity,c.id)));
      const hasDependents=queued.some(other=>other.id!==cmd.id&&
        other.changes.some(c=>keys.has(recordKey(c.entity,c.id))));
      if(cmd.changes.length>1) {
        const confirmed=planAtomicCommandAlreadyConfirmed(cmd,index,hasDependents);
        if(confirmed){
          const settled=await this.local.reconcileAlreadyConfirmed(
            cmd.id,confirmed,'ATOMIC_SERVER_STATE_VERIFIED');
          if(settled)this.emitApplied(confirmed.map(r=>({
            entity:r.entity,id:r.id,version:r.version,value:r.value
          })));
        } else if(isRecoverableRejectedAtomicSale(cmd,
            index.has(recordKey('invoices',cmd.atomicInvoiceId||'')))){
          // Never retry if another local operation depends on the SAME
          // invoice/journal/movement. Shared existing stock and debtor rows
          // are independent under the server-authoritative atomic rebase.
          const trulyDependent=queued.some(other=>other.id!==cmd.id &&
            other.changes.some(c=>cmd.changes.some(original=>
              recordKey(c.entity,c.id)===recordKey(original.entity,original.id) &&
              !canIndependentSaleBypassKey(cmd,other,c.entity,c.id,
                index.get(recordKey(c.entity,c.id))?.version??0))));
          if(!trulyDependent){
            if(supportsRepairedAtomicPos===null){
              try{supportsRepairedAtomicPos=await this.remote.supportsAtomicPosRebase?.()===true;}
              catch{supportsRepairedAtomicPos=false;}
            }
            if(supportsRepairedAtomicPos &&
               await this.local.scheduleVerifiedAtomicRecovery(cmd.id,String(cmd.error||'')))
              this.requested=true;
          }
        }
        continue;
      }
      const change=cmd.changes[0];
      if(!change)continue;
      const key=recordKey(change.entity,change.id);
      // A *new, explicitly auto-coded* catalog record may have been refused
      // because an older running backend did not allocate a concurrent serial.
      // Once authenticated PostgreSQL proves that this exact record ID does
      // not exist, retry the ORIGINAL immutable command ID and payload once.
      // Only the server can choose the approved free code; no local renumber,
      // command duplication, deletion, journal changes, or owner bypass.
      const autoCodeRejected=isSafeAutoCodeRetryCandidate(
        cmd,index.has(key),hasDependents
      );
      if(autoCodeRejected){
        await this.local.markError(cmd.id,'pending','',0);
        this.requested=true;
        continue;
      }
      const record=index.get(key);
      const related=hasDependents;
      const plan=planConflictResolution(cmd,record||null,related);
      if(plan.kind==='already-confirmed'){
        const resolved=await this.local.reconcileAlreadyConfirmed(cmd.id,
          [plan.authoritative],plan.reason);
        if(resolved)this.emitApplied([{entity:plan.authoritative.entity,
          id:plan.authoritative.id,version:plan.authoritative.version,
          value:plan.authoritative.value}]);
      }else if(plan.kind==='rebase' && cmd.status==='conflict'){
        await this.local.rebaseContactChange(cmd.id,plan.authoritative,plan.merged);
      }
      }catch(error){
        // Only this old conflict needs extra review. Never stop unrelated sync.
        reviewFailed=true;
        this.report({lastError:'ISOLATED_CONFLICT_REVIEW_FAILED: '+cmd.id+': '+String(error)});
        continue;
      }
    }
    if(!reviewFailed){
      this.lastReviewedConflictSignature=identity;
      if(typeof sessionStorage!=='undefined'){
        try{sessionStorage.setItem(storageKey,identity);}
        catch{/* A failed optional cache must not interrupt queue safety. */}
      }
    }
  }

  private async pushPending() {
    const commands = await this.local.pending();

    const blocked = new Map<string,SyncCommand[]>();
    const block=(cmd:SyncCommand,keys:string[])=>{
      for(const key of keys)blocked.set(key,[...(blocked.get(key)||[]),cmd]);
    };
    const hasBlockingDependency=(cmd:SyncCommand)=>cmd.changes.some(change=>{
      const key=recordKey(change.entity,change.id);
      return (blocked.get(key)||[]).some(previous=>
        !canIndependentSaleBypassKey(previous,cmd,change.entity,change.id,change.expectedVersion));
    });
    for (const cmd of commands) {
      if (!this.started || !this.online()) return;
      const keys = cmd.changes.map(c => `${c.entity}\u001f${c.id}`);
      if(!mayProcessForCurrentActor(cmd,getCurrentSessionActorId(),
         secureLoginEnabled())){
        // Never send user A's cached operation under user B's bearer token.
        // Keep it on disk unchanged until the original user signs in.
        const proven=await this.local.confirmedBystanderKeys(cmd);
        block(cmd,keys.filter(k=>!proven.has(k)));
        this.report({lastError:'OUTBOX_WAITING_FOR_ORIGINAL_USER_SESSION'});
        continue;
      }
      if (cmd.status !== 'pending') {
        if (cmd.error?.startsWith('Superseded by')) continue;
        const proven=await this.local.confirmedBystanderKeys(cmd);
        block(cmd,keys.filter(k=>!proven.has(k)));
        this.report({ lastError: `Review required: ${cmd.status}: ${cmd.id}` });
        continue;
      }
      if (hasBlockingDependency(cmd)) continue;
      const refreshedSession=secureLoginEnabled() &&
        cmd.error?.includes('SESSION_LOGIN_REQUIRED') &&
        !!getCurrentSessionToken();
      if (cmd.retryAt > Date.now() && !refreshedSession) {
        // No network request happened. Distinguish waiting for exponential
        // transport backoff from a successful sync pass; the old code showed
        // SYNC_INCOMPLETE pending=1 error=none without explaining why.
        this.report({lastError:
          'OUTBOX_RETRY_BACKOFF_UNTIL '+new Date(cmd.retryAt).toISOString()+
          ' command='+cmd.id+(cmd.error?' previous='+cmd.error:'')});
        block(cmd,keys);
        continue;
      }

      try {
        const receipt = await this.remote.push(cmd);

        // A response for a different operation must never clear that operation.
        if(receipt.commandId!==cmd.id)throw new PermanentSyncError('SYNC_RECEIPT_COMMAND_MISMATCH');
        if(!completePartyOpeningReceipt(cmd,receipt.changes))throw new PermanentSyncError('PARTY_OPENING_RECEIPT_INCOMPLETE');
        const settlement=queuedSettlement(cmd);
        if(settlement&&!completeSettlementReceipt(settlement,receipt.changes))
          throw new PermanentSyncError('INCOMPLETE_VOUCHER_RECEIPT_REVIEW_REQUIRED');
        if(isVoucherAmendmentIntent(cmd)&&!await completeVoucherAmendmentReceipt(cmd,receipt.changes))throw new PermanentSyncError('VOUCHER_AMENDMENT_RECEIPT_INCOMPLETE');
        // ACK means a confirmed cloud transaction.
        await this.local.ack(
          receipt.commandId,
          receipt.changes,
          cmd.documentRecovery||isVoucherAmendmentIntent(cmd)?cmd:undefined
        );
        this.emitApplied(receipt.changes);
      } catch (error) {
        if (error instanceof VersionConflict) {
          await this.local.markError(
            cmd.id,
            'conflict',
            error.message
          );

          this.report({ lastError: error.message });
          // Re-read the authoritative snapshot in a fresh pass, then either
          // auto-confirm/rebase safely or retain the conflict for review.
          this.requested=true;
          block(cmd,keys);
          continue;
        }

        if (
          error instanceof PermanentSyncError ||
          isPermanentBackendError(error)
        ) {
          await this.local.markError(
            cmd.id,
            'rejected',
            String(error)
          );

          this.report({ lastError: String(error) });
          block(cmd,keys);
          continue;
        }

        const delay = Math.min(
          300000,
          1000 * Math.pow(
            2,
            Math.min(cmd.attempts, 8)
          )
        );

        await this.local.markError(
          cmd.id,
          'pending',
          String(error),
          Date.now() +
            delay +
            Math.floor(Math.random() * 500)
        );

        this.report({ lastError: String(error) });
        // Only this failed record is delayed. Other records are independent.
        block(cmd,keys);
        continue;
      }
    }
  }

  /**
   * Reconfirm shared branding, PDF header, business identity and preferences
   * from PostgreSQL independently of an old/missed local event cursor.
   * This is read-only on the server and leaves the outbox and cursor intact.
   */
  private async reconcileCanonicalWorkspaceSettings():Promise<void>{
    if(!this.remote.fetchCurrentWorkspaceSettings)return;
    const now=Date.now();
    if(now<this.settingsUnavailableUntil||
       now-this.lastSettingsCheckAt<this.settingsIntervalMs)return;
    this.lastSettingsCheckAt=now;
    try{
      // A different staff login must get a freshly permission-filtered view.
      const actor=secureLoginEnabled()?getCurrentSessionActorId():null;
      if(actor!==this.seenSettingsActor){
        this.seenSettings=null;
        this.seenSettingsActor=actor;
      }
      let current=await this.remote.fetchCurrentWorkspaceSettings(this.seenSettings);
      if(current.unchanged && current.id){
        // Do not trust only an in-memory revision after a local IndexedDB loss.
        const missing=await this.local.missingServerVersions([{
          entity:'settings',id:current.id,version:current.version
        }]);
        if(missing.length){
          current=await this.remote.fetchCurrentWorkspaceSettings(null);
        }
      }
      if(current.record){
        if(current.record.entity!=='settings'||
           !['global','workspace-settings'].includes(current.record.id)||
           current.record.version!==current.version)
          throw new Error('UNTRUSTED_SETTINGS_SNAPSHOT');
        await this.local.adoptAuthoritativeRecords([current.record]);
      }
      if(current.id && Number.isSafeInteger(current.version)&&current.version>0)
        this.seenSettings={id:current.id,version:current.version};
      else this.seenSettings=null;
    }catch(error){
      // Old backend (404), offline device or a missing permission must never
      // block POS writes or trigger an unsafe full financial snapshot.
      if(/LOCAL_SYNC_HTTP_404/.test(String(error)))
        this.settingsUnavailableUntil=Date.now()+15*60_000;
      console.warn('WORKSPACE_SETTINGS_REFRESH_RETRY_WITHOUT_DATA_LOSS',error);
    }
  }

  /** SQL is the source of truth even when the local event cursor looks
   * current. A five-minute key/version audit detects records silently absent
   * from IndexedDB, then downloads ONLY those exact IDs. Ordinary 2.5s head
   * polling and 30s sync never re-fetch full financial datasets.
   */
  private async reconcileMissingAuthoritativeRecords():Promise<void>{
    if(!this.remote.fetchRecordManifest || !this.remote.fetchRecordsById)return;
    const now=Date.now();
    if(now<this.manifestUnavailableUntil||
      now-this.lastManifestCheckAt<this.manifestIntervalMs)return;
    this.lastManifestCheckAt=now;
    try{
      const manifest=await this.remote.fetchRecordManifest();
      if(!Array.isArray(manifest.records)||!manifest.cursor)
        throw new Error('POSTGRES_RECORD_MANIFEST_MALFORMED');
      const localCursor=await this.local.cursor();
      if(Number.isSafeInteger(localCursor?.sequence) &&
         Number.isSafeInteger(manifest.cursor.sequence) &&
         manifest.cursor.sequence!<localCursor!.sequence!)
        throw new Error('POSTGRES_RECORD_MANIFEST_STALE');
      const missing=await this.local.missingServerVersions(manifest.records);
      let restored=0;
      for(let index=0;index<missing.length;index+=80){
        if(!this.started||!this.online())break;
        const keys=missing.slice(index,index+80);
        const requested=new Map(keys.map(k=>[recordKey(k.entity,k.id),k]));
        const rows=await this.remote.fetchRecordsById(keys);
        for(const row of rows){
          const wanted=requested.get(recordKey(row.entity,row.id));
          if(!wanted || row.version<wanted.version)
            throw new Error('POSTGRES_TARGETED_RESOLUTION_MISMATCH');
        }
        restored+=await this.local.adoptAuthoritativeRecords(rows);
      }
      this.report({
        lastRecordAuditAt:Date.now(),
        lastRecordMissingCount:missing.length,
        lastRecordRepairCount:restored
      });
      if(restored)console.info(
        'POSTGRES_SMART_RECONCILIATION_RESTORED',restored,'of',missing.length,
        'without clearing local cursor, accounts, invoices or outbox');
    }catch(error){
      // The UI may deploy ahead of the local Windows Node server. Missing
      // endpoint must NEVER block sales, invalidate a session, or discard writes.
      if(/LOCAL_SYNC_HTTP_404|INVALID_SERVER_REPLY/.test(String(error))){
        this.manifestUnavailableUntil=Date.now()+15*60_000;
        console.warn('POSTGRES_MANIFEST_BACKEND_UPDATE_REQUIRED',error);
      }else{
        console.warn('POSTGRES_SMART_RECONCILIATION_RETRY_WITHOUT_DATA_LOSS',error);
      }
    }
  }

  private async pullAllPages() {
    let cursor = await this.local.cursor();

    while (this.started && this.online()) {
      const page = await this.remote.pull(
        cursor,
        100
      );

      if (page.length === 0) break;

      // Commit small event groups to amortize full SQLite recovery mirrors.
      // Do not acknowledge, expose, or advance the cursor for an uncommitted group.
      const supportsBatch=typeof this.local.notifyAppliedChanges==='function';
      const batchSize=typeof this.local.applyEvents==='function'?8:1;
      const changedKeys: Array<{entity:StoredRecord['entity'];id:string}> = [];
      try {
        for(let offset=0;offset<page.length;offset+=batchSize){
          if(!this.started||!this.cloudAllowed())break;
          const group=page.slice(offset,offset+batchSize);
          if(typeof this.local.applyEvents==='function')await this.local.applyEvents(group,!supportsBatch);
          else await this.local.applyEvent(group[0],!supportsBatch);
          for(const event of group){
            for(const change of event.changes){
              this.recentlyPulledKeys.add(recordKey(change.entity,change.id));
              if(supportsBatch)changedKeys.push({entity:change.entity,id:change.id});
            }
            this.emitApplied(event.changes);
            cursor=event.cursor;
          }
          // Leave a browser task boundary between durable groups. Foreground
          // IDB transactions and keyboard/paint work can make progress.
          if(typeof window!=='undefined')await sleep(0);
        }
      } finally {
        if(supportsBatch&&changedKeys.length)this.local.notifyAppliedChanges(changedKeys);
      }
      if(!this.started||!this.cloudAllowed())break;

      if (page.length < 100) break;
    }
  }

  async syncNow(timeoutMs = 30000): Promise<SyncState> {
    if (!this.started) throw new Error('Synchronizer is not running');
    if (!this.cloudAllowed()) throw new Error('Reconciliation required before cloud synchronization');
    if (!this.online()) throw new Error('Offline: records are retained in IndexedDB until PostgreSQL sync resumes');
    // A follower tab is not allowed to report the leader's unknown cloud state as its own success.
    if (!this.state.isLeader) {
      this.coordChannel?.postMessage('REQUEST_SYNC');
      throw new Error('Another tab is the active sync leader; check the authoritative status there');
    }
    // An explicit operator request is not the periodic background poll:
    // retry only PENDING commands immediately, retaining their original IDs
    // for server-side idempotency. Never unquarantine conflicts/rejections.
    // Legacy in-memory test transports may not implement this new optional
    // durability helper; real LocalSyncDb always does.
    if(typeof this.local.releasePendingRetryDelays==='function')
      await this.local.releasePendingRetryDelays();
    const startedAt = Date.now();
    // Explicit user-requested sync may re-check previously reviewed conflicts.
    this.forceConflictReview=true;
    this.lastSettingsCheckAt=0;
    this.lastManifestCheckAt=0;
    this.requestSync();
    await sleep(0);
    while (this.busy || this.requested) {
      if (!this.started || Date.now() - startedAt > timeoutMs) {
        throw new Error('SYNC_TIMEOUT: no cloud confirmation was received');
      }
      await sleep(35);
    }
    await this.refreshCounts();
    const result = { ...this.state };
    if (result.pending || result.conflict || result.lastError ||
        !result.lastSuccessAt || result.lastSuccessAt < startedAt) {
      throw new Error(`SYNC_INCOMPLETE: pending=${result.pending} conflicts=${result.conflict} error=${result.lastError || 'none'}`);
    }
    return result;
  }

  async waitUntilIdle(
    timeoutMs = 10000
  ): Promise<void> {
    // A call immediately after start() used to report idle while drain()
    // had merely been scheduled, and could miss changes from another device.
    // Explicitly request a catch-up pass before observing quiescence.
    if (this.started && this.state.isLeader) this.requestSync();
    const start = Date.now();
    while (this.busy || this.requested) {
      if (Date.now() - start > timeoutMs) {
        throw new Error('Sync timeout');
      }
      await sleep(25);
    }
    // Let queued acknowledgement and onApplied callbacks settle.
    await sleep(0);
    if (this.busy || this.requested) {
      if (Date.now() - start > timeoutMs) throw new Error('Sync timeout');
      return this.waitUntilIdle(timeoutMs - (Date.now() - start));
    }
  }
}

function isPermanentBackendError(
  error: unknown
): boolean {
  const code = String(
    (error as any)?.code ?? ''
  );

  return (
    code === 'permission-denied' ||
    code === 'invalid-argument' ||
    code === 'failed-precondition'
  );
}
