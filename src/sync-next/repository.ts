import type {AuditEntity,AuditRef,AuditReply,AuditLocalRow} from './documentAudit';
import {AUDIT_LIMIT,auditMatches,auditKey} from '../../local-server/document-audit-projection.mjs';
import {prepareDocumentRecovery,recoveryCatalogKeys,type RecoveryTarget,type RecoveryEdit,type RecoveryInspection} from './documentRecovery';
import {getCurrentSessionActorId,secureLoginEnabled} from '../services/secureAuth';
import type {CashierRevisionTarget,RevisionEntity,RevisionDocument} from '../utils/cashierRevision';
import { LocalSyncDb, type SyncRecordRef } from './localDb';
import {canArchiveHistoricalSyncEvent} from './historicalSyncAuditReview';
import {compareQueueWithAuthoritativeRecords} from './queueDiagnostics';
import {compareDeviceQueueWithPostgresV2} from './deviceQueueReviewV2';
import {reviewManualJournalQueueReadOnly} from './manualJournalQueueAudit';
import type {ManualJournalLedgerReadinessReport} from './manualJournalLedgerReadiness';
import type {SubledgerAuditCountReport} from './subledgerAuditCounts';
import { SyncCoordinator } from './coordinator';
import {countAuthorizedRecordManifest} from './manifestCounts';

import {
  EntityName,
  JsonObject,
  LocalView,
  ProposedChange,
  recordKey
} from './types';

export class UnifiedRepository {
  constructor(
    private local: LocalSyncDb,
    private sync: SyncCoordinator
  ) {}

  subscribe(callback: (recordsChanged: boolean, keys?: readonly SyncRecordRef[]) => void): () => void {
    return this.local.subscribe(callback);
  }

  /** Targeted local reads; never fetches PostgreSQL or scans unrelated invoices. */
  async getVisibleByIds(keys: readonly SyncRecordRef[]): Promise<Record<string, LocalView|null>> {
    return this.local.listVisibleByKeys(keys);
  }

  /** Read-only, targeted PostgreSQL comparison of unproven historical audit
   * rows. This does NOT acknowledge a command, mutate accounting records,
   * remove a local event, or replay a missing operation.
   */
  async verifyHistoricalAuditStates(keys: readonly SyncRecordRef[]):
      Promise<Array<{entity:EntityName;id:string;version:number}>> {
    const unique=[...new Map(keys.filter(key=>key.entity&&key.id)
      .map(key=>[key.entity+'\u001f'+key.id,key])).values()];
    if(!unique.length)return [];
    if(unique.length>50)throw new Error('HISTORICAL_AUDIT_BATCH_TOO_LARGE');
    const remote=(this.sync as any).remote;
    if(typeof remote?.fetchRecordsById!=='function')
      throw new Error('POSTGRES_HISTORICAL_RECORD_LOOKUP_UNAVAILABLE');
    const [server, local, pending]=await Promise.all([
      remote.fetchRecordsById(unique.map(key=>({...key,version:1}))) as
        Promise<import('./types').StoredRecord[]>,
      this.local.listVisibleByKeys(unique),
      this.local.pending()
    ]);
    const indexed=new Map(server.map(row=>[row.entity+'\u001f'+row.id,row]));
    return unique.flatMap(key=>{
      const index=key.entity+'\u001f'+key.id;
      const onServer=indexed.get(index);
      return canArchiveHistoricalSyncEvent(key.entity,key.id,local[index],onServer,pending)
        ? [{entity:key.entity,id:key.id,version:onServer!.version}]
        : [];
    });
  }

