import {isVoucherAmendmentIntent,validVoucherAmendmentPatch,completeVoucherAmendmentReceipt} from './voucherAmendmentIntent';
import {isRecoverablePartyOpening} from './partyOpeningRecovery';
import {recoveryTargets,recoveryKind,assertRecoveryDependencies,type RecoveryTarget,type RecoveryInspection} from './documentRecovery';
import {isValidVoucherDate,INVALID_VOUCHER_DATE_MESSAGE} from '../utils/voucherDate';
import {prepareSettlementDateCorrection,rejectedSettlementWithInvalidDate,assertNoSettlementCorrectionDependencies} from './settlementDateCorrection';
import {queuedSettlement,matchesPendingSettlement,completeSettlementReceipt} from './queuedSettlement';
import {preparePrintRetry} from './queueSafety';
import {workspacePublication} from '../utils/workspaceSettingsSync';
import type {BusinessSettings,SystemUser} from '../types';
import {
  AppliedChange, EntityName, JsonObject, LocalView,
  ProposedChange, VersionedChange, RecordVersion, recordKey, ServerCursor,
  ServerEvent, StoredRecord, SyncCommand,
  toJsonObject, validateChanges
} from './types';
import {type VerifiedSettingsReceipt} from './settingsPatch';
import {projectLocalVisibleRecords} from './localVisibleProjection';
import {getCurrentSessionActorId,getCurrentSessionProfile,getCurrentSessionToken,invalidateSession,sameAccess,sameRoleAccess,secureLoginEnabled} from '../services/secureAuth';
import {isProtectedRejectedBulkPartySnapshot,isVerifiedRejectedBulkBystander,rejectedBulkBystanderKey} from './rejectedBulkBystanders';
import {planBlockedCommandQuarantine} from './blockedQueueQuarantine';
import {previewConfirmedQuantities,isVerifiedQuantityConfirmationReceipt,type ConfirmedQuantityServerProof} from './quantityConfirmationProof';
import {planExactReceiptReplay} from './safeQueueRecovery';
import {canIndependentSaleBypassKey,isNewAtomicPosSale} from './atomicRecoveryPolicy';
import {hydrateFromPinnedSqlite,mirrorCompletedTransaction} from './desktopSqliteMirror';
import {durableWriteTransaction} from './durableWriteTransaction';
import {classifyAuditCommandProof, type AuditCommandProof} from './auditReceiptProof';

const DB_VERSION = 3;
const RECORDS = 'records';
const OUTBOX = 'outbox';
const META = 'meta';
const RECEIPTS = 'receipts';
const QUARANTINE_PREFIX='quarantined-outbox-v1-';
type QuarantinedOutboxArchive={id:string;workspaceId:string;resolution:string;originalCommands:SyncCommand[]};
const CURSOR_KEY = 'serverCursor';
const VERIFIED_EMPLOYEE_ROSTER_KEY = 'verifiedEmployeeRosterV1';
const VERIFIED_OFFLINE_ACTOR_KEY = 'verifiedOfflineActorV1';
const ACCOUNT_BOOTSTRAP_KEY='accountScopedBootstrapV1';
const SCOPE_REFRESH_KEY='accountScopeRefreshRequiredV1';

/** Identifies one record whose local visible projection may have changed.
 * IDs only: never broadcast financial values or credentials between tabs.
 */
export type SyncRecordRef = Readonly<{entity:EntityName;id:string}>;

function request<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function completed(tx: IDBTransaction,scope:'all'|'enqueue'='all'): Promise<void> {
  const result=new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () =>
      reject(tx.error ?? new Error('Transaction aborted'));
    tx.onerror = () =>
      reject(tx.error ?? new Error('Transaction failed'));
  });
  // Browser sessions remain IndexedDB-only. Installed Windows must confirm
  // the pinned SQLite mirror before returning local-save success.
  return result.then(()=>mirrorCompletedTransaction(tx,scope));
}

export class LocalSyncDb {
  private dbPromise: Promise<IDBDatabase>;
  private desktopHydration: Promise<void>|null=null;
  private disposed = false;
  private readonly databaseName: string;
  private listeners = new Set<(recordsChanged: boolean, keys?: readonly SyncRecordRef[]) => void>();
  private channel: BroadcastChannel | null = null;