  /** Explicit read-only audit. Never installs snapshots or acknowledges a queue entry. */
  async fetchDocumentAudit(query:string,entities:readonly AuditEntity[],keys:readonly AuditRef[]):Promise<AuditReply>{
    const actor=getCurrentSessionActorId();
    if(!actor)throw Error('LOGIN_REQUIRED');
    const remote=(this.sync as any).remote;
    if(typeof remote?.fetchDocumentAudit!=='function')throw Error('DOCUMENT_AUDIT_API_UPDATE_REQUIRED');
    const reply=await remote.fetchDocumentAudit(query,entities,keys);
    if(actor!==getCurrentSessionActorId())throw Error('AUDIT_ACTOR_CHANGED');
    return reply;
  }
  async findAuditQueueRefs(query:string,entities:readonly AuditEntity[]):Promise<{keys:AuditRef[];truncated:boolean}>{
    const actor=getCurrentSessionActorId();if(!actor)throw Error('LOGIN_REQUIRED');
    const queue=await this.local.pending();
    if(actor!==getCurrentSessionActorId())throw Error('AUDIT_ACTOR_CHANGED');
    const refs=new Map<string,AuditRef>();
    for(const cmd of queue)if(cmd.actorId===actor)for(const c of cmd.changes){
      const entity=c.entity as AuditEntity;
      if(!entities.includes(entity)||!auditMatches(entity,c.id,c.value,query))continue;
      refs.set(auditKey(entity,c.id),{entity,id:c.id});
      if(refs.size>AUDIT_LIMIT)return {keys:[...refs.values()].slice(0,AUDIT_LIMIT),truncated:true};
    }
    return {keys:[...refs.values()],truncated:false};
  }
  async readLocalDocumentAudit(keys:readonly AuditRef[]):Promise<AuditLocalRow[]>{
    const actor=getCurrentSessionActorId();
    if(!actor)throw Error('LOGIN_REQUIRED');
    const refs=keys.filter((k):k is AuditRef&{entity:EntityName}=>k.entity!=='taxInvoices');
    const rows=await this.local.readAuditRows(refs,actor);
    if(actor!==getCurrentSessionActorId())throw Error('AUDIT_ACTOR_CHANGED');
    return rows.flatMap(r=>r.value?[{entity:r.entity as AuditEntity,id:r.id,value:r.value,version:r.version,pending:r.pending,queueStatus:r.queueStatus}]:[]);
  }

  async all(entity: EntityName): Promise<LocalView[]> {
    return this.local.listVisible(entity);
  }

  async put(
    entity: EntityName,
    id: string,
    value: JsonObject,
    expectedVisibleValue?: JsonObject | null
  ): Promise<string> {
    // An optional compare-and-set baseline is checked inside the SAME
    // IndexedDB transaction that writes the command. It protects read/merge/
    // write UI flows against concurrent edits from another tab or window.
    // No extra HTTP request, queue, or second local transaction is created.
    const expectedValues = expectedVisibleValue === undefined
      ? undefined
      : new Map([[recordKey(entity,id),expectedVisibleValue]]);
    return this.commit([{ entity, id, value }],undefined,undefined,expectedValues);
  }

  async tombstone(
    entity: EntityName,
    id: string
  ): Promise<string> {
    const financial = [
      'invoices',
      'purchases',
      'vouchers',
      'cheques',
      'chequeActions',
      'journalEntries',
      'stockMovements',
      'salesReturns',
      'purchaseReturns',
      'expenses'
    ];

    if (financial.includes(entity)) {
      throw new Error(
        'Financial records require reversal, not deletion'
      );
    }

    return this.commit([{
      entity,
      id,
      value: null
    }]);
  }

  async commit(
    changes: ProposedChange[],
    commandId?: string,
    atomicInvoiceId?: string,
    expectedValues?: ReadonlyMap<string,JsonObject|null>
  ): Promise<string> {
    const command = await this.local.enqueue(
      changes,
      commandId,
      atomicInvoiceId,undefined,expectedValues
    );

    this.sync.requestSync();

    // Returns LOCAL operation ID.
    // Cloud approval must be checked separately.
    return command.id;
  }

  /**
   * A posted invoice MUST use PostgreSQL as its version baseline. Local IDB
   * can legitimately lag or be empty after a browser upgrade or a new device.
   * This only reads a server snapshot; it never modifies a financial record.
   */
  async getAuthoritativeInvoiceBaseline(invoiceId:string): Promise<LocalView> {
    if(!invoiceId)throw new Error('INVOICE_ID_REQUIRED');
    const remote=(this.sync as any).remote;
    if(!remote||typeof remote.fetchAuthoritativeInvoiceRecord!=='function')
      throw new Error('POSTGRES_AUTHORITATIVE_INVOICE_LOOKUP_UNAVAILABLE');
    // Authoritative PostgreSQL row only; no multi-megabyte bootstrap.
    const record=await remote.fetchAuthoritativeInvoiceRecord(invoiceId);
    if(!record||record.entity!=='invoices'||record.id!==invoiceId||
       !record.value||!Number.isSafeInteger(record.version)||record.version<1)
      throw new Error('INVOICE_NOT_VISIBLE_IN_POSTGRES_SNAPSHOT');
    const pending=await this.local.pending();
    if(pending.some(cmd=>cmd.changes.some(change=>
      change.entity==='invoices'&&change.id===invoiceId)))
      throw new Error('INVOICE_HAS_PENDING_LOCAL_CHANGES_REVIEW_FIRST');
    return {id:invoiceId,value:record.value,version:record.version,pending:false};
  }

  /** Do not optimistically change invoice, stock or balances. The server performs the reversal. */
  async prepareInvoiceDeletion(invoiceId:string,entity:'invoices'|'purchases'='invoices'):Promise<LocalView>{
    const remote=(this.sync as any).remote;
    if(typeof remote?.deleteConfirmedInvoice!=='function')throw new Error('INVOICE_DELETE_SERVER_UNAVAILABLE');
    const baseline=entity==='invoices'?await this.getAuthoritativeInvoiceBaseline(invoiceId):
      (await remote.fetchRecordsById([{entity,id:invoiceId,version:1}]))[0];
    if(!baseline?.value||baseline.id!==invoiceId||!Number.isSafeInteger(baseline.version)||baseline.version<1)throw new Error('INVOICE_DELETE_AUTHORITATIVE_BASELINE_MISSING');
    if((await this.local.pending()).some(cmd=>cmd.changes.some(c=>c.entity===entity&&c.id===invoiceId)))throw new Error('INVOICE_HAS_PENDING_LOCAL_CHANGES_REVIEW_FIRST');
    return {id:invoiceId,value:baseline.value,version:baseline.version,pending:false};
  }
  async deleteConfirmedInvoice(invoiceId:string,entity:'invoices'|'purchases'='invoices',reviewedVersion:number):Promise<void>{
    const baseline=await this.prepareInvoiceDeletion(invoiceId,entity);
    if(baseline.version!==reviewedVersion)throw new Error('INVOICE_DELETE_VERSION_CHANGED');
    const remote=(this.sync as any).remote;
    const commandId='delete-'+entity+'-'+crypto.randomUUID();
    const receipt=await remote.deleteConfirmedInvoice({commandId,invoiceId,expectedVersion:baseline.version,confirmed:true},entity);
    const row=receipt?.changes?.find((c:any)=>c.entity===entity&&c.id===invoiceId);
    if(receipt?.commandId!==commandId||!row||row.value!==null||row.version!==baseline.version+1)throw new Error('INVOICE_DELETE_RECEIPT_MISMATCH');
    await this.local.ack(commandId,receipt.changes);
    this.sync.requestSync();
  }
  async prepareCashierRevision(entity:RevisionEntity,id:string):Promise<CashierRevisionTarget>{
    const remote=(this.sync as any).remote;
    if(!remote?.reviseCashierDocument)throw Error('CASHIER_REVISION_SERVER_UNAVAILABLE');
    const rows=await remote.fetchRecordsById([{entity,id,version:1}]);const r=rows.find((x:any)=>x.entity===entity&&x.id===id);
    if(!r?.value||!Number.isSafeInteger(r.version)||r.version<1)throw Error('CASHIER_REVISION_BASELINE_MISSING');
    if((await this.local.pending()).some(c=>c.changes.some(x=>x.entity===entity&&x.id===id)))throw Error('INVOICE_HAS_PENDING_LOCAL_CHANGES_REVIEW_FIRST');
    return {entity,id,version:r.version,number:r.value.returnNumber||r.value.invoiceNumber,commandId:'rev-'+crypto.randomUUID(),document:r.value};
  }
  async reviseCashierDocument(target:CashierRevisionTarget,proposed:object):Promise<RevisionDocument>{
    const remote=(this.sync as any).remote;
    if(!remote?.reviseCashierDocument)throw Error('CASHIER_REVISION_SERVER_UNAVAILABLE');
    if((await this.local.pending()).some(c=>c.changes.some(x=>x.entity===target.entity&&x.id===target.id)))throw Error('INVOICE_HAS_PENDING_LOCAL_CHANGES_REVIEW_FIRST');
    const receipt=await remote.reviseCashierDocument({entity:target.entity,documentId:target.id,expectedVersion:target.version,commandId:target.commandId,confirmed:true,proposed});
    const r=receipt?.changes?.find((x:any)=>x.entity===target.entity&&x.id===target.id);
    if(receipt?.commandId!==target.commandId||!r?.value||r.version!==target.version+1||(r.value.returnNumber||r.value.invoiceNumber)!==target.number)throw Error('CASHIER_REVISION_RECEIPT_MISMATCH');
    await this.local.ack(target.commandId,receipt.changes);this.sync.requestSync();return r.value as RevisionDocument;
  }
  async inspectDocumentRecovery(target:RecoveryTarget):Promise<RecoveryInspection>{
    const remote=(this.sync as any).remote;
    if(!remote?.inspectDocumentRecovery)throw Error('يلزم تحديث خادم PostgreSQL لاستخدام مركز المعالجة.');
    if(!target.command.actorId||target.command.actorId!==getCurrentSessionActorId())throw Error('العملية ليست للمستخدم الحالي.');
    return remote.inspectDocumentRecovery(target.command.id,target.document);
  }