  constructor(private workspaceId: string, namespace = 'lobnan-offline-v1',private readonly ownerActorId?:string) {
    if (!workspaceId || /[/\u001f]/.test(workspaceId)) {
      throw new Error('Invalid workspace ID');
    }

    this.databaseName = `${namespace}-${workspaceId}`;
    this.dbPromise = this.openDatabase();

    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(`lobnan-sync-${ownerActorId?this.databaseName:workspaceId}`);
      this.channel.onmessage = event => {
        if(event.data?.scopeInvalidated===true&&this.ownerActorId===getCurrentSessionActorId()){
          invalidateSession(getCurrentSessionToken());
          return;
        }
        // Outbox retry metadata is not a change to any accounting record.
        const recordsChanged = event.data?.recordsChanged !== false;
        const keys = Array.isArray(event.data?.keys) &&
          event.data.keys.every((r:unknown) =>
            !!r && typeof r === 'object' &&
            typeof (r as SyncRecordRef).entity === 'string' &&
            typeof (r as SyncRecordRef).id === 'string')
          ? event.data.keys as SyncRecordRef[] : undefined;
        for (const fn of this.listeners) fn(recordsChanged, keys);
      };
    }
  }

  get coordinationKey(){return this.ownerActorId?this.databaseName:this.workspaceId;}

  private openDatabase(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const r = indexedDB.open(
        this.databaseName,
        DB_VERSION
      );
      let failed=false;
      const fail=(error:unknown)=>{if(!failed){failed=true;reject(error);}};

      r.onupgradeneeded = () => {
        const db = r.result;
        const tx = r.transaction!;
        if(failed){tx.abort();return;}

        const records = db.objectStoreNames.contains(RECORDS)
          ? tx.objectStore(RECORDS)
          : db.createObjectStore(RECORDS, {
              keyPath: 'key'
            });

        if (!records.indexNames.contains('byEntity')) {
          records.createIndex('byEntity', 'entity');
        }
        // Key-only IndexedDB cursors expose [entity,version] + primary key
        // without cloning large invoice/item/photo JSON payloads.
        if (!records.indexNames.contains('byEntityVersion')) {
          records.createIndex('byEntityVersion', ['entity','version']);
        }

        if (!db.objectStoreNames.contains(OUTBOX)) {
          db.createObjectStore(OUTBOX, {
            keyPath: 'id'
          });
        }

        if (!db.objectStoreNames.contains(META)) {
          db.createObjectStore(META, {
            keyPath: 'key'
          });
        }

        if (!db.objectStoreNames.contains(RECEIPTS)) {
          db.createObjectStore(RECEIPTS, {
            keyPath: 'id'
          });
        }
      };

      r.onsuccess = () => {
        // A blocked/abandoned request must not leak an IndexedDB connection.
        if(failed||this.disposed){r.result.close();fail(Error('LOCAL_STORAGE_SESSION_CLOSED'));return;}
        r.result.onversionchange = () => {
          r.result.close();
          if (!this.disposed) {
            this.desktopHydration=null;
            this.dbPromise = this.openDatabase();
          }
        };
        resolve(r.result);
      };

      r.onerror = () => fail(r.error);
      r.onblocked = () => fail(Error('INDEXEDDB_OPEN_BLOCKED'));
    });
  }

  // Probe only an empty readonly transaction. If this cached connection
  // closed because of browser lifecycle or a database upgrade, reopen it.
  // Never automatically replay any partially executed financial write.
  private assertOwner(){
    if(this.ownerActorId&&(this.ownerActorId!==getCurrentSessionActorId()||!getCurrentSessionToken()))
      throw Error('SESSION_LOGIN_REQUIRED');
  }
  private async getDb(): Promise<IDBDatabase> {
    this.assertOwner();
    if (this.disposed) throw new Error('LOCAL_STORAGE_SESSION_CLOSED');
    const db = await this.dbPromise;
    if(!this.desktopHydration)
      this.desktopHydration=hydrateFromPinnedSqlite(db);
    // All desktop reads and writes wait for recovery/identity checks.
    await this.desktopHydration;
    this.assertOwner();
    try {
      const probe = db.transaction(META, 'readonly');
      probe.abort();
      return db;
    } catch (error) {
      if (!(error instanceof DOMException) ||
          !['InvalidStateError', 'TransactionInactiveError'].includes(error.name)) throw error;
      db.close();
      this.desktopHydration=null;
      this.dbPromise = this.openDatabase();
      return this.getDb();
    }
  }

  private changed(recordsChanged = true, keys?: readonly SyncRecordRef[]) {
    for (const fn of this.listeners) fn(recordsChanged, keys);
    this.channel?.postMessage({ recordsChanged, ...(keys?.length ? {
      keys:keys.map(({entity,id})=>({entity,id}))
    } : {}) });
  }

  /** Announce a fully committed batch; safe to use only after IDB transactions complete. */
  notifyAppliedChanges(keys: readonly SyncRecordRef[]): void {
    if(keys.length) this.changed(true,keys);
  }

  subscribe(fn: (recordsChanged: boolean, keys?: readonly SyncRecordRef[]) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  async close(): Promise<void> {
    this.channel?.close();
    this.disposed = true;
    (await this.dbPromise).close();
  }

  /** Read the row and pending writes from one consistent local snapshot.
   * No FIFO sort or second transaction is needed for an existence check. */
  async invoiceEditSnapshot(id:string) {
    const db=await this.getDb();
    const tx=db.transaction([RECORDS,OUTBOX],'readonly');
    const [record,commands]=await Promise.all([
      request<StoredRecord|undefined>(tx.objectStore(RECORDS).get(recordKey('invoices',id))),
      request<SyncCommand[]>(tx.objectStore(OUTBOX).getAll())
    ]);
    return {record,pending:commands.some(cmd=>cmd.changes.some(c=>c.entity==='invoices'&&c.id===id))};
  }

  async confirmedInvoice(id: string): Promise<StoredRecord | undefined> {
    const db = await this.getDb();
    return request(db.transaction(RECORDS).objectStore(RECORDS).get(recordKey('invoices', id)));
  }

  async enqueue(
    changes: ProposedChange[],
    commandId: string = crypto.randomUUID(),
    atomicInvoiceId?: string,
    revisionVersion?: number,
    expectedValues?: ReadonlyMap<string,JsonObject|null>
  ): Promise<SyncCommand> {
    validateChanges(changes);
    if (revisionVersion !== undefined && (atomicInvoiceId || changes.length !== 1 ||
        changes[0].entity !== 'invoices' || !changes[0].value ||
        !Number.isSafeInteger(revisionVersion) || revisionVersion < 1)) {
      throw new Error('INVALID_INVOICE_REVISION_REQUEST');
    }

    if (!/^[a-zA-Z0-9_-]{8,128}$/.test(commandId)) {
      throw new Error('Invalid command ID');
    }

    const actorId=this.ownerActorId||(secureLoginEnabled()?getCurrentSessionActorId():undefined);
    const safeChanges = changes.map(c => ({
      ...c,
      value: c.value === null
        ? null
        : toJsonObject(c.value)
    }));

    const amendment=isVoucherAmendmentIntent({id:commandId,changes:safeChanges as SyncCommand['changes']});
    if(amendment&&(!/^vam-[a-zA-Z0-9-]{1,100}$/.test(commandId)||safeChanges.length!==1||safeChanges[0].entity!=='vouchers'||!safeChanges[0].value||!validVoucherAmendmentPatch(safeChanges[0].value._voucherAmendmentIntentV1)||atomicInvoiceId||revisionVersion!==undefined||!actorId))throw Error('INVALID_VOUCHER_AMENDMENT_INTENT');
    // Validate the unnumbered settlement at the durable boundary too, not
    // only in the editor. No extra storage transaction or network request.
    if(commandId.startsWith('receipt-post-')&&safeChanges.some(c=>c.entity==='vouchers'&&
        (c.value?.voucherNumber==='AUTO-RECEIPT'||c.value?.voucherNumber==='AUTO-PAYMENT')&&
        !isValidVoucherDate(c.value?.date)))throw Error(INVALID_VOUCHER_DATE_MESSAGE);

    const db = await this.getDb();
    const tx = durableWriteTransaction(db,[RECORDS, OUTBOX, RECEIPTS]);
    const done = completed(tx,'enqueue');

    try {
      const receipt = await request(
        tx.objectStore(RECEIPTS).get(commandId)
      ) as any;

      if (receipt) {
        if (
          JSON.stringify(receipt.requestChanges) !==
          JSON.stringify(safeChanges)
        ) {
          throw new Error('Command ID reused');
        }

        await done;

        return {
          id: commandId,
          workspaceId: this.workspaceId,
          changes: [],
          createdAt: 0,
          attempts: 0,
          retryAt: 0,
          status: 'pending'
        };
      }

      // IndexedDB point lookups: do not read the entire accounting database for every save.
      const outbox = await request(
        tx.objectStore(OUTBOX).getAll()
      ) as SyncCommand[];

      const queued = [...outbox].sort(
        (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)
      );
      // IndexedDB write transactions serialize enqueues, but Date.now()
      // has millisecond resolution. Two accepted commands in the same ms
      // must NOT be reordered later by their random UUIDs. Advance this
      // locally persisted timestamp within the existing atomic transaction.
      const lastQueuedAt = queued.length ? queued[queued.length-1].createdAt : 0;
      if(!Number.isSafeInteger(lastQueuedAt)||lastQueuedAt<0)
        throw new Error('LOCAL_OUTBOX_TIMESTAMP_INVALID_REVIEW');
      const nextCreatedAt=Math.max(Date.now(),lastQueuedAt+1);
      if(!Number.isSafeInteger(nextCreatedAt))
        throw new Error('LOCAL_OUTBOX_TIMESTAMP_OVERFLOW');
      const earlier = queued.find(c => c.id === commandId);
      if (earlier) {
        if(earlier.status!=='pending')throw Error('LOCAL_COMMAND_REQUIRES_REVIEW');
        if(earlier.actorId&&earlier.actorId!==getCurrentSessionActorId())
          throw Error('LOCAL_COMMAND_ACTOR_MISMATCH');
        const prior = earlier.changes.map(({ expectedVersion, ...rest }) => rest);
        if (JSON.stringify(prior) !== JSON.stringify(safeChanges)) {
          throw new Error('Command payload mismatch');
        }
        await done;
        return earlier;
      }

      // Check concurrent submissions inside the same transaction, including
      // submissions from another tab after the form's previous read.
      if(commandId.startsWith('receipt-post-')&&safeChanges.length===1&&safeChanges[0].entity==='vouchers'){
        const voucher=safeChanges[0].value;
        if(voucher&&queued.some(cmd=>matchesPendingSettlement(cmd,voucher)))
          throw Error('يوجد سند مطابق بانتظار المزامنة أو المراجعة. راجع الطابور قبل تكرار الحفظ.');
      }

      // Other independent atomic sales may share existing SQL stock/debtor rows.
      // Never reinterpret an older invoice as a dependency on this NEW invoice.
      const incomingAtomic={atomicInvoiceId,changes:safeChanges};
      // Queue reads together in the SAME durable transaction. Preserve
      // FIFO ordering and every revision, dependency and comparison check.
      const keys=new Set(safeChanges.map(c=>recordKey(c.entity,c.id)));
      const invoiceKey=atomicInvoiceId&&isNewAtomicPosSale(incomingAtomic)
        ?recordKey('invoices',atomicInvoiceId):null;
      if(invoiceKey)keys.add(invoiceKey);
      const store=tx.objectStore(RECORDS);
      const rows=new Map(await Promise.all(Array.from(keys,async key=>
        [key,await request(store.get(key)) as StoredRecord|undefined] as const)));
      const safelyNewAtomic=!!invoiceKey&&!rows.get(invoiceKey);
      const byKey=new Map<string,SyncCommand[]>();
      for(const op of queued){
        for(const change of op.changes){
          const key=recordKey(change.entity,change.id);
          if(!keys.has(key))continue;
          const list=byKey.get(key);
          if(!list)byKey.set(key,[op]);
          else if(list[list.length-1]!==op)list.push(op);
        }
      }
      const versions = new Map<string, number>();
      const bases = new Map<string, StoredRecord | null>();
      for (const c of safeChanges) {
        const key = recordKey(c.entity, c.id);
        const row=rows.get(key);
        const matching=byKey.get(key)??[];
        if(c.entity==='vouchers'&&(amendment||matching.some(isVoucherAmendmentIntent))){
          if(matching.length)throw Error('VOUCHER_HAS_PENDING_LOCAL_CHANGES_REVIEW_FIRST');
          if(!row?.value||row.version<1||!amendment)throw Error('VOUCHER_AMENDMENT_BASELINE_REQUIRED');
          const {_voucherAmendmentIntentV1,...baseline}=c.value!;
          if(JSON.stringify(baseline)!==JSON.stringify(row.value))throw Error('VOUCHER_CONCURRENT_MODIFICATION_REOPEN');
        }
        // A financial invoice revision has a separate authoritative
        // PostgreSQL contract. Its pending/rejected command must not be
        // followed by a generic invoice snapshot write, which could
        // overwrite monetary changes once the revision is approved.
        // This check uses the outbox already loaded in this transaction.
        if(c.entity==='invoices' && revisionVersion===undefined &&
           matching.some(op=>op.invoiceRevision))
          throw new Error('INVOICE_HAS_PENDING_FINANCIAL_REVISION_REVIEW_FIRST');
        if (revisionVersion !== undefined) {
          if (matching.length) throw new Error('INVOICE_HAS_PENDING_LOCAL_CHANGES_REVIEW_FIRST');
          if (row?.version !== revisionVersion) throw new Error('INVOICE_CONCURRENT_MODIFICATION_REOPEN');
        }
        const independent=(op:SyncCommand)=>safelyNewAtomic &&
          canIndependentSaleBypassKey(op,incomingAtomic,c.entity,c.id,row?.version??0);
        // A newer edit must NEVER bury an unresolved edit of this record.
        // Independent records can continue syncing normally.
        // Only a per-party, server-proven no-op within an old rejected bulk
        // snapshot may be bypassed. Every other conflict stays protected.
        for(const op of matching.filter(entry=>entry.status!=='pending')){
          if(independent(op))continue;
          if(!isProtectedRejectedBulkPartySnapshot(op))
            throw new Error(`RECORD_HAS_UNRESOLVED_CONFLICT: ${key}`);
          const proof=await request(tx.objectStore(RECEIPTS).get(
            rejectedBulkBystanderKey(op.id,c.id))) as any;
          if(proof?.resolution!=='SERVER_VERIFIED_BULK_PARTY_BYSTANDER'||
            proof.originalCommandId!==op.id||proof.recordId!==c.id||
            proof.entity!==c.entity)
            throw new Error(`RECORD_HAS_UNRESOLVED_CONFLICT: ${key}`);
        }
        const pendingForRecord = matching.filter(op => op.status === 'pending' && !independent(op));
        // Repeated identical updates while still pending should not generate extra cloud writes.
        const mostRecent = pendingForRecord[pendingForRecord.length - 1];
        if(expectedValues?.has(key)){
          const latest=mostRecent?.changes.find(change=>recordKey(change.entity,change.id)===key);
          const visible=latest&&latest.expectedVersion>=(row?.version??0)?latest.value:row?.value??null;
          if(JSON.stringify(visible)!==JSON.stringify(expectedValues.get(key)))
            throw new Error('PURCHASE_CONCURRENT_MODIFICATION_REOPEN');
        }
        if (mostRecent && safeChanges.length === 1 && mostRecent.changes.length === 1 &&
            JSON.stringify(mostRecent.changes[0].value) === JSON.stringify(c.value)) {
          await done;
          return mostRecent;
        }
        versions.set(key, (row?.version ?? 0) + pendingForRecord.length);
        // Never invent a server baseline when another local write is queued.
        bases.set(key,pendingForRecord.length===0 ? (row??null) : null);
      }
      const versioned = safeChanges.map(c => ({
        ...c,
        expectedVersion: versions.get(recordKey(c.entity, c.id)) ?? 0
      }));

      const cmd: SyncCommand = {
        id: commandId,
        workspaceId: this.workspaceId,
        ...(actorId ? {actorId} : {}),
        ...(revisionVersion !== undefined ? {invoiceRevision: true as const} : {}),
        ...(atomicInvoiceId ? { atomicInvoiceId } : {}),
        changes: versioned,
        baseRecords: safeChanges.map(change=>bases.get(recordKey(change.entity,change.id))??null),
        createdAt: nextCreatedAt,
        attempts: 0,
        retryAt: 0,
        status: 'pending'
      };

      this.assertOwner();
      tx.objectStore(OUTBOX).add(cmd);

      await done;
      this.changed(true,safeChanges);
      return cmd;
    } catch (error) {
      try { tx.abort(); } catch {}
      await done.catch(() => {});
      throw error;
    }
  }

  /** Retry the exact rejected quotation request after the server fix.
   * No rebasing, no deletion and no change to any financial record. */
  async retryRejectedQuotationRevision(commandId:string){
    const db=await this.getDb();
    const tx=durableWriteTransaction(db,[RECORDS,OUTBOX]);
    const done=completed(tx);
    try{
      const outbox=tx.objectStore(OUTBOX);
      const cmd=await request(outbox.get(commandId)) as SyncCommand|undefined;
      const change=cmd?.changes[0];
      if(!cmd?.invoiceRevision || cmd.status!=='rejected'||cmd.changes.length!==1||
         !cmd.actorId||cmd.actorId!==getCurrentSessionActorId()||
         change?.entity!=='invoices'||change.value?.workflowStatus!=='quotation'||
         !/INVOICE_REVISION_BASELINE_NEEDS_RECONCILIATION|تحتاج مطابقة محاسبية قبل السماح بتعديل مالي/.test(String(cmd.error||'')))
        throw new Error('هذا الطلب ليس تعديل عرض سعر مرفوضًا بسبب المطابقة.');
      const row=await request(tx.objectStore(RECORDS).get(recordKey('invoices',change.id))) as StoredRecord|undefined;
      if(!row?.value||row.version!==change.expectedVersion||row.value.workflowStatus!=='quotation'||row.value.isAccountingPosted!==false)
        throw new Error('تغيرت النسخة المركزية أو أن المستند ليس عرض سعر غير مرحّل. يلزم المراجعة.');
      outbox.put({...cmd,status:'pending',retryAt:0,attempts:0,error:undefined});
      await done;
      this.changed(true,cmd.changes);
    }catch(error){try{tx.abort();}catch{}await done.catch(()=>{});throw error;}
  }

  /** Re-send exactly the same financially protected revision after upgrading
   * a server that previously rejected employee/supplier settlement changes.
   * Never rebase, renumber, recreate, or change any invoice/treasury amounts. */
  async retryRejectedCounterpartySettlementRevision(commandId:string){
    const db=await this.getDb();
    const tx=durableWriteTransaction(db,[RECORDS,OUTBOX]);
    const done=completed(tx);
    try{
      const outbox=tx.objectStore(OUTBOX);
      const cmd=await request(outbox.get(commandId)) as SyncCommand|undefined;
      const change=cmd?.changes[0];
      if(!cmd?.invoiceRevision||cmd.status!=='rejected'||cmd.changes.length!==1||
         !cmd.actorId||cmd.actorId!==getCurrentSessionActorId()||
         change?.entity!=='invoices'||!change.value||
         !/(NON_CUSTOMER_INVOICE_PAYMENT_REQUIRES_COUNTERPARTY_SETTLEMENT|ATOMIC_POS_GENERAL_LEDGER_ACCOUNT_MISSING_OR_DUPLICATED)/.test(String(cmd.error||'')))
        throw new Error('لا يمكن استعادة هذا الأمر: يجب أن يكون تصحيح فاتورة مرحّلة مرفوضًا بسبب خلل تم إصلاحه وأن يخص المستخدم الحالي.');
      const row=await request(tx.objectStore(RECORDS).get(recordKey('invoices',change.id))) as StoredRecord|undefined;
      if(!row?.value||row.version!==change.expectedVersion||row.value.isAccountingPosted!==true||
         row.value.id!==change.id||row.value.invoiceNumber!==change.value.invoiceNumber)
        throw new Error('تغيرت النسخة المركزية أو هوية الفاتورة. لا يجوز إعادة المحاولة قبل مطابقة PostgreSQL.');
      outbox.put({...cmd,status:'pending',retryAt:0,attempts:0,error:undefined});
      await done;
      this.changed(true,cmd.changes);
    }catch(error){try{tx.abort();}catch{}await done.catch(()=>{});throw error;}
  }

  async resolveReviewedRevision(commandId: string, reviewedVersion: number, useLocal: boolean) {
    const db = await this.getDb();
    const tx = durableWriteTransaction(db,[RECORDS, OUTBOX, RECEIPTS]);
    const done = completed(tx);
    try {
      const outbox = tx.objectStore(OUTBOX);
      const cmd = await request(outbox.get(commandId)) as SyncCommand | undefined;
      if (!cmd?.invoiceRevision || cmd.status !== 'conflict' ||
          (secureLoginEnabled() && (!cmd.actorId || cmd.actorId !== getCurrentSessionActorId())))
        throw new Error('تعذر العثور على تعديل متعارض لهذا الحساب.');
      const change = cmd.changes[0];
      const row = await request(tx.objectStore(RECORDS).get(recordKey('invoices', change.id))) as StoredRecord;
      if (!row?.value || row.version !== reviewedVersion || row.version <= change.expectedVersion)
        throw new Error('تغيرت نسخة الفاتورة. حدّث المزامنة وراجعها مجدداً.');
      tx.objectStore(RECEIPTS).put({id: cmd.id, reviewedCommand: cmd, reviewedVersion, useLocal});
      outbox.delete(cmd.id);
      if (useLocal) {
        outbox.add({...cmd, id: crypto.randomUUID(), createdAt: Date.now(), retryAt: 0, attempts: 0,
          status: 'pending', error: undefined, baseRecords: [row],
          changes: [{...change, expectedVersion: reviewedVersion}]});
      }
      await done;
      this.changed(true,cmd.changes);
    } catch (error) {
      try { tx.abort(); } catch {}
      await done.catch(() => {});
      throw error;
    }
  }

  /** Read-only, exact per-command audit proof. A local history entry with
   * status=success only proves that IndexedDB accepted its enqueue request.
   * Require a durable acknowledged receipt covering this SAME entity/id.
   * Never mark old entries green from a zero queue or matching document name.
   */
  async inspectAuditProofs(
    entries: readonly {commandId: string; entity: string; documentId: string}[]
  ): Promise<Record<string, AuditCommandProof>> {
    const result: Record<string, AuditCommandProof> = {};
    const valid = entries.filter(entry => entry.commandId && entry.entity && entry.documentId);
    if (!valid.length) return result;
    const db = await this.getDb();
    const tx = db.transaction([OUTBOX, RECEIPTS], 'readonly');
    const pending = tx.objectStore(OUTBOX);
    const receipts = tx.objectStore(RECEIPTS);
    // Start all IndexedDB requests before awaiting: avoid closing an idle tx.
    const rows = await Promise.all(valid.map(async entry => {
      const [receipt, cmd] = await Promise.all([
        request(receipts.get(entry.commandId)) as Promise<{
          requestChanges?: {entity:string;id:string}[];
          changes?: {entity:string;id:string;version:number}[];
        } | undefined>,
        request(pending.get(entry.commandId)) as Promise<SyncCommand | undefined>
      ]);
      return {entry,receipt,cmd};
    }));
    for (const {entry,receipt,cmd} of rows) {
      result[entry.commandId] = classifyAuditCommandProof(entry, receipt, cmd);
    }
    return result;
  }

  /** Preserve exactly the rejected request and change ONLY its date in one
   * durable transaction. No accounting records are modified here and no
   * server receipt is fabricated. The dedicated server route proves absence
   * of prior effects and posts atomically. */
  async correctRejectedSettlementDate(expected:SyncCommand,date:string):Promise<void>{
    const db=await this.getDb();
    const tx=durableWriteTransaction(db,[OUTBOX,RECEIPTS]);
    const done=completed(tx);
    try{
      const outbox=tx.objectStore(OUTBOX),receipts=tx.objectStore(RECEIPTS);
      const [cmd,all,receipt,audit,archives]=await Promise.all([
        request(outbox.get(expected.id)) as Promise<SyncCommand|undefined>,
        request(outbox.getAll()) as Promise<SyncCommand[]>,
        request(receipts.getKey(expected.id)),
        request(receipts.getKey('settlement-date-correction-'+expected.id)),
        request(receipts.getAll(IDBKeyRange.bound(QUARANTINE_PREFIX,QUARANTINE_PREFIX+'\uffff'))) as Promise<QuarantinedOutboxArchive[]>
      ]);
      if(!cmd||cmd.workspaceId!==this.workspaceId||JSON.stringify(cmd)!==JSON.stringify(expected)||receipt!==undefined||audit!==undefined)
        throw Error('تغيرت العملية أو سبق تأكيدها. حدّث الطابور وراجع السند.');
      const corrected=prepareSettlementDateCorrection(cmd,date,getCurrentSessionActorId());
      assertNoSettlementCorrectionDependencies([...all,...this.archivedCommandsForCorrection(archives)],cmd,corrected);
      receipts.add({id:'settlement-date-correction-'+cmd.id,
        resolution:'LOCAL_SETTLEMENT_DATE_CORRECTION_REQUEST_NOT_SERVER_COMMITTED',
        originalCommand:cmd,correctedDate:date,at:new Date().toISOString()});
      outbox.put(corrected);
      await done;
      this.changed(false,cmd.changes);
    }catch(error){try{tx.abort()}catch{}await done.catch(()=>{});throw error;}
  }

  private validCorrectionArchive(archive:QuarantinedOutboxArchive|undefined,archiveId:string):archive is QuarantinedOutboxArchive{
    return !!archive&&archiveId.startsWith(QUARANTINE_PREFIX)&&archive.id===archiveId&&
      archive.workspaceId===this.workspaceId&&archive.resolution==='OPERATOR_QUARANTINED_NOT_SERVER_COMMITTED'&&
      Array.isArray(archive.originalCommands);
  }

  private archivedCommandsForCorrection(archives:QuarantinedOutboxArchive[]):SyncCommand[]{
    return archives.filter(a=>this.validCorrectionArchive(a,a.id)).flatMap(a=>a.originalCommands);
  }

  /** Read only the selected archive, on explicit operator request. Neither
   * ordinary synchronization nor startup reads archived financial payloads. */
  async listArchivedSettlementDateCandidates(archiveId:string):Promise<SyncCommand[]>{
    const actor=getCurrentSessionActorId();
    if(!actor)return [];
    const db=await this.getDb(),tx=db.transaction([OUTBOX,RECEIPTS],'readonly');
    const outbox=tx.objectStore(OUTBOX),receipts=tx.objectStore(RECEIPTS);
    const archive=await request(receipts.get(archiveId)) as QuarantinedOutboxArchive|undefined;
    if(!this.validCorrectionArchive(archive,archiveId))return [];
    const eligible=archive.originalCommands.filter(cmd=>cmd.workspaceId===this.workspaceId&&
      cmd.actorId===actor&&rejectedSettlementWithInvalidDate(cmd));
    const checks=await Promise.all(eligible.map(async cmd=>{
      const keys=await Promise.all([request(outbox.getKey(cmd.id)),request(receipts.getKey(cmd.id)),
        request(receipts.getKey('settlement-date-correction-'+cmd.id))]);
      return keys.every(key=>key===undefined)?cmd:null;
    }));
    if(actor!==getCurrentSessionActorId())return [];
    return checks.filter((cmd):cmd is SyncCommand=>cmd!==null);
  }

  /** Restore ONLY an explicitly selected, original rejected date-only request.
   * Preserve the source archive verbatim, and atomically record a one-time
   * audit marker plus the corrected pending command. The exact same guarded
   * server route as active recovery proves absence of any prior posting. */
  async restoreArchivedSettlementDate(archiveId:string,expected:SyncCommand,date:string):Promise<void>{
    const db=await this.getDb();
    const tx=durableWriteTransaction(db,[OUTBOX,RECEIPTS]);
    const done=completed(tx);
    try{
      const outbox=tx.objectStore(OUTBOX),receipts=tx.objectStore(RECEIPTS);
      const [archive,active,receiptKey,auditKey,all,archives]=await Promise.all([
        request(receipts.get(archiveId)) as Promise<QuarantinedOutboxArchive|undefined>,
        request(outbox.getKey(expected.id)),request(receipts.getKey(expected.id)),
        request(receipts.getKey('settlement-date-correction-'+expected.id)),
        request(outbox.getAll()) as Promise<SyncCommand[]>,
        request(receipts.getAll(IDBKeyRange.bound(QUARANTINE_PREFIX,QUARANTINE_PREFIX+'\uffff'))) as Promise<QuarantinedOutboxArchive[]>
      ]);
      if(!this.validCorrectionArchive(archive,archiveId)||active!==undefined||receiptKey!==undefined||auditKey!==undefined)
        throw Error('السند غير متاح للاستعادة أو سبق طلب تصحيحه أو تأكيده. حدّث الطابور وراجع السند.');
      const originals=archive.originalCommands.filter(c=>c.id===expected.id);
      const cmd=originals[0];
      if(originals.length!==1||!cmd||cmd.workspaceId!==this.workspaceId||JSON.stringify(cmd)!==JSON.stringify(expected))
        throw Error('تغيّر سجل الأرشيف. أعد فتحه وراجع السند.');
      const corrected=prepareSettlementDateCorrection(cmd,date,getCurrentSessionActorId());
      assertNoSettlementCorrectionDependencies([...all,...this.archivedCommandsForCorrection(archives)],cmd,corrected);
      receipts.add({id:'settlement-date-correction-'+cmd.id,
        resolution:'LOCAL_SETTLEMENT_DATE_CORRECTION_REQUEST_NOT_SERVER_COMMITTED',
        sourceArchiveId:archiveId,originalCommand:cmd,correctedDate:date,at:new Date().toISOString()});
      outbox.add(corrected);
      await done;
      this.changed(false,cmd.changes);
    }catch(error){try{tx.abort()}catch{}await done.catch(()=>{});throw error;}
  }

  /** Load full archived payloads ONLY when the operator opens this center. */
  async listDocumentRecoveryTargets():Promise<RecoveryTarget[]>{
    const actor=getCurrentSessionActorId();
    if(!actor)return [];
    const db=await this.getDb(),tx=db.transaction([OUTBOX,RECEIPTS],'readonly');
    const outbox=tx.objectStore(OUTBOX),receipts=tx.objectStore(RECEIPTS);
    const [queue,archives,audits]=await Promise.all([
      request(outbox.getAll()) as Promise<SyncCommand[]>,
      request(receipts.getAll(IDBKeyRange.bound(QUARANTINE_PREFIX,QUARANTINE_PREFIX+'\uffff'))) as Promise<(QuarantinedOutboxArchive&{archivedAt?:string})[]>,
      request(receipts.getAll(IDBKeyRange.bound('document-recovery-','document-recovery-\uffff'))) as Promise<{id:string;resolution:string;originalCommand:SyncCommand;at?:string}[]>
    ]);
    const mine=(c:SyncCommand)=>c.workspaceId===this.workspaceId&&c.actorId===actor;
    const active=new Set(queue.map(c=>c.id));
    const targets=queue.filter(mine).flatMap(c=>recoveryTargets(c));
    for(const archive of archives.filter(a=>this.validCorrectionArchive(a,a.id)).sort((a,b)=>String(b.archivedAt||'').localeCompare(String(a.archivedAt||'')))){
      for(const c of archive.originalCommands.filter(mine)){
        const [receipt,kept]=await Promise.all([request(receipts.getKey(c.id)),request(receipts.getKey('document-recovery-kept-'+c.id))]);
        const restorable=!active.has(c.id)&&receipt===undefined&&kept===undefined;
        targets.push(...recoveryTargets(c,archive.id,archive.archivedAt).map(t=>({...t,restorable})));
        active.add(c.id);
      }
    }
    for(const audit of audits){
      if(['LOCAL_DOCUMENT_RECOVERY_NOT_SERVER_COMMITTED','OPERATOR_RETAINED_SERVER_DOCUMENT_NOT_ACK'].includes(audit.resolution)&&audit.originalCommand&&mine(audit.originalCommand))
        targets.push(...recoveryTargets(audit.originalCommand,audit.id,audit.at).map(t=>({...t,restorable:false})));
    }
    return actor===getCurrentSessionActorId()?targets:[];
  }

  /** Compare-and-swap the exact source inside the durable SQLite-mirrored
   * outbox transaction. Never alter accounting rows or manufacture a receipt. */
  async stageDocumentRecovery(target:RecoveryTarget,next:SyncCommand|null,inspection:RecoveryInspection):Promise<void>{
    const actor=getCurrentSessionActorId(),expected=target.command;
    if(!actor||expected.actorId!==actor||expected.workspaceId!==this.workspaceId||!target.restorable)
      throw Error('العملية غير متاحة لهذا المستخدم.');
    const db=await this.getDb(),tx=durableWriteTransaction(db,[OUTBOX,RECEIPTS]),done=completed(tx);
    try{
      const outbox=tx.objectStore(OUTBOX),receipts=tx.objectStore(RECEIPTS);
      const [active,queue,archives,receipt,kept]=await Promise.all([
        request(outbox.get(expected.id)) as Promise<SyncCommand|undefined>,
        request(outbox.getAll()) as Promise<SyncCommand[]>,
        request(receipts.getAll(IDBKeyRange.bound(QUARANTINE_PREFIX,QUARANTINE_PREFIX+'\uffff'))) as Promise<QuarantinedOutboxArchive[]>,
        request(receipts.getKey(expected.id)),request(receipts.getKey('document-recovery-kept-'+expected.id))
      ]);
      const archive=archives.find(a=>a.id===target.archiveId);
      const actual=target.archiveId?(this.validCorrectionArchive(archive,target.archiveId)&&!active?archive.originalCommands.find(c=>c.id===expected.id):undefined):active;
      if(actor!==getCurrentSessionActorId()||!actual||JSON.stringify(actual)!==JSON.stringify(expected)||receipt!==undefined||kept!==undefined)
        throw Error('تغيرت العملية أو تم اعتمادها. حدّث المركز وأعد المقارنة.');
      if(!actual.changes.some(c=>JSON.stringify(c)===JSON.stringify(target.document)))
        throw Error('لم يتم التحقق من هوية المستند.');
      assertRecoveryDependencies(target,[...queue,...this.archivedCommandsForCorrection(archives)]);
      if(next){
        if(next.id!==expected.id||next.actorId!==actor||next.workspaceId!==this.workspaceId||
          !next.documentRecovery||next.status!=='pending'||!next.changes.some(c=>c.entity===target.document.entity&&c.id===target.document.id))
          throw Error('لا يمكن تغيير الهوية الأصلية للمستند.');
        validateChanges(next.changes);
        receipts.add({id:'document-recovery-'+crypto.randomUUID(),resolution:'LOCAL_DOCUMENT_RECOVERY_NOT_SERVER_COMMITTED',
          originalCommand:actual,sourceArchiveId:target.archiveId,proposedCommand:next,at:new Date().toISOString()});
        outbox.put(next);
      }else{
        // Explicit choice to retain the authoritative version, NOT an ACK.
        // A missing/tombstoned document or multi-document bundle cannot be discarded.
        const row=inspection.record;
        if(!row?.value||row.entity!==target.document.entity||row.id!==target.document.id||
          row.version<1||recoveryKind(target)==='review'||recoveryTargets(actual).length!==1)
          throw Error('لا توجد نسخة معتمدة يمكن الاحتفاظ بها بأمان.');
        receipts.add({id:'document-recovery-kept-'+expected.id,resolution:'OPERATOR_RETAINED_SERVER_DOCUMENT_NOT_ACK',
          originalCommand:actual,sourceArchiveId:target.archiveId,serverRecord:row,at:new Date().toISOString()});
        if(active)outbox.delete(expected.id);
      }
      await done;
      this.changed(true,actual.changes);
    }catch(error){try{tx.abort()}catch{}await done.catch(()=>{});throw error;}
  }

  async hasQueuedCommands():Promise<boolean>{
    const db=await this.getDb();
    return (await request(db.transaction(OUTBOX).objectStore(OUTBOX).count()))>0;
  }

  async hasQueuedCommand(id:string):Promise<boolean>{
    const db=await this.getDb();
    return (await request(db.transaction(OUTBOX).objectStore(OUTBOX).getKey(id)))!==undefined;
  }

  async pending(): Promise<SyncCommand[]> {
    const db = await this.getDb();
    const tx = db.transaction(OUTBOX, 'readonly');

    const data = await request(
      tx.objectStore(OUTBOX).getAll()
    ) as SyncCommand[];

    return data.sort(
      (a, b) =>
        a.createdAt - b.createdAt ||
        a.id.localeCompare(b.id)
    );
  }

  /** Move ONLY blocked commands and their dependent pending chain into a durable
   * local archive (RECEIPTS). Archive and outbox removal happen atomically.
   * Preconditions: the operator downloaded a full private JSON backup of
   * exactly these commands; the coordinator must be paused by the UI.
   * NO PostgreSQL writes, no ACKs, no changes to IDs, records or server cursor.
   */
  async quarantineBlockedAfterBackup(expectedSnapshot:readonly SyncCommand[]) {
    const expected=planBlockedCommandQuarantine(expectedSnapshot);
    if(expected.quarantined.length===0)throw new Error('NO_BLOCKED_COMMANDS_TO_ARCHIVE');
    const db=await this.getDb();
    const tx=db.transaction([OUTBOX,RECEIPTS],'readwrite');
    const done=completed(tx);
    try{
      const outbox=tx.objectStore(OUTBOX);
      const receipts=tx.objectStore(RECEIPTS);
      const all=(await request(outbox.getAll()) as SyncCommand[])
        .sort((a,b)=>a.createdAt-b.createdAt||a.id.localeCompare(b.id));
      const current=planBlockedCommandQuarantine(all);
      if(JSON.stringify(current.quarantined)!==JSON.stringify(expected.quarantined))
        throw new Error('LOCAL_OUTBOX_CHANGED_SINCE_PRIVATE_BACKUP');
      const archiveId='quarantined-outbox-v1-'+crypto.randomUUID();
      const archivedAt=new Date().toISOString();
      receipts.add({
        id:archiveId, resolution:'OPERATOR_QUARANTINED_NOT_SERVER_COMMITTED',
        archivedAt, workspaceId:this.workspaceId,
        originalCommands:current.quarantined,
        counts:current.counts,
        warning:'Commands remain UNSYNCED and may contain financial edits. This archive is NOT a server commit or reversal.'
      });
      for(const cmd of current.quarantined)outbox.delete(cmd.id);
      await done;
      this.changed(true,current.quarantined.flatMap(cmd=>cmd.changes));
      return {archiveId,archivedAt,counts:current.counts};
    }catch(error){try{tx.abort()}catch{}await done.catch(()=>{});throw error;}
  }

  /** Archive ONE old rejected revision only after a trusted, exact invoice
   * confirmation receipt from PostgreSQL. The local original remains in the
   * durable RECEIPTS audit; independent queue entries are never touched.
   * This is not an ACK of the original rejected POST, nor another GL entry.
   */
  async archiveConfirmedQuantityCorrection(
    snapshot:SyncCommand,proof:ConfirmedQuantityServerProof
  ):Promise<void>{
    const preview=previewConfirmedQuantities(snapshot);
    if(!preview||!isVerifiedQuantityConfirmationReceipt(proof,preview))
      throw new Error('QUANTITY_RECEIPT_DOES_NOT_MATCH_SAVED_REQUEST');
    if(secureLoginEnabled()&&(!snapshot.actorId||
        snapshot.actorId!==getCurrentSessionActorId()))
      throw new Error('QUANTITY_REPAIR_REQUIRES_ORIGINAL_USER');
    const db=await this.getDb();
    const tx=durableWriteTransaction(db,[OUTBOX,RECEIPTS,RECORDS]);
    const done=completed(tx);
    try{
      const outbox=tx.objectStore(OUTBOX);
      const current=await request(outbox.get(snapshot.id)) as SyncCommand|undefined;
      if(!current||JSON.stringify(current)!==JSON.stringify(snapshot))
        throw new Error('QUANTITY_OUTBOX_CHANGED_REVIEW_BEFORE_ARCHIVE');
      const others=await request(outbox.getAll()) as SyncCommand[];
      if(others.some(cmd=>cmd.id!==snapshot.id&&cmd.changes.some(change=>
        change.entity==='invoices'&&change.id===preview.invoiceId)))
        throw new Error('QUANTITY_DEPENDENT_INVOICE_COMMAND_REQUIRES_REVIEW');
      const records=tx.objectStore(RECORDS);
      const key=recordKey('invoices',preview.invoiceId);
      const before=await request(records.get(key)) as StoredRecord|undefined;
      if(before&&before.version>proof.record.version)
        throw new Error('QUANTITY_LOCAL_RECORD_NEWER_THAN_SERVER_PROOF');
      if(before&&before.version===proof.record.version&&
         JSON.stringify(before.value)!==JSON.stringify(proof.record.value))
        throw new Error('QUANTITY_LOCAL_VERSION_CONTENT_MISMATCH');
      if(!before||before.version<proof.record.version)
        records.put({key,entity:'invoices',id:preview.invoiceId,
          version:proof.record.version,value:proof.record.value});
      tx.objectStore(RECEIPTS).add({
        id:'quantity-confirmed-'+snapshot.id,
        resolution:'SERVER_VERIFIED_QUANTITY_CORRECTION',
        originalCommand:snapshot,
        invoiceId:preview.invoiceId,
        sourceVersion:preview.expectedVersion,
        invoiceVersion:proof.invoiceVersion,
        serverStatus:proof.status,
        confirmedQuantities:preview.lines.map(x=>({itemId:x.itemId,
          quantity:x.confirmed,unitPrice:x.unitPrice,total:x.confirmedTotal})),
        archivedAt:new Date().toISOString(),
        warning:'Original rejected edit was archived after separate authenticated PostgreSQL correction proof. Not a replay.'
      });
      outbox.delete(snapshot.id);
      await done;
      this.changed(true,[{entity:'invoices',id:preview.invoiceId}]);
    }catch(error){try{tx.abort()}catch{}await done.catch(()=>{});throw error;}
  }

  /** Archived full requests remain auditable even when the active counter is zero. */
  async listQuarantinedArchives() {
    const db=await this.getDb();
    const tx=db.transaction(RECEIPTS,'readonly');
    const done=completed(tx);
    // Only quarantine archives have this key prefix. Ordinary receipts
    // include full transaction payloads and can number in the thousands.
    const prefix='quarantined-outbox-v1-';
    const range=IDBKeyRange.bound(prefix,prefix+'\uffff');
    const all=await request(tx.objectStore(RECEIPTS).getAll(range)) as any[];
    await done;
    return all.filter(x=>x.resolution==='OPERATOR_QUARANTINED_NOT_SERVER_COMMITTED')
      .map(x=>({archiveId:String(x.id),archivedAt:String(x.archivedAt),
        reviewedAt:typeof x.reviewedAt === 'string' ? x.reviewedAt : null,
        counts:x.counts as ReturnType<typeof planBlockedCommandQuarantine>['counts']}))
      .sort((a,b)=>b.archivedAt.localeCompare(a.archivedAt));
  }

  async markQuarantinedArchiveReviewed(archiveId: string): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(RECEIPTS, 'readwrite');
    const done = completed(tx);
    try {
      const store = tx.objectStore(RECEIPTS);
      const archive = await request(store.get(archiveId));
      if (archive?.resolution !== 'OPERATOR_QUARANTINED_NOT_SERVER_COMMITTED')
        throw new Error('لم يُعثر على الأرشيف المحدد');
      if (!archive.reviewedAt) store.put({...archive, reviewedAt: new Date().toISOString()});
      await done;
      this.changed(false);
    } catch (error) {
      try { tx.abort(); } catch {}
      await done.catch(() => {});
      throw error;
    }
  }

  /** Re-export private original commands for accounting review. Never replay automatically. */
  async exportQuarantinedArchive(archiveId:string) {
    const db=await this.getDb();
    const tx=db.transaction(RECEIPTS,'readonly');
    const done=completed(tx);
    const saved=await request(tx.objectStore(RECEIPTS).get(archiveId)) as any;
    await done;
    if(!saved||saved.resolution!=='OPERATOR_QUARANTINED_NOT_SERVER_COMMITTED')
      throw new Error('ARCHIVE_NOT_FOUND');
    return {kind:'LOBNA_PRIVATE_OUTBOX_QUARANTINE_V1',
      archiveId:saved.id,archivedAt:saved.archivedAt,counts:saved.counts,
      warning:'PRIVATE FINANCIAL BACKUP. Never upload publicly. Not committed to PostgreSQL.',
      originalCommands:saved.originalCommands as SyncCommand[]};
  }
  /** Record server-proven no-op entries in a rejected legacy bulk party snapshot.
   * Never acknowledge, delete, or resend the original financial-sensitive bulk command.
   * Future independent edits of these party IDs may proceed, while genuinely
   * divergent entries remain blocked and visible for manual reconciliation.
   */
  async recordVerifiedRejectedBulkBystanders(commands:SyncCommand[], rows:StoredRecord[]):Promise<number>{
    const candidates=commands.filter(isProtectedRejectedBulkPartySnapshot);
    if(!candidates.length)return 0;
    const trusted=new Map(rows.map(row=>[recordKey(row.entity,row.id),row]));
    const db=await this.getDb();
    const tx=db.transaction(RECEIPTS,'readwrite');
    const done=completed(tx);
    const store=tx.objectStore(RECEIPTS);
    let verified=0;
    try{
      for(const cmd of candidates){
        for(const change of cmd.changes){
          const row=trusted.get(recordKey(change.entity,change.id))||null;
          if(!isVerifiedRejectedBulkBystander(cmd,change.id,row))continue;
          const id=rejectedBulkBystanderKey(cmd.id,change.id);
          if(await request(store.get(id)))continue;
          store.put({id,resolution:'SERVER_VERIFIED_BULK_PARTY_BYSTANDER',
            originalCommandId:cmd.id,entity:change.entity,recordId:change.id,
            verifiedServerVersion:row!.version,verifiedAt:new Date().toISOString()});
          verified++;
        }
      }
      await done;
      return verified;
    }catch(error){try{tx.abort()}catch{}await done.catch(()=>{});throw error;}
  }

  async confirmedBystanderKeys(cmd:SyncCommand):Promise<Set<string>> {
    const keys=new Set<string>();
    if(!isProtectedRejectedBulkPartySnapshot(cmd))return keys;
    const db=await this.getDb();
    const tx=db.transaction(RECEIPTS,'readonly');
    const done=completed(tx);
    try{
      const store=tx.objectStore(RECEIPTS);
      for(const change of cmd.changes){
        const proof=await request(store.get(rejectedBulkBystanderKey(cmd.id,change.id))) as any;
        if(proof?.resolution==='SERVER_VERIFIED_BULK_PARTY_BYSTANDER' &&
          proof.originalCommandId===cmd.id && proof.recordId===change.id &&
          proof.entity===change.entity){
          keys.add(recordKey(change.entity,change.id));
        }
      }
      await done;
      return keys;
    }catch(error){await done.catch(()=>{});throw error;}
  }

  async cursor(): Promise<ServerCursor | null> {
    const db = await this.getDb();
    const tx = db.transaction(META, 'readonly');

    const row = await request(
      tx.objectStore(META).get(CURSOR_KEY)
    ) as { value: ServerCursor } | undefined;

    return row?.value ?? null;
  }

  async applyEvent(event: ServerEvent, notify = true): Promise<void> {
    return this.applyEvents([event],notify);
  }

  /** Bounded incoming event batch, one durable transaction/mirror. All
   * per-event version checks, acknowledgements and monotonic cursor logic
   * run in their original order. If a batch fails no partial cursor advances. */
  async applyEvents(events: readonly ServerEvent[],notify = true): Promise<void> {
    if(!events.length)return;
    if(events.length>8)throw Error('SYNC_EVENT_BATCH_TOO_LARGE');
    const db = await this.getDb();

    const tx = db.transaction(
      [RECORDS, OUTBOX, META, RECEIPTS],
      'readwrite'
    );
    const done = completed(tx);

    try {
      const records = tx.objectStore(RECORDS);
      if(this.ownerActorId){
        const profile=getCurrentSessionProfile(),token=getCurrentSessionToken();
        if(!profile||profile.id!==this.ownerActorId)throw Error('SESSION_LOGIN_REQUIRED');
        for(const event of events)for(const c of event.changes){
          const ownUser=c.entity==='users'&&c.id===profile.id;
          const ownRole=c.entity==='roles'&&c.id===profile.roleId;
          if(!ownUser&&!ownRole)continue;
          const previous=await request(records.get(recordKey(c.entity,c.id))) as StoredRecord|undefined;
          if(previous&&previous.version>=c.version)continue;
          if((ownUser&&!sameAccess(profile,c.value as unknown as SystemUser))||
             (ownRole&&!sameRoleAccess(previous?.value,c.value))){
            tx.objectStore(META).put({key:SCOPE_REFRESH_KEY,value:true});
            await done;
            this.channel?.postMessage({scopeInvalidated:true});
            invalidateSession(token);
            throw Error('SESSION_ACCESS_CHANGED');
          }
        }
      }
      this.assertOwner();
      for(const event of events){
        for (const c of event.changes) {
          const key = recordKey(c.entity, c.id);

          const previous = await request(
            records.get(key)
          ) as StoredRecord | undefined;

          if (!previous || previous.version < c.version) {
            records.put({
              key,
              entity: c.entity,
              id: c.id,
              version: c.version,
              value: c.value
            });
            if(c.entity==='employees'){
              // Preserve metadata explaining a later seven-vs-eight mismatch.
              // Do not store employee names or payroll details in audit receipts.
              tx.objectStore(RECEIPTS).put({
                id:'employee-server-event-'+String(event.cursor.sequence)+'-'+c.id,
                resolution:'AUTHORITATIVE_POSTGRES_EMPLOYEE_EVENT',
                employeeId:c.id,version:c.version,
                operation:c.value===null?'deleted':'upserted',
                commandId:event.commandId,at:new Date().toISOString()
              });
            }
          }
        }

        const owned = await request(
          tx.objectStore(OUTBOX).get(event.commandId)
        ) as SyncCommand | undefined;

        const settlement=owned&&queuedSettlement(owned);
        const canAcknowledge=!owned?.documentRecovery&&!owned?.invoiceRevision&&(!owned||!isVoucherAmendmentIntent(owned))&&
          (!settlement||completeSettlementReceipt(settlement,event.changes));
        if (canAcknowledge) tx.objectStore(OUTBOX).delete(event.commandId);

        if (owned && canAcknowledge) {
          const requestChanges = owned.changes.map(
            ({ expectedVersion, ...rest }) => rest
          );

          tx.objectStore(RECEIPTS).put({
            id: event.commandId,
            requestChanges,
            changes: event.changes
          });
        }

        const meta = tx.objectStore(META);

        const last = await request(
          meta.get(CURSOR_KEY)
        ) as { value: ServerCursor } | undefined;

        if (
          !last ||
          compareCursor(last.value, event.cursor) < 0
        ) {
          meta.put({
            key: CURSOR_KEY,
            value: event.cursor
          });
        }

      }
      await done;
      if(notify) this.changed(true,events.flatMap(event=>event.changes));
    } catch (e) {
      try { tx.abort(); } catch {}
      await done.catch(() => {});
      throw e;
    }
  }

  async ack(
    commandId: string,
    changes: AppliedChange[],
    verifiedOriginal?: SyncCommand
  ): Promise<void> {
    // Hash verification must run before the IndexedDB transaction opens.
    if(verifiedOriginal&&isVoucherAmendmentIntent(verifiedOriginal)&&!await completeVoucherAmendmentReceipt(verifiedOriginal,changes))
      throw Error('VOUCHER_AMENDMENT_RECEIPT_INCOMPLETE');
    const db = await this.getDb();

    const tx = durableWriteTransaction(db,[RECORDS, OUTBOX, RECEIPTS]);
    const done = completed(tx);

    try {
      const records = tx.objectStore(RECORDS);
      const pending=await request(tx.objectStore(OUTBOX).get(commandId)) as SyncCommand|undefined;
      if(pending&&isVoucherAmendmentIntent(pending)&&(!verifiedOriginal||!isVoucherAmendmentIntent(verifiedOriginal)))
        throw Error('VOUCHER_AMENDMENT_REQUIRES_EXACT_SERVER_RECEIPT');
      if(verifiedOriginal){
        const saved=await request(tx.objectStore(OUTBOX).get(commandId)) as SyncCommand|undefined;
        if(!saved || saved.id!==verifiedOriginal.id ||
           saved.actorId!==verifiedOriginal.actorId ||
           saved.workspaceId!==verifiedOriginal.workspaceId ||
           saved.invoiceRevision!==verifiedOriginal.invoiceRevision ||
           JSON.stringify(saved.settlementDateCorrection)!==JSON.stringify(verifiedOriginal.settlementDateCorrection) ||
           saved.atomicInvoiceId!==verifiedOriginal.atomicInvoiceId ||
           JSON.stringify(saved.documentRecovery)!==JSON.stringify(verifiedOriginal.documentRecovery) ||
           JSON.stringify(saved.changes)!==JSON.stringify(verifiedOriginal.changes))
          throw new Error('VERIFIED_ATOMIC_RECEIPT_OUTBOX_CHANGED');
      }

      for (const c of changes) {
        const key = recordKey(c.entity, c.id);

        const previous = await request(
          records.get(key)
        ) as StoredRecord | undefined;

        if (!previous || previous.version < c.version) {
          records.put({
            key,
            entity: c.entity,
            id: c.id,
            version: c.version,
            value: c.value
          });
        }
      }

      const cmd = await request(
        tx.objectStore(OUTBOX).get(commandId)
      ) as SyncCommand | undefined;

      tx.objectStore(OUTBOX).delete(commandId);

      if (cmd) {
        tx.objectStore(RECEIPTS).put({
          id: commandId,
          requestChanges: cmd.changes.map(
            ({ expectedVersion, ...rest }) => rest
          ),
          changes
        });
      }

      await done;
      this.changed(true,changes);
    } catch (e) {
      try { tx.abort(); } catch {}
      await done.catch(() => {});
      throw e;
    }
  }

  /** Read the last signed-in actor's PostgreSQL-confirmed staff IDs.
   * A persisted identity check survives browser reload without keeping a
   * duplicate employee table or adding any financial outbox commands.
   */
  /**
   * Repair a historic metadata-only bootstrap flag omission. This does NOT
   * import, delete, rebase or acknowledge a single accounting record/outbox
   * command, and never uses a localStorage claim as PostgreSQL evidence.
   *
   * Both identities must independently agree: the actor stamped during the
   * original authenticated SQL bootstrap (verifiedEmployeeRosterV1) and the
   * actor stamped during an authenticated SQL directory refresh. A valid
   * server event cursor and at least one persisted record are also required.
   * If any proof is absent, another user is signed in, or the cache has no
   * server cursor, leave the store unchanged and require normal online setup.
   */
  async repairVerifiedBootstrapMetadata(actorId:string):Promise<boolean>{
    if(!actorId||actorId!==getCurrentSessionActorId())return false;
    const db=await this.getDb();
    const tx=db.transaction([META,RECORDS,OUTBOX],'readwrite');
    const done=completed(tx);
    try{
      const meta=tx.objectStore(META);
      const [bootstrap,cursor,verifiedActor,initialActor,recordCount]=await Promise.all([
        request(meta.get('authoritativeBootstrap')) as Promise<{value?:boolean}|undefined>,
        request(meta.get(CURSOR_KEY)) as Promise<{value?:ServerCursor}|undefined>,
        request(meta.get(VERIFIED_OFFLINE_ACTOR_KEY)) as Promise<{value?:{actorId?:string}}|undefined>,
        request(meta.get(VERIFIED_EMPLOYEE_ROSTER_KEY)) as Promise<{value?:{actorId?:string}}|undefined>,
        request(tx.objectStore(RECORDS).count()) as Promise<number>
      ]);
      const validCursor=cursor?.value &&
        Number.isSafeInteger(cursor.value.sequence) && cursor.value.sequence>=0;
      const verified=validCursor && recordCount>0 &&
        verifiedActor?.value?.actorId===actorId &&
        initialActor?.value?.actorId===actorId;
      if(!verified || bootstrap?.value===true){
        await done;
        return false;
      }
      meta.put({key:'authoritativeBootstrap',value:true});
      meta.put({key:'verifiedOfflineBootstrapMetadataRepairV1',value:{
        actorId,sequence:cursor!.value!.sequence,at:new Date().toISOString(),
        method:'DUAL_SQL_ACTOR_PROOF_PLUS_SERVER_CURSOR'
      }});
      await done;
      return true;
    }catch(error){
      try{tx.abort()}catch{}
      await done.catch(()=>{});
      throw error;
    }
  }

  /** A previously authenticated SQL bootstrap or directory refresh binds
   * this offline cache to one identity. Never authorize a different actor to
   * open another user's financial snapshot while PostgreSQL is unreachable.
   * This is a device-cache identity check, not a substitute for a server JWT.
   */
  async canOpenVerifiedOfflineCache(actorId:string):Promise<boolean>{
    if(!actorId || !secureLoginEnabled() || actorId!==getCurrentSessionActorId())
      return false;
    const db=await this.getDb();
    const tx=db.transaction(META,'readonly');
    const store=tx.objectStore(META);
    const [identity,bootstrap,legacyIdentity,cursor,account,refreshRequired]=await Promise.all([
      request(store.get(VERIFIED_OFFLINE_ACTOR_KEY)) as Promise<{value?:{actorId?:string}}|undefined>,
      request(store.get('authoritativeBootstrap')) as Promise<{value?:boolean}|undefined>,
      request(store.get(VERIFIED_EMPLOYEE_ROSTER_KEY)) as Promise<{value?:{actorId?:string}}|undefined>,
      request(store.get(CURSOR_KEY)) as Promise<{value?:ServerCursor}|undefined>,
      request(store.get(ACCOUNT_BOOTSTRAP_KEY)) as Promise<{value?:{actorId?:string}}|undefined>,
      request(store.get(SCOPE_REFRESH_KEY))
    ]);
    // Do not trust a stale sessionStorage flag or a single directory record:
    // both independently SQL-verified actor identities and an authoritative
    // cursor must match before permitting financial work offline.
    const matchingProofs=Number.isSafeInteger(cursor?.value?.sequence) &&
      (cursor!.value!.sequence>=0) &&
      identity?.value?.actorId===actorId &&
      legacyIdentity?.value?.actorId===actorId;
    if(!matchingProofs||refreshRequired||(this.ownerActorId&&account?.value?.actorId!==actorId))return false;
    if(bootstrap?.value===true)return true;
    // Login itself needs this proof, so boot.ts cannot be the only place
    // that repairs a missing marker. The repair rechecks both actor proofs,
    // the authoritative cursor and the presence of records atomically.
    // It changes metadata only, never a financial record or outbox command.
    return this.repairVerifiedBootstrapMetadata(actorId);
  }

  async verifiedEmployeeIds():Promise<string[]|null>{
    const db=await this.getDb();
    const tx=db.transaction(META,'readonly');
    const row=await request(tx.objectStore(META).get(VERIFIED_EMPLOYEE_ROSTER_KEY)) as
      {value?:{actorId?:string;ids?:string[]}}|undefined;
    const proof=row?.value;
    if(!proof||proof.actorId!==(getCurrentSessionActorId()||'')||
      !Array.isArray(proof.ids)||!proof.ids.every(x=>typeof x==='string'))return null;
    return proof.ids;
  }

  async restoreMissingEmployees(rows: StoredRecord[], sequence: number): Promise<{added:number;updated:number}> {
    if (!Number.isSafeInteger(sequence) || sequence < 0 || rows.some(row =>
      row.entity !== 'employees' || row.key !== recordKey('employees', row.id) ||
      row.value?.id !== row.id || !row.id || !Number.isSafeInteger(row.version) || row.version < 1
    )) throw new Error('INVALID_EMPLOYEE_SNAPSHOT');
    const db = await this.getDb();
    const tx = db.transaction([RECORDS, OUTBOX, META, RECEIPTS], 'readwrite');
    const done = completed(tx);
    let added = 0;
    let updated = 0;
    const restored:StoredRecord[]=[];
    try {
      const store = tx.objectStore(RECORDS);
      const [cursor, commands] = await Promise.all([
        request(tx.objectStore(META).get(CURSOR_KEY)),
        request(tx.objectStore(OUTBOX).getAll()) as Promise<SyncCommand[]>
      ]);
      if ((cursor?.value?.sequence ?? 0) > sequence) throw new Error('تغيرت البيانات أثناء المطابقة، أعد المحاولة');
      const protectedIds = new Set(commands.flatMap(cmd =>
        cmd.changes.filter(change => change.entity === 'employees').map(change => change.id)));
      for (const row of rows) {
        // Never override local offline edits, rejected operations or conflicts.
        if (protectedIds.has(row.id)) continue;
        const previous=await request(store.get(row.key)) as StoredRecord|undefined;
        if(!previous){
          store.add(row);
          added++;
          restored.push(row);
        }else if(previous.version < row.version ||
          (previous.version===row.version && previous.value===null)){
          // A record may exist as a stale tombstone or lower version. getKey()
          // alone incorrectly treated it as a present, visible employee.
          store.put(row);
          updated++;
          restored.push(row);
        }
      }
      // This roster is derived exclusively from an authenticated PostgreSQL
      // snapshot, not stale localStorage or optimistic React state.
      tx.objectStore(META).put({
        key:VERIFIED_EMPLOYEE_ROSTER_KEY,
        value:{actorId:getCurrentSessionActorId()||'',
          ids:rows.map(row=>row.id),sequence,checkedAt:new Date().toISOString()}
      });
      if(restored.length)tx.objectStore(RECEIPTS).put({
        id:'employee-postgres-repair-'+crypto.randomUUID(),
        resolution:'AUTHORITATIVE_POSTGRES_EMPLOYEE_REPAIR',
        employeeIds:restored.map(row=>row.id),sequence,
        at:new Date().toISOString()
      });
      await done;
    } catch (error) {
      try { tx.abort(); } catch {}
      await done.catch(() => {});
      throw error;
    }
    if (restored.length) this.changed(true,restored);
    return {added,updated};
  }

  /** Read-only provenance for a missing employee: actual server events,
   * earlier broad-snapshot removals, and verified manual repairs.
   * Never modifies records or the financial outbox.
   */
  async employeeProjectionHistory():Promise<Array<{
    id:string;origin:string;operation:string;at:string;version?:number
  }>>{
    const db=await this.getDb();
    const tx=db.transaction(RECEIPTS,'readonly');
    const done=completed(tx);
    const receipts=await request(tx.objectStore(RECEIPTS).getAll()) as any[];
    await done;
    const history:Array<{
      id:string;origin:string;operation:string;at:string;version?:number
    }>=[];
    for(const item of receipts){
      if(item.resolution==='AUTHORITATIVE_POSTGRES_EMPLOYEE_EVENT'&&
         typeof item.employeeId==='string'){
        history.push({id:item.employeeId,origin:'server-event',
          operation:item.operation,at:item.at||'',
          version:Number(item.version)});
      }else if(item.resolution==='AUTHORITATIVE_POSTGRES_EMPLOYEE_REPAIR'){
        for(const id of item.employeeIds||[])
          if(typeof id==='string')history.push({id,origin:'verified-repair',
            operation:'restored',at:item.at||''});
      }else if(item.resolution==='AUTHORITATIVE_POSTGRES_DELETION'){
        for(const previous of item.removedRecords||[])
          if(previous?.entity==='employees'&&typeof previous.id==='string')
            history.push({id:previous.id,origin:'old-snapshot-pruning',
              operation:'removed-from-local-cache',at:item.restoredAt||'',
              version:previous.previous?.version});
      }
    }
    return history.sort((a,b)=>b.at.localeCompare(a.at)).slice(0,40);
  }

  /** Install the authenticated PostgreSQL workspace settings snapshot without
   * touching any pending operations. Needed when the event cursor already
   * advanced although the browser did not store the push acknowledgement.
   */
  async installAuthoritativeSettingsRows(rows:StoredRecord[]):Promise<void>{
    const valid=rows.filter(r=>r.entity==='settings'&&
      ['global','workspace-settings'].includes(r.id)&&
      r.value!==null&&Number.isSafeInteger(r.version)&&r.version>0);
    if(!valid.length)return;
    const db=await this.getDb();
    const tx=db.transaction(RECORDS,'readwrite');
    const done=completed(tx);
    try{
      const records=tx.objectStore(RECORDS);
      let updated=false;
      for(const row of valid){
        const previous=await request(records.get(recordKey(row.entity,row.id))) as StoredRecord|undefined;
        if(!previous||previous.version<row.version){
          records.put(row);
          updated=true;
        }
      }
      await done;
      if(updated)this.changed(true,valid);
    }catch(error){try{tx.abort()}catch{}await done.catch(()=>{});throw error;}
  }

  /** Local ACK of a previously committed settings command, only after the
   * authenticated server has matched owner + exact fingerprint and returned
   * a receipt. The authoritative row must already be present at that version.
   * All original requests remain in the durable local receipts audit.
   */
  async acknowledgeVerifiedSettingsReceipts(proofs:VerifiedSettingsReceipt[]):Promise<number>{
    if(!proofs.length)return 0;
    const db=await this.getDb();
    const tx=db.transaction([OUTBOX,RECEIPTS,RECORDS],'readwrite');
    const done=completed(tx);
    try{
      const outbox=tx.objectStore(OUTBOX);
      const receipts=tx.objectStore(RECEIPTS);
      const records=tx.objectStore(RECORDS);
      let count=0;
      for(const proof of proofs){
        if(proof.changes?.length!==1||proof.changes[0].entity!=='settings'||
          !['global','workspace-settings'].includes(proof.changes[0].id)||
          !Number.isSafeInteger(proof.changes[0].version)||proof.changes[0].version<1)
          continue;
        const command=await request(outbox.get(proof.id)) as SyncCommand|undefined;
        if(!command||command.changes.length!==1||
          command.changes[0].entity!=='settings'||
          command.changes[0].id!==proof.changes[0].id)continue;
        const record=await request(records.get(
          recordKey('settings',proof.changes[0].id))) as StoredRecord|undefined;
        if(!record||record.version<proof.changes[0].version)continue;
        receipts.put({
          id:proof.id,
          resolution:'POSTGRES_RECEIPT_AND_FINGERPRINT_VERIFIED',
          originalCommand:command,
          authoritativeVersions:proof.changes.map(c=>({entity:c.entity,id:c.id,version:c.version})),
          resolvedAt:new Date().toISOString(),
        });
        outbox.delete(proof.id);
        count++;
      }
      await done;
      if(count)this.changed(true,proofs.flatMap(proof=>proof.changes||[]));
      return count;
    }catch(error){
      try{tx.abort()}catch{}
      await done.catch(()=>{});
      throw error;
    }
  }

  /** A cryptographically identified server snapshot proves the requested state
   * was already stored. Preserve a permanent local reconciliation receipt.
   */
  async reconcileAlreadyConfirmed(commandId:string,authoritative:StoredRecord[],reason:string):Promise<boolean> {
    const db=await this.getDb();
    const tx=durableWriteTransaction(db,[RECORDS, OUTBOX, RECEIPTS]);
    const done=completed(tx);
    try {
      const outbox=tx.objectStore(OUTBOX);
      const cmd=await request(outbox.get(commandId)) as SyncCommand|undefined;
      const exactPending=reason==='EXACT_PENDING_VOUCHER_STATE_VERIFIED';
      if(!cmd || isVoucherAmendmentIntent(cmd) || (exactPending?!planExactReceiptReplay(cmd,authoritative,getCurrentSessionActorId(),false):!['conflict','rejected'].includes(cmd.status))){
        await done;return false;
      }
      const other=await request(outbox.getAll()) as SyncCommand[];
      const affected=new Set(cmd.changes.map(c=>recordKey(c.entity,c.id)));
      if(other.some(op=>op.id!==commandId&&op.changes.some(c=>affected.has(recordKey(c.entity,c.id))))){
        await done;return false;
      }
      if(authoritative.length!==cmd.changes.length || authoritative.some((r,i)=>
        r.key!==recordKey(cmd.changes[i].entity,cmd.changes[i].id) || r.version<1)){
        await done;return false;
      }
      const store=tx.objectStore(RECORDS);
      for(const row of authoritative){
        const previous=await request(store.get(row.key)) as StoredRecord|undefined;
        if(!previous||previous.version<row.version)store.put(row);
      }
      tx.objectStore(RECEIPTS).put({id:commandId,
        resolution:'SERVER_STATE_VERIFIED',reason,originalCommand:cmd,
        authoritativeVersions:authoritative.map(r=>({entity:r.entity,id:r.id,version:r.version})),
        resolvedAt:new Date().toISOString()});
      outbox.delete(commandId);
      await done;
      this.changed(true,authoritative);
      return true;
    }catch(error){try{tx.abort()}catch{}await done.catch(()=>{});throw error;}
  }

  /** Replace a conflicting *contact-only* change by a new idempotency key,
   * retaining the original payload in the local audit receipts store.
   * The server will recheck version and authorization before committing.
   */
  async rebaseContactChange(commandId:string,authoritative:StoredRecord,
    value:JsonObject):Promise<boolean>{
    const db=await this.getDb();
    const tx=durableWriteTransaction(db,[RECORDS, OUTBOX, RECEIPTS]);
    const done=completed(tx);
    try{
      const outbox=tx.objectStore(OUTBOX);
      const cmd=await request(outbox.get(commandId)) as SyncCommand|undefined;
      if(!cmd||cmd.status!=='conflict'||cmd.changes.length!==1||
        recordKey(cmd.changes[0].entity,cmd.changes[0].id)!==authoritative.key||
        cmd.changes[0].expectedVersion>=authoritative.version){
        await done;return false;
      }
      const cmds=await request(outbox.getAll()) as SyncCommand[];
      if(cmds.some(op=>op.id!==commandId&&
          op.changes.some(c=>recordKey(c.entity,c.id)===authoritative.key))){
        await done;return false;
      }
      const nextId=crypto.randomUUID();
      const next:SyncCommand={...cmd,id:nextId,
        changes:[{entity:authoritative.entity,id:authoritative.id,
          expectedVersion:authoritative.version,value}],
        baseRecords:[authoritative],attempts:0,retryAt:0,status:'pending',error:undefined};
      const records=tx.objectStore(RECORDS);
      const previous=await request(records.get(authoritative.key)) as StoredRecord|undefined;
      if(!previous||previous.version<authoritative.version)records.put(authoritative);
      tx.objectStore(RECEIPTS).put({id:commandId,
        resolution:'SAFE_CONTACT_REBASE',reason:'DISJOINT_FIELDS',
        originalCommand:cmd,newCommandId:nextId,resolvedAt:new Date().toISOString()});
      outbox.delete(commandId);
      outbox.add(next);
      await done;
      this.changed(true,[authoritative]);
      return true;
    }catch(error){try{tx.abort()}catch{}await done.catch(()=>{});throw error;}
  }

  async markError(
    commandId: string,
    status: SyncCommand['status'],
    error: string,
    retryAt = 0
  ): Promise<void> {
    const db = await this.getDb();
    const tx = db.transaction(OUTBOX, 'readwrite');
    const done = completed(tx);
    const store = tx.objectStore(OUTBOX);

    const cmd = await request(
      store.get(commandId)
    ) as SyncCommand | undefined;

    const previousStatus = cmd?.status;
    if (cmd) {
      store.put({
        ...cmd,
        status,
        attempts: cmd.attempts + 1,
        error,
        retryAt
      });
    }

    await done;
    // Repeated retry attempts must not re-render every invoice and button.
    // A status transition (pending -> conflict/rejected) still refreshes
    // the visible records and the conflict review UI.
    if (cmd) this.changed(status !== previousStatus,
      status !== previousStatus ? cmd.changes : undefined);
  }

  /** Read committed settings and outstanding edits at the same transaction boundary. */
  async settingsPublication(expected?:Partial<BusinessSettings>){
    const db=await this.getDb();
    const tx=db.transaction([RECORDS,OUTBOX],'readonly');
    const [rows,commands]=await Promise.all([
      request(tx.objectStore(RECORDS).index('byEntity').getAll('settings')) as Promise<StoredRecord[]>,
      request(tx.objectStore(OUTBOX).getAll()) as Promise<SyncCommand[]>,
      completed(tx)
    ]);
    return workspacePublication(rows,commands,expected);
  }

  async listVisible(
    entity: EntityName
  ): Promise<LocalView[]> {
    const db = await this.getDb();

    const tx = db.transaction(
      [RECORDS, OUTBOX],
      'readonly'
    );

    const records = await request(
      tx.objectStore(RECORDS)
        .index('byEntity')
        .getAll(entity)
    ) as StoredRecord[];

    const pending = await request(
      tx.objectStore(OUTBOX).getAll()
    ) as SyncCommand[];

    const projected=projectLocalVisibleRecords(
      records,pending,(name)=>name===entity
    );
    return [...(projected.get(entity)?.values()??[])].filter(row=>row.value!==null);
  }

  /** One stable IndexedDB read transaction for every accounting screen. */
  async listVisibleGrouped(entities: readonly EntityName[]): Promise<Record<string, LocalView[]>> {
    if(!entities.length)return {};
    const db = await this.getDb();
    const tx = db.transaction([RECORDS, OUTBOX], 'readonly');
    const done = completed(tx);
    // IndexedDB used to read EVERY record whenever two entities were requested.
    // A party + inventory update must not deserialize thousands of invoices.
    // Full reads are reserved for genuine startup hydration (many entities).
    const recordsStore=tx.objectStore(RECORDS);
    const requestedEntities=[...new Set(entities)];
    const recordsPromise:Promise<StoredRecord[]>=requestedEntities.length>=20
      ? request(recordsStore.getAll()) as Promise<StoredRecord[]>
      : Promise.all(requestedEntities.map(entity=>
          request(recordsStore.index('byEntity').getAll(entity)) as Promise<StoredRecord[]>
        )).then(groups=>groups.flat());
    const [records, outbox] = await Promise.all([
      recordsPromise,
      request(tx.objectStore(OUTBOX).getAll()) as Promise<SyncCommand[]>
    ]);
    await done;
    const requested=new Set(entities);
    const projected=projectLocalVisibleRecords(
      records,outbox,(name)=>requested.has(name)
    );
    const result:Record<string,LocalView[]>={};
    for(const entity of entities){
      result[entity]=[...(projected.get(entity)?.values()??[])]
        .filter(row=>row.value!==null);
    }
    return result;
  }

  /** Find missing/outdated local baselines without reading a SINGLE invoice
   * body. The byEntityVersion key cursor returns IDs and versions only.
   * Never assume that a missing server manifest key implies permission to
   * delete an existing local record; tombstones arrive as versioned events.
   */
  async missingServerVersions(manifest:readonly RecordVersion[]):Promise<RecordVersion[]>{
    if(!manifest.length)return [];
    const db=await this.getDb();
    const tx=db.transaction([RECORDS,OUTBOX],'readonly');
    const done=completed(tx);
    const versions=new Promise<Map<string,number>>((resolve,reject)=>{
      const found=new Map<string,number>();
      const cursor=tx.objectStore(RECORDS).index('byEntityVersion').openKeyCursor();
      cursor.onerror=()=>reject(cursor.error||new Error('IDB_VERSION_CURSOR_FAILED'));
      cursor.onsuccess=()=>{
        const item=cursor.result;
        if(!item){resolve(found);return;}
        const version=Array.isArray(item.key)?Number(item.key[1]):NaN;
        if(Number.isSafeInteger(version)){
          found.set(String(item.primaryKey),version);
        }
        item.continue();
      };
    });
    const [localVersions,outbox]=await Promise.all([
      versions,request(tx.objectStore(OUTBOX).getAll()) as Promise<SyncCommand[]>
    ]);
    await done;
    const protectedIds=new Set(outbox.flatMap(cmd=>cmd.changes
      .map(c=>recordKey(c.entity,c.id))));
    const requested=new Set<string>();
    const missing:RecordVersion[]=[];
    for(const row of manifest){
      if(!row||!Number.isSafeInteger(row.version)||row.version<1 ||
        typeof row.id!=='string'||typeof row.entity!=='string')continue;
      const key=recordKey(row.entity,row.id);
      if(requested.has(key))throw new Error('DUPLICATE_POSTGRES_MANIFEST_ID');
      requested.add(key);
      if(protectedIds.has(key))continue;
      if((localVersions.get(key)??0)<row.version)missing.push(row);
    }
    return missing;
  }

  /** Apply only exact SQL-proven records. Never modifies the replay cursor,
   * pushes a write, clears an offline command, or deletes unrelated records.
   * Re-read versions and outbox atomically: another tab can edit at any time.
   */
  async adoptAuthoritativeRecords(rows:readonly StoredRecord[]):Promise<number>{
    if(!rows.length)return 0;
    if(rows.length>80||rows.some(r=>!r||typeof r.id!=='string'||
      r.key!==recordKey(r.entity,r.id)||r.value===null||
      !r.value||!Number.isSafeInteger(r.version)||r.version<1))
      throw new Error('INVALID_TARGETED_POSTGRES_RECORDS');
    const db=await this.getDb();
    const tx=db.transaction([RECORDS,OUTBOX],'readwrite');
    const done=completed(tx);
    const applied:StoredRecord[]=[];
    try{
      const store=tx.objectStore(RECORDS);
      const commands=await request(tx.objectStore(OUTBOX).getAll()) as SyncCommand[];
      const protectedIds=new Set(commands.flatMap(cmd=>cmd.changes
        .map(change=>recordKey(change.entity,change.id))));
      for(const row of rows){
        if(protectedIds.has(row.key))continue;
        const previous=await request(store.get(row.key)) as StoredRecord|undefined;
        if(previous && (previous.version>row.version||
          (previous.version===row.version&&previous.value!==null&&
           (row.entity!=='settings'||
            JSON.stringify(previous.value)===JSON.stringify(row.value)))))continue;
        // A user switch can change permission-filtered settings at the SAME
        // PostgreSQL version. Replace the sanitized view without affecting
        // financial records or any queued local settings edit.
        store.put(row);
        applied.push(row);
      }
      await done;
    }catch(error){
      try{tx.abort()}catch{}
      await done.catch(()=>{});
      throw error;
    }
    if(applied.length)this.changed(true,applied);
    return applied.length;
  }

  /** Resolve only the changed IDs against a consistent local transaction.
   * Reads neither unrelated invoices nor all records, and preserves the same
   * pending-overlay/version rules used by listVisibleGrouped.
   */
  async listVisibleByKeys(keys: readonly SyncRecordRef[]): Promise<Record<string, LocalView | null>> {
    const unique = [...new Map(keys.map(k=>[recordKey(k.entity,k.id),k])).entries()];
    if(!unique.length) return {};
    const db=await this.getDb();
    const tx=db.transaction([RECORDS,OUTBOX],'readonly');
    const done=completed(tx);
    const [stored, outbox]=await Promise.all([
      Promise.all(unique.map(async ([key])=>request(tx.objectStore(RECORDS).get(key)) as Promise<StoredRecord|undefined>)),
      request(tx.objectStore(OUTBOX).getAll()) as Promise<SyncCommand[]>
    ]);
    await done;
    const requested=new Set(unique.map(([key])=>key));
    const projected=projectLocalVisibleRecords(
      stored.filter((row):row is StoredRecord=>!!row),
      outbox,(entity,id)=>requested.has(recordKey(entity,id))
    );
    return Object.fromEntries(unique.map(([key,ref])=>{
      const row=projected.get(ref.entity)?.get(ref.id);
      return [key,row?.value===null||!row?null:row];
    }));
  }

  /** Explicit audit-only read: one snapshot, current actor's queue only.
   * Never projects another user's speculative edits into an audit result. */
  async readAuditRows(keys: readonly SyncRecordRef[],actor:string):Promise<Array<SyncRecordRef&LocalView&{queueStatus?:string}>>{
    if(!actor||actor!==getCurrentSessionActorId())throw Error('AUDIT_ACTOR_CHANGED');
    const unique=[...new Map(keys.map(k=>[recordKey(k.entity,k.id),k])).entries()];
    if(!unique.length)return [];
    const db=await this.getDb(),tx=db.transaction([RECORDS,OUTBOX],'readonly'),done=completed(tx);
    const [stored,outbox]=await Promise.all([
      Promise.all(unique.map(([key])=>request(tx.objectStore(RECORDS).get(key)) as Promise<StoredRecord|undefined>)),
      request(tx.objectStore(OUTBOX).getAll()) as Promise<SyncCommand[]>
    ]);
    await done;
    if(actor!==getCurrentSessionActorId())throw Error('AUDIT_ACTOR_CHANGED');
    const requested=new Set(unique.map(([key])=>key));
    const mine=outbox.filter(c=>c.actorId===actor&&c.workspaceId===this.workspaceId);
    const queue=new Map<string,SyncCommand['status']>();
    const blocked=new Map<string,VersionedChange>();
    for(const cmd of mine)for(const change of cmd.changes){
      const key=recordKey(change.entity,change.id);
      if(!requested.has(key))continue;
      if(!queue.has(key)||cmd.status!=='pending')queue.set(key,cmd.status);
      if(change.value!==null)blocked.set(key,change);
    }
    const projected=projectLocalVisibleRecords(stored.filter((r):r is StoredRecord=>!!r),mine,(e,id)=>requested.has(recordKey(e,id)));
    return unique.flatMap(([key,k])=>{
      const r=projected.get(k.entity)?.get(k.id),draft=blocked.get(key),queueStatus=queue.get(key);
      if(r?.value)return [{...k,...r,queueStatus}];
      // A blocked new document is not authoritative; expose it only with its
      // queue status (never as an acknowledged/posted local record).
      return draft?.value?[{...k,value:draft.value,version:draft.expectedVersion,pending:true,queueStatus}]:[];
    });
  }

  /** Whether IndexedDB has already been initialized (including an empty cloud).
   * Never use the invoice list alone as a proxy for database emptiness.
   */
  async bootstrapStatus(): Promise<'empty' | 'initialized' | 'existing-data'> {
    const db = await this.getDb();
    const tx = db.transaction([RECORDS, OUTBOX, META], 'readonly');
    const [flag, recordCount, operationCount] = await Promise.all([
      request(tx.objectStore(META).get('authoritativeBootstrap')),
      request(tx.objectStore(RECORDS).count()),
      request(tx.objectStore(OUTBOX).count())
    ]);
    if (flag) return 'initialized';
    return recordCount > 0 || operationCount > 0 ? 'existing-data' : 'empty';
  }

  /** Import cloud records and the replay cursor atomically.
   * The cursor is sampled BEFORE fetching records, so changes arriving during
   * snapshot download are replayed (and ignored if an older version).
   * Does not create any outbox operations or cloud writes.
   */
  async initializeAuthoritativeSnapshot(
    records: StoredRecord[], cursor: ServerCursor
  ): Promise<boolean> {
    const db = await this.getDb();
    const tx = db.transaction([RECORDS, OUTBOX, META], 'readwrite');
    const done = completed(tx);
    try {
      const meta = tx.objectStore(META);
      const [already, recordCount, pendingCount] = await Promise.all([
        request(meta.get('authoritativeBootstrap')),
        request(tx.objectStore(RECORDS).count()),
        request(tx.objectStore(OUTBOX).count())
      ]);
      if (already || recordCount > 0 || pendingCount > 0) {
        await done;
        return false;
      }
      const store = tx.objectStore(RECORDS);
      const seen = new Set<string>();
      for (const row of records) {
        const key = recordKey(row.entity, row.id);
        if (key !== row.key || seen.has(key) ||
            !Number.isSafeInteger(row.version) || row.version < 1) {
          throw new Error(`Invalid authoritative bootstrap record ${key}`);
        }
        seen.add(key);
        store.put(row);
      }
      meta.put({ key: CURSOR_KEY, value: cursor });
      if(secureLoginEnabled()&&getCurrentSessionActorId()){
        meta.put({key:VERIFIED_OFFLINE_ACTOR_KEY,value:{
          actorId:getCurrentSessionActorId(),checkedAt:new Date().toISOString(),
          origin:'authenticated-postgres-bootstrap'
        }});
      }
      meta.put({key:VERIFIED_EMPLOYEE_ROSTER_KEY,value:{
        actorId:getCurrentSessionActorId()||'',
        ids:records.filter(row=>row.entity==='employees' && row.value!==null).map(row=>row.id),
        sequence:cursor.sequence,checkedAt:new Date().toISOString()
      }});
      meta.put({ key: 'authoritativeBootstrap', value: true });
      await done;
      this.changed();
      return true;
    } catch (error) {
      try { tx.abort(); } catch {}
      await done.catch(() => {});
      throw error;
    }
  }

  async markAccountScopeRefreshRequired(){
    if(!this.ownerActorId)return;
    const db=await this.getDb(),tx=durableWriteTransaction(db,[META]),done=completed(tx);
    tx.objectStore(META).put({key:SCOPE_REFRESH_KEY,value:true});
    await done;
    this.channel?.postMessage({scopeInvalidated:true});
  }

  /** Only an authenticated and actor-filtered snapshot can initialize this
   * partition. The old database is retained unchanged, including its queue.
   * Refreshing reduced permissions replaces confirmed records only and
   * quarantines previous pending commands without changing IDs or payloads.
   */
  async initializeAuthorizedAccountSnapshot(records:StoredRecord[],cursor:ServerCursor,
    legacyCommands:readonly SyncCommand[],refresh=false):Promise<boolean>{
    const actor=this.ownerActorId,profile=getCurrentSessionProfile();
    if(!actor||!profile||profile.id!==actor||!Number.isSafeInteger(cursor?.sequence)||cursor.sequence<0)
      throw Error('INVALID_ACCOUNT_BOOTSTRAP');
    const person=records.find(r=>r.entity==='users'&&r.id===actor)?.value;
    const role=records.find(r=>r.entity==='roles'&&r.id===profile.roleId)?.value;
    if(!sameAccess(profile,person as unknown as SystemUser)||!role?.permissions)
      throw Error('INVALID_ACCOUNT_BOOTSTRAP_DIRECTORY');
    const seen=new Set<string>();
    for(const row of records){
      if(row.key!==recordKey(row.entity,row.id)||seen.has(row.key)||
         !Number.isSafeInteger(row.version)||row.version<1)throw Error('INVALID_ACCOUNT_BOOTSTRAP_RECORD');
      seen.add(row.key);
    }
    const db=await this.getDb(),tx=durableWriteTransaction(db,[RECORDS,OUTBOX,META]),done=completed(tx);
    try{
      const meta=tx.objectStore(META),store=tx.objectStore(RECORDS),outbox=tx.objectStore(OUTBOX);
      const [initialized,existing,commands]=await Promise.all([
        request(meta.get(ACCOUNT_BOOTSTRAP_KEY)),request(store.count()),
        request(outbox.getAll()) as Promise<SyncCommand[]>
      ]);
      if(initialized&&!refresh){await done;return false;}
      if(!initialized&&(existing||commands.length))throw Error('ACCOUNT_CACHE_REQUIRES_REVIEW');
      this.assertOwner();
      if(refresh&&initialized){
        // A previous role could authorize entirely different records.
        // Keep the full old operations for review, never auto-send under a new scope.
        store.clear();
        for(const c of commands)if(c.status==='pending')outbox.put({...c,status:'conflict',
          error:'AUTHORIZATION_SCOPE_CHANGED_REVIEW_REQUIRED'});
      }
      for(const row of records)store.put(row);
      if(!initialized)for(const cmd of legacyCommands){
        if(cmd.actorId!==actor||cmd.workspaceId!==this.workspaceId)throw Error('LEGACY_QUEUE_OWNER_MISMATCH');
        outbox.add(cmd);
      }
      meta.put({key:CURSOR_KEY,value:cursor});
      meta.put({key:ACCOUNT_BOOTSTRAP_KEY,value:{actorId:actor,legacyImported:true}});
      meta.put({key:VERIFIED_OFFLINE_ACTOR_KEY,value:{actorId:actor,origin:'authenticated-account-bootstrap'}});
      meta.put({key:VERIFIED_EMPLOYEE_ROSTER_KEY,value:{actorId:actor,sequence:cursor.sequence,
        ids:records.filter(r=>r.entity==='employees'&&r.value!==null).map(r=>r.id)}});
      meta.put({key:'authoritativeBootstrap',value:true});
      meta.delete(SCOPE_REFRESH_KEY);
      await done;
      this.changed();
      return true;
    }catch(error){
      try{tx.abort()}catch{}
      await done.catch(()=>{});
      throw error;
    }
  }

  /**
   * Refresh an already-initialized device from PostgreSQL on startup.
   * Never discard an outbox command: an unsynced or rejected financial edit
   * remains independently reviewable, but the confirmed server version is
   * the displayed baseline. Specify onlyEntities for bounded recovery: the
   * public HTTP snapshot is role-filtered, so an invoice repair must not treat
   * absent employee records as confirmed deletions.
   */
  async refreshAuthoritativeSnapshot(
    snapshot: StoredRecord[], serverCursor: ServerCursor,
    onlyEntities?: readonly EntityName[]
  ): Promise<number> {
    const db = await this.getDb();
    const tx = db.transaction([RECORDS, OUTBOX, META, RECEIPTS], 'readwrite');
    const done = completed(tx);
    const entityScope=onlyEntities ? new Set<EntityName>(onlyEntities) : null;
    if(entityScope && !entityScope.size)throw new Error('EMPTY_AUTHORITATIVE_REPAIR_SCOPE');
    try {
      const records = tx.objectStore(RECORDS);
      const receipts = tx.objectStore(RECEIPTS);
      const storedCursor = await request(
        tx.objectStore(META).get(CURSOR_KEY)
      ) as { value: ServerCursor } | undefined;
      const seen = new Set<string>();
      let replaced = 0;
      const divergent: Array<{entity: string; id: string; previous: StoredRecord}> = [];
      for (const row of snapshot) {
        if(entityScope && !entityScope.has(row.entity))continue;
        const key = recordKey(row.entity, row.id);
        if (key !== row.key || seen.has(key) ||
            !Number.isSafeInteger(row.version) || row.version < 1) {
          throw new Error('Invalid authoritative snapshot record ' + key);
        }
        seen.add(key);
        const prior = await request(records.get(key)) as StoredRecord | undefined;
        if (!prior || prior.version !== row.version ||
            JSON.stringify(prior.value) !== JSON.stringify(row.value)) {
          if (prior && (prior.version > row.version ||
              (prior.version === row.version &&
               JSON.stringify(prior.value) !== JSON.stringify(row.value)))) {
            divergent.push({entity:row.entity,id:row.id,previous:prior});
          }
          records.put(row);
          replaced++;
        }
      }
      // A complete PostgreSQL bootstrap is authoritative for deletions too.
      // Previously we only inserted/updated rows; deleted server records remained
      // indefinitely in IndexedDB and reappeared on employee/accounting screens.
      // Preserve the entire local outbox (including conflicts/rejections) and
      // avoid removing the local baseline of any record with an unresolved edit.
      // Those edits can be reviewed and resolved independently.
      const outbox = await request(tx.objectStore(OUTBOX).getAll()) as SyncCommand[];
      const locallyTouched = new Set<string>();
      for (const cmd of outbox) {
        for (const change of cmd.changes) locallyTouched.add(recordKey(change.entity, change.id));
      }
      // A targeted invoice repair should not even deserialize other entity
      // collections. This keeps the recovery bounded as the HR/ledger grows.
      const oldRows:StoredRecord[]=entityScope
        ? (await Promise.all([...entityScope].map(entity=>
            request(records.index('byEntity').getAll(entity)) as Promise<StoredRecord[]>
          ))).flat()
        : await request(records.getAll()) as StoredRecord[];
      const removed: Array<{entity: string; id: string; previous: StoredRecord}> = [];
      for (const prior of oldRows) {
        // An invoice-only repair must NEVER remove missing employees, parties,
        // payroll or any other entity (even if the returned snapshot is
        // permission-filtered or temporarily incomplete).
        if(entityScope && !entityScope.has(prior.entity))continue;
        if (seen.has(prior.key) || locallyTouched.has(prior.key)) continue;
        // Don't interpret a snapshot from behind this device's local cursor
        // as an authoritative deletion.
        if (storedCursor && compareCursor(storedCursor.value, serverCursor) > 0) continue;
        records.delete(prior.key);
        removed.push({entity:prior.entity,id:prior.id,previous:prior});
        replaced++;
      }
      if (removed.length) {
        receipts.put({
          id: 'server-deletion-reconciliation-' + crypto.randomUUID(),
          resolution: 'AUTHORITATIVE_POSTGRES_DELETION',
          restoredAt: new Date().toISOString(),
          removedRecords: removed
        });
      }
      if (divergent.length) {
        receipts.put({
          id: 'server-baseline-reconciliation-' + crypto.randomUUID(),
          resolution: 'AUTHORITATIVE_POSTGRES_SNAPSHOT',
          restoredAt: new Date().toISOString(),
          previousRecords: divergent,
          serverVersions: divergent.map(x => {
            const row = snapshot.find(r => r.entity === x.entity && r.id === x.id);
            return {entity:x.entity,id:x.id,version:row?.version};
          })
        });
      }
      // If this device somehow persisted a cursor ahead of the shared server,
      // reset it to the verified bootstrap cursor; otherwise replay all events
      // since the old cursor to avoid missing changes during this download.
      if (storedCursor && compareCursor(storedCursor.value, serverCursor) > 0) {
        tx.objectStore(META).put({key:CURSOR_KEY,value:serverCursor});
      }
      await done;
      if (replaced) this.changed();
      return replaced;
    } catch (error) {
      try { tx.abort(); } catch {}
      await done.catch(() => {});
      throw error;
    }
  }

  /**
   * Reconcile ONLY server-authorized user profiles and roles after login.
   * This is not a complete PostgreSQL bootstrap and never touches invoices,
   * journal entries, stocks, cursor or any unsynced outbox command.
   *
   * A shared device may have bootstrapped the directory using a different
   * person's privileges. Replacing the directory projection is safer than
   * merging stale profiles from an earlier login.
   */
  async refreshAuthorizedDirectory(incoming:StoredRecord[],actorId:string):Promise<number>{
    if(!actorId||!Array.isArray(incoming))throw new Error('DIRECTORY_ACTOR_OR_PAYLOAD_MISSING');
    const unique=new Set<string>();
    for(const row of incoming){
      if(!row || !['users','roles'].includes(row.entity) ||
         !row.id || row.key!==recordKey(row.entity,row.id) ||
         !Number.isSafeInteger(row.version) || row.version<1 ||
         row.value===null || typeof row.value!=='object' || Array.isArray(row.value) ||
         unique.has(row.key))throw new Error('INVALID_POSTGRES_DIRECTORY_ROW');
      unique.add(row.key);
    }
    if(!incoming.some(row=>row.entity==='users'&&row.id===actorId) ||
       !incoming.some(row=>row.entity==='roles'))
      throw new Error('POSTGRES_DIRECTORY_MISSING_CURRENT_ACTOR');
    const db=await this.getDb();
    const tx=db.transaction([RECORDS,OUTBOX,META],'readwrite');
    const done=completed(tx);
    try {
      const store=tx.objectStore(RECORDS);
      const [users,roles,queued]=await Promise.all([
        request(store.index('byEntity').getAll('users')) as Promise<StoredRecord[]>,
        request(store.index('byEntity').getAll('roles')) as Promise<StoredRecord[]>,
        request(tx.objectStore(OUTBOX).getAll()) as Promise<SyncCommand[]>
      ]);
      // Older clients might have attempted to modify user/role identities in
      // the ordinary financial outbox. Preserve that work for investigation.
      if(queued.some(cmd=>cmd.changes.some(c=>c.entity==='users'||c.entity==='roles')))
        throw new Error('DIRECTORY_OUTBOX_REQUIRES_MANUAL_REVIEW');
      const all=[...users,...roles];
      const byKey=new Map(incoming.map(row=>[row.key,row]));
      let changed=0;
      for(const prior of all){
        if(prior.entity!=='users'&&prior.entity!=='roles')continue;
        if(!byKey.has(prior.key)){store.delete(prior.key);changed++;}
      }
      for(const row of incoming){
        const prior=all.find(old=>old.key===row.key);
        if(!prior || prior.version!==row.version ||
           JSON.stringify(prior.value)!==JSON.stringify(row.value)){
          store.put(row);changed++;
        }
      }
      // Record the actor in the SAME transaction as the authorized directory:
      // a crash cannot mark an unverified roster as available offline.
      tx.objectStore(META).put({key:VERIFIED_OFFLINE_ACTOR_KEY,value:{
        actorId,checkedAt:new Date().toISOString(),origin:'authenticated-directory'
      }});
      await done;
      if(changed)this.changed(true,[...all,...incoming]);
      return changed;
    }catch(error){
      try{tx.abort()}catch{}
      await done.catch(()=>{});
      throw error;
    }
  }

  /**
   * Seeds cloud snapshot records directly into local IndexedDB records store
   * with exact cloud versions and zero pending outbox write commands.
   */
  async seedFromCloud(_cloudSnap: Record<string, any[]>): Promise<number> {
    throw new Error('Obsolete unsafe seed API. Use initializeAuthoritativeSnapshot with exact cloud versions and cursor.');
  }

  async getConflicts(): Promise<SyncCommand[]> {
    const db = await this.getDb();
    const tx = db.transaction(OUTBOX, 'readonly');
    const commands = await request(
      tx.objectStore(OUTBOX).getAll()
    ) as SyncCommand[];
    return commands.filter(c => c.status === 'conflict' || c.status === 'rejected');
  }

  async reconcileTestProbeConflicts(): Promise<void> {
    // The ids that resemble test probes may already have legitimate references.
    // Neither this helper nor a startup effect may silently dismiss them.
    throw new Error('Probe conflicts must be inspected against cloud and local snapshots before archival.');
  }

  /** One authorized and server-capability-verified attempt of an unchanged
   * formerly rejected NEW POS bundle. The original id/payload stay durable.
   * A later rejection retains autoRecoveryAttempts=1 and stays quarantined.
   */
  async scheduleVerifiedPartyOpeningRecovery(commandId:string,originalError:string):Promise<boolean>{
    const db=await this.getDb();
    const tx=durableWriteTransaction(db,[OUTBOX]);
    const done=completed(tx);
    try{
      const store=tx.objectStore(OUTBOX);
      const command=await request(store.get(commandId)) as SyncCommand|undefined;
      if(!command||command.error!==originalError||!isRecoverablePartyOpening(command)){
        await done;return false;
      }
      store.put({...command,status:'pending',retryAt:0,autoRecoveryAttempts:1,
        autoRecoveryOriginalError:originalError,error:'PARTY_OPENING_AUTOMATIC_RECOVERY_RETRY'});
      await done;this.changed(false);return true;
    }catch(error){try{tx.abort()}catch{}await done.catch(()=>{});throw error;}
  }

  async scheduleVerifiedAtomicRecovery(commandId:string,originalError:string):Promise<boolean>{
    const db=await this.getDb();
    const tx=db.transaction(OUTBOX,'readwrite');
    const done=completed(tx);
    try{
      const store=tx.objectStore(OUTBOX);
      const command=await request(store.get(commandId)) as SyncCommand|undefined;
      if(!command||command.status!=='rejected'||command.error!==originalError||
         (command.autoRecoveryAttempts??0)>0||!isNewAtomicPosSale(command)){
        await done;return false;
      }
      store.put({...command,status:'pending',retryAt:0,
        autoRecoveryAttempts:1,autoRecoveryOriginalError:originalError,
        error:'ATOMIC_POS_AUTOMATIC_RECOVERY_RETRY'});
      await done;this.changed(false);return true;
    }catch(error){try{tx.abort()}catch{}await done.catch(()=>{});throw error;}
  }

  /**
   * A user-initiated "sync now" may bypass a pending transport backoff.
   * Keep the immutable command ID, payload, owner, versions, original error
   * and previous attempt count; never reset a conflict/rejected command.
   * The backend idempotency receipt prevents duplicate financial posting.
   */
  async releasePendingRetryDelays(transportOnly=false): Promise<number> {
    const db=await this.getDb();
    const tx=db.transaction(OUTBOX,'readwrite');
    const done=completed(tx);
    try {
      const store=tx.objectStore(OUTBOX);
      const commands=await request(store.getAll()) as SyncCommand[];
      const now=Date.now();
      let released=0;
      for(const cmd of commands){
        if(cmd.status!=='pending'||cmd.retryAt<=now)continue;
        if(transportOnly&&!/(?:LOCAL_SYNC_HTTP_(?:500|502|503|504)|NETWORK|FAILED TO FETCH|FETCH FAILED|TIMEOUT|ECONN|FETCHERROR|OFFLINE|DESKTOP_API_TRANSPORT_UNAVAILABLE)/i.test(cmd.error||''))continue;
        store.put({...cmd,retryAt:0});
        released++;
      }
      await done;
      if(released)this.changed(false);
      return released;
    }catch(error){
      try{tx.abort()}catch{}
      await done.catch(()=>{});
      throw error;
    }
  }

  async retryRejectedPrintPatch(commandId:string){
    const db=await this.getDb();
    const tx=durableWriteTransaction(db,[OUTBOX]);
    const done=completed(tx);
    try{
      const outbox=tx.objectStore(OUTBOX);
      const queue=await request(outbox.getAll()) as SyncCommand[];
      const cmd=queue.find(c=>c.id===commandId);
      if(!cmd)throw new Error('لم يعد الطلب في طابور المزامنة.');
      outbox.put(preparePrintRetry(cmd,getCurrentSessionActorId(),this.workspaceId,queue));
      await done;
      this.changed(true,cmd.changes);
    }catch(error){try{tx.abort();}catch{}await done.catch(()=>{});throw error;}
  }

  async retryCommand(commandId: string): Promise<void> {
    const cmd = (await this.pending()).find(item => item.id === commandId);
    if (!cmd) throw new Error('Unknown local command');
    if (cmd.status !== 'pending') {
      throw new Error('Conflict cannot be retried automatically. Compare the official cloud record and the local change before resolving it.');
    }
    await this.markError(commandId, 'pending', '', 0);
  }

  async discardCommand(commandId: string): Promise<void> {
    const command = (await this.pending()).find(c => c.id === commandId);
    if (!command) return;

    const protectedEntities = new Set<EntityName>([
      'invoices', 'vouchers', 'purchases', 'journalEntries', 'expenses',
      'cheques', 'chequeActions',
      'treasuries', 'treasuryTransactions', 'stockMovements', 'inventory',
      'accounts', 'purchaseReturns', 'salesReturns'
    ]);
    if (command.changes.some(change => protectedEntities.has(change.entity))) {
      throw new Error('Financial or stock changes cannot be discarded without a documented reconciliation and reversal.');
    }

    const db = await this.getDb();
    const tx = db.transaction(OUTBOX, 'readwrite');
    const done = completed(tx);
    tx.objectStore(OUTBOX).delete(commandId);
    await done;
    this.changed(true,command.changes);
  }

  async autoResolveInvoiceConflict(_commandId: string): Promise<string> {
    throw new Error('Local invoice renumbering is disabled. Review the cloud numbering registry and reconcile the document with its original references.');
  }

  async clearAllConflicts(): Promise<void> {
    throw new Error('Bulk conflict clearing is disabled to protect uncommitted financial data. Resolve each operation with verified cloud evidence.');
  }

}

function compareCursor(
  a: ServerCursor,
  b: ServerCursor
): number {
  if (a.sequence != null && b.sequence != null) return a.sequence - b.sequence;
  if (b.sequence != null && a.sequence == null) return -1;
  if (a.sequence != null && b.sequence == null) return 1;
  if (a.seconds !== b.seconds) {
    return a.seconds - b.seconds;
  }

  if (a.nanoseconds !== b.nanoseconds) {
    return a.nanoseconds - b.nanoseconds;
  }

  return a.eventId.localeCompare(b.eventId);
}