  async submitDocumentRecovery(target:RecoveryTarget,inspection:RecoveryInspection,edit:RecoveryEdit|null){
    // Fetch scoped latest evidence and the small catalog subset only on
    // explicit operator action. Never download a full server snapshot.
    const fresh=await this.inspectDocumentRecovery(target);
    if(JSON.stringify(fresh)!==JSON.stringify(inspection))throw Error('تغيرت النسخة المعتمدة. أعد المقارنة قبل المعالجة.');
    let next=null;
    if(edit){
      const keys=recoveryCatalogKeys(target,edit);
      const remote=(this.sync as any).remote;
      const rows=keys.length?await remote.fetchRecordsById(keys):[];
      next=prepareDocumentRecovery(target,fresh,edit,rows,getCurrentSessionActorId());
    }
    await this.sync.withPausedQueueMaintenance(()=>this.local.stageDocumentRecovery(target,next,fresh));
    await this.sync.refreshCounts();
    this.sync.requestSync();
  }

  async getConflicts() {
    return this.local.getConflicts();
  }

  async retryCommand(commandId: string) {
    await this.local.retryCommand(commandId);
    this.sync.requestSync();
  }

  async autoResolveInvoiceConflict(commandId: string): Promise<string> {
    const newNum = await this.local.autoResolveInvoiceConflict(commandId);
    this.sync.requestSync();
    return newNum;
  }

  async clearAllConflicts(): Promise<void> {
    await (this.local as any).clearAllConflicts();
    this.sync.requestSync();
  }

  async discardCommand(commandId: string) {
    await this.local.discardCommand(commandId);
    this.sync.requestSync();
  }

  requestSync() {
    this.sync.requestSync();
  }

  /** Read only THIS device's pending manual journal migration state.
   * No server request and no outbox write: safe while offline.
   */
  async inspectManualJournalQueueReadOnly(){
    return reviewManualJournalQueueReadOnly(await this.local.pending());
  }

  /** On-demand authenticated PostgreSQL counts; does not inspect or change outbox. */
  async inspectPostgresManualJournalLedgerReadinessReadOnly():Promise<ManualJournalLedgerReadinessReport>{
    const remote=(this.sync as any).remote;
    if(typeof remote?.fetchManualJournalLedgerReadiness!=='function')
      throw Error('MANUAL_JOURNAL_SERVER_READINESS_UNAVAILABLE');
    const report=await remote.fetchManualJournalLedgerReadiness();
    if(report?.readOnly!==true||report?.ok!==true||
       !report.counts||report.readyForProduction!==false)
      throw Error('MANUAL_JOURNAL_SERVER_READINESS_INVALID');
    return report as ManualJournalLedgerReadinessReport;
  }

  /** One user-requested PostgreSQL count-only financial chain audit. */
  async inspectPostgresSubledgerCountsReadOnly():Promise<SubledgerAuditCountReport>{
    const remote=(this.sync as any).remote;
    if(typeof remote?.fetchSubledgerAuditCounts!=='function')
      throw Error('SUBLEDGER_AUDIT_SERVER_UNAVAILABLE');
    const report=await remote.fetchSubledgerAuditCounts();
    if(report?.ok!==true||report?.readOnly!==true||
       report.readyForProduction!==false||
       report.noFinancialRecordPayloadReturned!==true||
       report.reconciledAllSubsidiaryBalances!==false||
       !report.counts||!report.counts.findingsByEntity)
      throw Error('SUBLEDGER_AUDIT_INVALID_REPORT');
    // A new desktop may temporarily connect to the previous API. Reject the
    // legacy payload before React tries to render the missing type arrays.
    if(!Array.isArray(report.counts.financialFindingTypes)||
       !Array.isArray(report.counts.operationalFindingTypes)||
       !Number.isSafeInteger(report.counts.verifiedDeletedInvoices)||
       report.counts.verifiedDeletedInvoices<0||
       ![report.counts.unverifiedTombstoneRefs,
         report.counts.unverifiedSoftDeletedRefs,
         report.counts.noInvoiceRecordRefs].every(
           n=>Number.isSafeInteger(n)&&n>=0))
      throw Error('SUBLEDGER_AUDIT_API_UPDATE_REQUIRED');
    const safeKinds=(rows:Array<{kind:string;count:number}>)=>
      rows.length<=200&&rows.every(x=>x&&
        typeof x.kind==='string'&&/^[A-Z0-9_]{3,85}$/.test(x.kind)&&
        Number.isSafeInteger(x.count)&&x.count>=0);
    if(!safeKinds(report.counts.financialFindingTypes)||
       !safeKinds(report.counts.operationalFindingTypes))
      throw Error('SUBLEDGER_AUDIT_INVALID_KIND_COUNTS');
    return report as SubledgerAuditCountReport;
  }

  /** Read-only comparison; does not retry, discard, merge, or publish data. */
  async inspectPendingAgainstServer() {
    const commands=await this.local.pending();
    const remote=(this.sync as any).remote;
    if(!remote||typeof remote.fetchAuthoritativeBootstrap!=='function')
      throw new Error('AUTHORITATIVE_POSTGRES_SNAPSHOT_UNAVAILABLE');
    const snapshot=await remote.fetchAuthoritativeBootstrap();
    return compareQueueWithAuthoritativeRecords(commands,snapshot.records);
  }

  /** Read-only reconciliation: compare the actual browser outbox payload to
   * an authenticated PostgreSQL snapshot, without posting or clearing anything.
   */
  async inspectDeviceQueueV2ReadOnly() {
    const queue=await this.local.pending();
    const remote=(this.sync as any).remote;
    if(!remote||typeof remote.fetchAuthoritativeBootstrap!=='function')
      throw new Error('AUTHORITATIVE_POSTGRES_SNAPSHOT_UNAVAILABLE');
    const snapshot=await remote.fetchAuthoritativeBootstrap();
    if(!Array.isArray(snapshot.records))
      throw new Error('INVALID_AUTHORITATIVE_SNAPSHOT');
    return compareDeviceQueueWithPostgresV2(queue,snapshot.records);
  }

  settingsPublication(expected?:Partial<import('../types').BusinessSettings>){
    return this.local.settingsPublication(expected);
  }

  getCoordinator() {
    return this.sync;
  }

  getLocalDb() {
    return this.local;
  }

  /**
   * A temporarily empty IndexedDB projection must not blank previously visible
   * financial invoices. Verify the complete authenticated PostgreSQL snapshot,
   * then repair only the local confirmed cache (never the offline outbox).
   * A genuinely empty server invoice collection remains authoritative.
   */
  async verifyUnexpectedEmptyInvoiceProjection(): Promise<'recovered' | 'verified-empty'> {
    const remote = (this.sync as any).remote;
    if (!remote || typeof remote.fetchAuthoritativeBootstrap !== 'function')
      throw new Error('AUTHORITATIVE_INVOICE_VERIFICATION_UNAVAILABLE');
    const snapshot = await remote.fetchAuthoritativeBootstrap();
    if (!Array.isArray(snapshot?.records) || !snapshot?.cursor)
      throw new Error('INVALID_AUTHORITATIVE_INVOICE_VERIFICATION');
    const localCursor = await this.local.cursor();
    const localSequence = localCursor?.sequence;
    const serverSequence = snapshot.cursor.sequence;
    if (Number.isSafeInteger(localSequence) &&
        (!Number.isSafeInteger(serverSequence) || serverSequence < localSequence!))
      throw new Error('STALE_AUTHORITATIVE_INVOICE_VERIFICATION');
    const confirmedInvoices = snapshot.records.filter((row: any) =>
      row.entity === 'invoices' && row.value !== null);
    if (!confirmedInvoices.length) return 'verified-empty';
    // Uses an atomic IndexedDB transaction, retains all pending/conflicted
    // commands, and emits one repository change after a successful repair.
    await this.local.refreshAuthoritativeSnapshot(snapshot.records, snapshot.cursor, ['invoices']);
    return 'recovered';
  }

  /** On-demand, read-only PostgreSQL comparison with a guarded local repair.
   * Never synthesizes missing employees, never posts archived browser rows, and
   * never overrides any ID with an unresolved local outbox command.
   */
  async checkEmployeeDirectory() {
    const remote = (this.sync as any).remote;
    if (!remote?.fetchAuthoritativeBootstrap)
      throw new Error('تعذرت قراءة سجل الموظفين المعتمد من PostgreSQL');
    const [before, operations] = await Promise.all([
      this.local.listVisibleGrouped(['employees']),
      this.local.pending()
    ]);
    const snapshot = await remote.fetchAuthoritativeBootstrap();
    if (!Array.isArray(snapshot?.records) || !snapshot.cursor)
      throw new Error('تعذرت قراءة سجل الموظفين من المركزي');
    const employees = (snapshot.records as import('./types').StoredRecord[]).filter(row =>
      row.entity === 'employees' && row.value !== null);
    const describe=(row:{id:string;value?:JsonObject|null})=>({
      id:row.id,
      code:String(row.value?.code||''),
      name:String(row.value?.name||'')
    });
    const centralIds=new Set(employees.map(row=>row.id));
    const localBefore=before.employees||[];
    const existingIds=new Set(localBefore.map(row=>row.id));
    const onlyOnDevice=localBefore.filter(row=>!centralIds.has(row.id)).map(describe);
    const initiallyMissing=employees.filter(row=>!existingIds.has(row.id)).map(describe);
    const recovered=await this.local.restoreMissingEmployees(employees,snapshot.cursor.sequence);
    const [after,audit]=await Promise.all([
      this.local.listVisibleGrouped(['employees']),
      this.local.employeeProjectionHistory()
    ]);
    const afterIds=new Set((after.employees||[]).map(row=>row.id));
    const stillMissing=employees.filter(row=>!afterIds.has(row.id)).map(describe);
    // Historical localStorage is NOT authority. Expose unmatched identifiers
    // only for operator-led recovery, without creating financial or HR records.
    let legacyOnly:Array<{id:string;code:string;name:string}>=[];
    try{
      if(typeof localStorage!=='undefined'&&!secureLoginEnabled()){
        const legacy=JSON.parse(localStorage.getItem('alnoor_press_accounting_v1_employees')||'[]');
        if(Array.isArray(legacy))legacyOnly=legacy
          .filter(row=>row && typeof row.id==='string' && row.id &&
            !centralIds.has(row.id)&&!afterIds.has(row.id))
          .map(describe);
      }
    }catch{/* Local browser legacy storage is optional. */}
    const unresolved=operations.filter(cmd=>cmd.changes.some(change=>change.entity==='employees'))
      .map(cmd=>({
        commandId:cmd.id,status:cmd.status,
        people:cmd.changes.filter(change=>change.entity==='employees')
          .map(change=>describe(change))
      }));
    return {
      // IDs only, used to distinguish a verified PostgreSQL deletion from
      // an incomplete local employee list after a browser reload.
      centralIds:employees.map(row=>row.id),
      centralCount:employees.length,localCount:after.employees.length,
      added:recovered.added,updated:recovered.updated,
      initiallyMissing,stillMissing,onlyOnDevice,legacyOnly,unresolved,
      employeeProjectionHistory:audit
    };
  }

  /** A lightweight count check through the SAME coordinator transport.
   * No second HTTP client, full bootstrap, cursor mutation or SQL writes.
   * A count difference is diagnostic only; equal counts do not prove
   * financial equality or server acknowledgement of a local command.
   */
  async getAuthoritativeEntityCounts():Promise<Readonly<Record<string,number>>>{
    const remote=(this.sync as any).remote;
    if(!remote||typeof remote.fetchRecordManifest!=='function')
      throw new Error('POSTGRES_RECORD_MANIFEST_UNAVAILABLE');
    const manifest=await remote.fetchRecordManifest();
    return countAuthorizedRecordManifest(manifest.records);
  }

  async getCloudSnapshot(): Promise<Record<string, any[]>> {
    const remote = (this.sync as any).remote;
    if (remote && typeof remote.fetchCloudSnapshot === 'function') {
      return remote.fetchCloudSnapshot();
    }
    return {};
  }

  async getAllVisibleGrouped(onlyEntities?: readonly EntityName[]): Promise<Record<string, any[]>> {
    const supported: EntityName[] = onlyEntities ? [...new Set(onlyEntities)] : [
      'invoices', 'parties', 'inventory', 'vouchers', 'printOrders',
      'purchases', 'purchaseReturns', 'salesReturns', 'accounts',
      'treasuries', 'treasuryTransactions', 'employees',
      'employeeAdvances', 'employeeDeductions', 'employeeIncentives',
      'payrollSheets', 'debtClearings', 'cheques', 'chequeActions', 'journalEntries', 'expenses',
      'stockMovements', 'warehouseOperations', 'dailyEntrySheets',
      'companies', 'branches', 'warehouses', 'roles', 'users', 'settings'
    ];
    // One consistent committed record/outbox snapshot across all screen entities.
    const grouped = await this.local.listVisibleGrouped(supported);
    // Exact IDs of old demo records permanently deleted from PostgreSQL.
    // A stale offline outbox must not make them visible as real payroll entries.
    const retiredDemo: Partial<Record<EntityName,string>> = {
      employeeAdvances:'adv-1',
      employeeDeductions:'ded-1',
      employeeIncentives:'inc-1'
    };
    return Object.fromEntries(supported.map(entity => [
      entity, (grouped[entity] ?? [])
        .filter(record => record.id!==retiredDemo[entity])
        .map(record => record.value).filter(Boolean)
    ]));
  }
}
