import {validateStandaloneTreasuryCommand,assertStandaloneEvidence} from './treasury-standalone-validation.mjs';
import {isVoucherAdministrativeUpdate} from './voucher-administration.mjs';
import {allocateVoucherNumber} from './voucher-numbering.mjs';
import {claimNewExpense} from './expense-numbering.mjs';
import {postNewCustomerPayment} from './atomic-customer-payment.mjs';
import {validateNewPurchasePaymentEvidence} from './purchase-payment-evidence.mjs';
import {invoiceVoucherOrigin,isInvoicePaymentEvidence} from './invoice-payment-evidence.compiled.mjs';
import {validateFinancialOpeningCommand} from './financial-opening-validation.mjs';
import {isDeepStrictEqual} from 'node:util';
import {validatePartyOpeningCommand} from './party-opening-validation.mjs';
import {linkedId,isLinkedReceipt} from './voucher-amendment-money.mjs';
import {validateNativeTreasuryTransition} from './native-currency-transition.mjs';
import {validateExpensePostingCommand} from './expense-posting-validation.mjs';
import {validateTreasuryTransferCommand} from './treasury-transfer-validation.mjs';
import {validateEmployeeFinancialCommand} from './employee-financial-validation.mjs';
import {prepareRegistryEdit,applyRegistryItemChanges,bindRegisteredUnitForWrite} from './catalog-unit-registry.mjs';
import {InputError, fingerprint, makeNumber, makeCursor, validateCommand,isTrustedDeletion} from './sync-domain.mjs';
import {preserveOfficialInvoiceFields} from './invoice-amendments.mjs';
import {claimNewPurchase,applyPurchaseClaim,preserveConfirmedPurchaseTransactionNumbers} from './purchase-numbering.mjs';
import {claimAtomicReturn,applyReturnClaim} from './return-numbering.mjs';
import {validateAtomicReturnFromSnapshot} from './atomic-return-validation.mjs';
import {telegramRelevantChanges} from './telegram-delivery.mjs';
import {receiptTelegramOutboxChanges} from './telegram-receipt-format.mjs';
import {sameProductionEvidence} from './atomic-pos-builder.compiled.mjs';
import {validateProductionCatalogChange} from './production-catalog-validation.mjs';
import {validateProductionSaleFromCatalog} from './production-sale-validation.mjs';
import {validateAtomicInvoicePosting} from './atomic-invoice-posting.mjs';
import {authoritativeAtomicSaleEffect,authoritativeAtomicStockMovement} from './atomic-pos-ledger-scope.mjs';
import {assertStableEntitySerial,allocateAutomaticEntityCode} from './entity-identity.mjs';
import {validateInvoiceCounterparty} from './invoice-counterparty.mjs';
import {assertAppendOnlyAccountingEvidence} from './append-only-financial-evidence.mjs';
import {normalizeSingleWarehouseInventory} from './single-warehouse-inventory.mjs';
import {preserveWorkspaceSettingsCredentials} from './workspace-settings-public.mjs';
import {APPROVED_CATALOG_MIGRATION_ID,preserveApprovedCatalogSettings} from './approved-settings-guard.mjs';
import {applySettingsFieldPatch,isSettingsFieldPatch,preserveExpenseItemTemplatesOnLegacySettings} from './settings-field-patch.mjs';
import {assertTreasuryCodeIdentity,assertUniqueTreasuryCode} from './treasury-code-guard.mjs';
import {validateNewFinancialTreasuries} from './treasury-routing-guard.mjs';
import {postNewCustomerReceipt} from './atomic-receipt-posting.mjs';
import {postNewSupplierPayment} from './atomic-supplier-payment.mjs';
import {postChequeAction} from './cheque-posting.mjs';
import {guardSupplierHierarchy} from './cash-supplier.mjs';
import {guardCashCustomerCreation} from './permanent-cash-parties.mjs';
import {synchronizeAtomicSaleAccountCards} from './atomic-pos-account-cache.mjs';
import {settleAtomicPosPaymentTreasuries} from './atomic-pos-treasury-settlement.mjs';
import {forbidRetiredLegacyPrintResurrection} from './retired-legacy-print-guard.mjs';
import {assertPrintOrderAccountingIsolation} from './print-order-accounting-guard.mjs';
import {claimPrintOrderNumber} from './print-order-numbering.mjs';
import {assertNoLegacyStockResurrection} from './legacy-stock-history-guard.mjs';
function parseRows(rows) { return rows.map(r=>({key:r.entity+'\u001f'+r.record_id,entity:r.entity,id:r.record_id,version:Number(r.version),value:r.value})); }
// Financial allocation is exclusively server-authorized and has NO new
// journal, treasury, party, inventory or revenue effects. Only these precise
// document links/settlement counters may change; an old device cannot forge
// an identical-looking trusted command through public /push.
const workshopAllocationFields={
 vouchers:['referenceInvoiceId','workshopAdvanceAllocationId',
   'workshopAdvanceAllocationProof','workshopAdvanceAppliedAt'],
 printOrders:['associatedInvoiceId','workshopAdvanceAllocationId'],
 invoices:['paidAmount','basePaidAmount','receiptVoucherTotalBase',
   'remainingAmount','baseRemainingAmount','status','paymentStatus',
   'workshopAdvanceVoucherId','workshopAdvanceAllocationId']
};
const verifiedWorkshopAllocationDelta=(entity,id,before,after,scope)=>{
 if(!scope?.approved||!before||!after||typeof after!=='object')return false;
 const expected={vouchers:scope.voucherId,printOrders:scope.orderId,
  invoices:scope.invoiceId}[entity];
 if(!expected||id!==expected||before.id!==id||after.id!==id)return false;
 const strip=v=>Object.fromEntries(Object.entries(v).filter(
  ([key])=>!workshopAllocationFields[entity].includes(key)));
 if(!isDeepStrictEqual(strip(before),strip(after)))return false;
 if(entity==='vouchers')return before.workshopAdvanceVersion===1&&
   !before.referenceInvoiceId&&after.referenceInvoiceId===scope.invoiceId&&
   after.workshopAdvanceAllocationId===scope.commandId&&
   after.workshopAdvanceAllocationProof===scope.proof&&
   typeof after.workshopAdvanceAppliedAt==='string';
 if(entity==='printOrders')return !before.associatedInvoiceId&&
   after.associatedInvoiceId===scope.invoiceId&&
   after.workshopAdvanceAllocationId===scope.commandId;
 return after.workshopAdvanceVoucherId===scope.voucherId&&
   after.workshopAdvanceAllocationId===scope.commandId;
};

export class SyncService {
  constructor(pool) {this.pool=pool;}
  async withTx(fn, isolation='READ COMMITTED') {
    const client=await this.pool.connect();
    try { await client.query('BEGIN ISOLATION LEVEL '+isolation); const result=await fn(client); await client.query('COMMIT'); return result; }
    catch(err){await client.query('ROLLBACK').catch(()=>{});throw err;}
    finally {client.release();}
  }
  async head(workspace) {
    const r=await this.pool.query('SELECT next_sequence FROM sync_workspaces WHERE id=$1',[workspace]);
    return Number(r.rows[0]?.next_sequence ?? 0);
  }
  async bootstrap(workspace) {
    return this.withTx(async client=>{
      const w=await client.query('SELECT next_sequence FROM sync_workspaces WHERE id=$1',[workspace]);
      const r=await client.query('SELECT entity,record_id,version,value FROM sync_records WHERE workspace=$1 ORDER BY entity,record_id',[workspace]);
      return {records:parseRows(r.rows),cursor:makeCursor(w.rows[0]?.next_sequence ?? 0)};
    },'REPEATABLE READ READ ONLY');
  }
  /** Exact rows for an authenticated bootstrap manifest; include tombstones
   * so the initial cursor keeps the same semantics as the full snapshot.
   * The HTTP boundary validates bounded keys and checks the exact versions. */
  async resolveAccountBootstrapRecords(workspace,keys){
    const entities=keys.map(k=>k.entity),ids=keys.map(k=>k.id);
    const result=await this.pool.query(
      `SELECT records.entity,records.record_id,records.version,records.value
       FROM unnest($2::text[],$3::text[]) AS requested(entity,record_id)
       JOIN sync_records AS records
         ON records.workspace=$1 AND records.entity=requested.entity
         AND records.record_id=requested.record_id`,
      [workspace,entities,ids]);
    return parseRows(result.rows);
  }
  /** Lightweight, consistent SQL identity/version catalogue. The HTTP route
   * applies the CURRENT authenticated user's read/branch policy before exposing
   * any IDs. Values never leave the server in the manifest.
   */
  async recordManifest(workspace){
    return this.withTx(async client=>{
      const [head,rows]=await Promise.all([
        client.query('SELECT next_sequence FROM sync_workspaces WHERE id=$1',[workspace]),
        client.query('SELECT entity,record_id,version,value FROM sync_records WHERE workspace=$1 AND value IS NOT NULL ORDER BY entity,record_id',[workspace])
      ]);
      return {records:parseRows(rows.rows),cursor:makeCursor(head.rows[0]?.next_sequence??0)};
    },'REPEATABLE READ READ ONLY');
  }

  /** Fetch ONLY the exact records missing/stale on one device. No cursor
   * movement, no SQL mutations, no financial write, no complete bootstrap.
   */
  async resolveRecords(workspace,keys){
    if(!Array.isArray(keys)||keys.length<1||keys.length>80 ||
       keys.some(k=>!k||typeof k.entity!=='string'||
         !/^[a-zA-Z][a-zA-Z0-9]{0,63}$/.test(k.entity)||
         typeof k.id!=='string'||!/^[a-zA-Z0-9_-]{1,200}$/.test(k.id)))
      throw new InputError('INVALID_RECORD_RESOLUTION_KEYS',400);
    const entities=keys.map(k=>k.entity),ids=keys.map(k=>k.id);
    const result=await this.pool.query(
      `SELECT records.entity,records.record_id,records.version,records.value
       FROM unnest($2::text[],$3::text[]) AS requested(entity,record_id)
       JOIN sync_records AS records
         ON records.workspace=$1 AND records.entity=requested.entity
         AND records.record_id=requested.record_id
       WHERE records.value IS NOT NULL`,
      [workspace,entities,ids]
    );
    return parseRows(result.rows);
  }

  async pull(workspace,after=0,limit=100) {
    if (!Number.isSafeInteger(after)||after<0||!Number.isSafeInteger(limit)||limit<1||limit>500) throw new InputError('INVALID_CURSOR');
    const r=await this.pool.query('SELECT sequence,command_id,changes FROM sync_events WHERE workspace=$1 AND sequence>$2 ORDER BY sequence ASC LIMIT $3',[workspace,after,limit]);
    return r.rows.map(x=>({commandId:x.command_id,changes:x.changes,cursor:makeCursor(x.sequence)}));
  }
  async push(workspace,command,actorId=null) {
    validateCommand(command,workspace);
    validateAtomicInvoicePosting(command);
    return this.withTx(client=>this.pushInTx(workspace,command,actorId,client));
  }
  // Internal only: must be called inside an open PostgreSQL transaction.
  async pushInTx(workspace,command,actorId,client,authorizedRevisionInvoiceId=null,authorizedMiniPurchase=false,authorizedAccountTransferId=null,trustedInvoiceDeletion=null,trustedCashierRevision=null,trustedMiniSale=false,trustedCashPartySeed=false,authorizedInitialPostingId=null,authorizedVoucherReversalId=null,
    authorizedVoucherReversalInvoiceId=null,authorizedWorkshopAllocation=null,trustedVoucherTreasuryRevision=null,trustedVoucherAmendment=null,trustedAmendedReversal=null) {
    validateCommand(command,workspace,trustedInvoiceDeletion);
    // A treasury correction is never a generic snapshot edit. Only the
    // server planner can pass the exact locked changes through this gateway.
    if(trustedVoucherTreasuryRevision&&(
      trustedVoucherTreasuryRevision.commandId!==command.id||
      !isDeepStrictEqual(trustedVoucherTreasuryRevision.changes,command.changes)||
      command.changes.filter(c=>c.entity==='vouchers').length!==1||
      !command.changes.some(c=>c.entity==='vouchers'&&c.id===trustedVoucherTreasuryRevision.voucherId)||
      command.changes.some(c=>!['vouchers','journalEntries','treasuries','accounts'].includes(c.entity))))
      throw new InputError('VOUCHER_TREASURY_REVISION_TRUST_SCOPE_INVALID',403);

    const amendmentVoucher=trustedVoucherAmendment&&command.changes.find(c=>c.entity==='vouchers'&&c.id===trustedVoucherAmendment.voucherId)?.value;
    const amendmentLinkedId=amendmentVoucher&&linkedId(amendmentVoucher);
    const amendmentLinkedEntity=amendmentLinkedId?(isLinkedReceipt(amendmentVoucher)?'invoices':'purchases'):null;
    const amendmentLinkedChange=c=>!!trustedVoucherAmendment&&!!amendmentLinkedId&&c.entity===amendmentLinkedEntity&&c.id===amendmentLinkedId&&c.expectedVersion>0;
    // General financial amendment is a reserved server-only intent.
    if(command.id.startsWith('vam-')!==!!trustedVoucherAmendment||
       trustedVoucherAmendment&&(
        trustedVoucherAmendment.commandId!==command.id||
        !isDeepStrictEqual(trustedVoucherAmendment.changes,command.changes)||
        command.changes.filter(c=>c.entity==='vouchers').length!==1||
        !command.changes.some(c=>c.entity==='vouchers'&&c.id===trustedVoucherAmendment.voucherId&&c.expectedVersion>0)||
        command.changes.some(c=>!['vouchers','journalEntries','treasuries','accounts','parties'].includes(c.entity)&&!amendmentLinkedChange(c))||
        (amendmentLinkedId&&command.changes.filter(amendmentLinkedChange).length!==1)))
      throw new InputError('VOUCHER_AMENDMENT_SERVER_ONLY',403);
    const reversedVoucher=trustedAmendedReversal&&command.changes.find(c=>c.entity==='vouchers'&&c.id===authorizedVoucherReversalId)?.value;
    const reversalLinkedId=reversedVoucher&&linkedId(reversedVoucher);
    const reversalLinkedEntity=reversalLinkedId?(isLinkedReceipt(reversedVoucher)?'invoices':'purchases'):null;
    const reversalLinkedChange=c=>!!trustedAmendedReversal&&!!reversalLinkedId&&c.entity===reversalLinkedEntity&&c.id===reversalLinkedId&&c.expectedVersion>0;
    if(trustedAmendedReversal&&(
       trustedAmendedReversal.voucherId!==authorizedVoucherReversalId||trustedAmendedReversal.commandId!==command.id||
       !isDeepStrictEqual(trustedAmendedReversal.changes,command.changes)||!reversedVoucher?.voucherRevisionHistory||
       reversedVoucher.status!=='reversed'||reversedVoucher.reversalCommandId!==command.id||
       command.changes.filter(c=>c.entity==='vouchers').length!==1||
       command.changes.some(c=>!['vouchers','journalEntries','treasuries','accounts','parties'].includes(c.entity)&&!reversalLinkedChange(c))||
       reversalLinkedId&&command.changes.filter(reversalLinkedChange).length!==1))
      throw new InputError('VOUCHER_AMENDMENT_REVERSAL_TRUST_INVALID',403);
    if(authorizedInitialPostingId!==null &&
       (authorizedRevisionInvoiceId!==authorizedInitialPostingId||
        command.atomicInvoiceId!==authorizedInitialPostingId))
      throw new InputError('INVOICE_INITIAL_POSTING_SERVER_ONLY',403);
    if(authorizedVoucherReversalInvoiceId!==null &&
       (!authorizedVoucherReversalId||
        !command.changes.some(c=>c.entity==='vouchers'&&
          c.id===authorizedVoucherReversalId&&
          c.value?.referenceInvoiceId===authorizedVoucherReversalInvoiceId&&
          c.value?.status==='reversed'&&
          c.value?.reversalCommandId===command.id)))
      throw new InputError('VOUCHER_REVERSAL_LINKED_INVOICE_SERVER_ONLY',403);
    if(authorizedWorkshopAllocation!==null){
      const s=authorizedWorkshopAllocation;
      const expected={vouchers:s.voucherId,printOrders:s.orderId,
        invoices:s.invoiceId};
      if(s.approved!==true||s.actorId!==actorId||s.commandId!==command.id||
         !/^[a-f0-9]{64}$/.test(String(s.proof||''))||
         command.changes.length!==3||
         Object.keys(expected).some(entity=>!command.changes.some(
           c=>c.entity===entity&&c.id===expected[entity]))||
         command.changes.some(c=>expected[c.entity]!==c.id))
        throw new InputError('WORKSHOP_ALLOCATION_TRUST_SCOPE_INVALID',403);
    }
    validateAtomicInvoicePosting(command,authorizedInitialPostingId);
    if(command.miniSaleSettlement===true&&trustedMiniSale!==true)throw new InputError('MINI_SALE_SETTLEMENT_REQUIRES_SERVER',403);
    const internalReceipt=c=>c?.entity==='vouchers'&&((trustedMiniSale===true&&command.miniSaleSettlement===true&&invoiceVoucherOrigin(c.value)==='sale'&&c.value.relatedDocId===command.atomicInvoiceId)||(authorizedRevisionInvoiceId&&invoiceVoucherOrigin(c.value)==='revision'&&c.value.relatedDocId===authorizedRevisionInvoiceId));
    if(command.changes.some(c=>c.entity==='chequeActions')&&
      (command.changes.length!==1||command.changes[0].entity!=='chequeActions'))
      throw new InputError('CHEQUE_SINGLE_ACTION_REQUIRED',422);
    const hash=fingerprint(command);
    // Only the internal, already-authorized Telegram purchase worker may
    // reconcile legacy warehouse presentation maps after a true stock receipt.
    // The public push endpoint never receives this privileged boolean.
    const trustedMiniPurchase=authorizedMiniPurchase===true&&
      command.changes.some(c=>c.entity==='purchases'&&
       c.id==='pur-mini-'+command.id&&c.value?.source==='telegram-mini');
    const trustedMiniExpense=authorizedMiniPurchase===true&&command.changes.some(c=>c.entity==='expenses'&&c.expectedVersion===0&&c.id==='exp-mini-'+command.id&&c.value?.source==='telegram-mini'&&c.value?.documentType==='purchase_invoice');

      // Serializing all commits per workspace guarantees a commit-ordered, gap-free cursor.
      await client.query('INSERT INTO sync_workspaces(id) VALUES($1) ON CONFLICT(id) DO NOTHING',[workspace]);
      const ws=await client.query('SELECT next_sequence,next_invoice FROM sync_workspaces WHERE id=$1 FOR UPDATE',[workspace]);
      const duplicate=await client.query('SELECT fingerprint,receipt,actor_id FROM sync_commands WHERE workspace=$1 AND command_id=$2',[workspace,command.id]);
      if (duplicate.rows.length) {
        if (duplicate.rows[0].fingerprint!==hash) throw new InputError('IDEMPOTENCY_KEY_REUSED',409);
        if (actorId !== null && duplicate.rows[0].actor_id!==actorId)
          throw new InputError('COMMAND_OWNER_MISMATCH',403);
        return duplicate.rows[0].receipt;
      }
      // Legacy browser balance auto-reconciliation used to send ALL 71 party
      // snapshots as independent writes. Never let stale bulk snapshots replace
      // authoritative party balances, even if their versions still match.
      await validateProductionSaleFromCatalog(client,workspace,command,authorizedInitialPostingId);
      const expenseFinancial=await validateExpensePostingCommand(client,workspace,command,{trustedMiniPurchase:trustedMiniExpense,authorizedAccountTransferId});
      await validateTreasuryTransferCommand(client,workspace,command);
      const standaloneTreasury=await validateStandaloneTreasuryCommand(client,workspace,command);
      const partyOpeningChanges=await validatePartyOpeningCommand(client,workspace,command);
      // Under the workspace lock, with the original request fingerprint already
      // captured above. The ledger and event receive only authoritative effects.
      if(partyOpeningChanges)command={...command,changes:partyOpeningChanges};
      await validateFinancialOpeningCommand(client,workspace,command);
      const employeeFinancial=await validateEmployeeFinancialCommand(client,workspace,command);
      if(!expenseFinancial&&!employeeFinancial&&!standaloneTreasury&&command.changes.some(c=>c.entity==='vouchers'&&c.expectedVersion===0&&c.value?.type==='receipt'&&!internalReceipt(c)) && command.changes.length!==1)
        throw new InputError('RECEIPT_SERVER_ATOMIC_POSTING_REQUIRES_SINGLE_VOUCHER',422);
      const partyOnlyBulk=command.changes.length>10 &&
        command.changes.every(change=>change.entity==='parties');
      if(partyOnlyBulk) throw new InputError('BULK_PARTY_SNAPSHOT_REJECTED_USE_LEDGER_RECONCILIATION',409);
      await validateAtomicReturnFromSnapshot(client,workspace,command);
      const returnClaim=await claimAtomicReturn(client,workspace,command);
      validateNewPurchasePaymentEvidence(command);
      const purchaseClaim=await claimNewPurchase(client,workspace,command);
      const expenseClaim=await claimNewExpense(client,workspace,command,expenseFinancial,trustedMiniExpense);
      const expenseSerials=new Map();
      if(expenseFinancial){const settlement=command.changes.find(c=>c.entity==='vouchers'&&c.expectedVersion===0&&c.value?.expensePaymentOrigin==='settlement'&&c.value?.type==='payment');if(settlement)expenseSerials.set(settlement.id,await allocateVoucherNumber(client,workspace,'PAY'));}
      let nextInvoice=Number(ws.rows[0].next_invoice);
      const applied=[];
      let administrativeVoucherOnly=false;
      const hasInventoryUpdate=command.changes.some(change=>change.entity==='inventory');
      const warehouses=hasInventoryUpdate?(await client.query(
        "SELECT record_id AS id,value->>'name' AS name,value->>'branchId' AS branch_id,value->>'status' AS status FROM sync_records WHERE workspace=$1 AND entity='warehouses' AND value IS NOT NULL",
        [workspace])).rows:[];
      const singleWarehouseId=warehouses.length===1?warehouses[0].id:null;
      // Only server-validated initial posting and trusted version-2 Telegram
      // sales may apply the exact multi-warehouse partition in this lock.
      const initialWarehouseDirectory=((authorizedInitialPostingId!==null &&
        authorizedInitialPostingId===command.atomicInvoiceId)||(trustedMiniSale===true&&command.miniSaleSettlement===true&&command.changes.some(c=>c.entity==='invoices'&&c.value?.financialContract===2)))&&warehouses.length>1
        ?warehouses.map(w=>({id:w.id,name:w.name,
          branchId:w.branch_id,status:w.status})):null;
      // The workspace row is locked for the full command. Cache the indexed
      // voucher lookup across new journal and treasury movements referencing
      // the same document, reusing the ordinary record lookup contract.
      const amendmentHistoryCache=new Map();
      const hasAmendedVoucher=async id=>{
        if(!amendmentHistoryCache.has(id)){
          const row=(await client.query('SELECT version,value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3',[workspace,'vouchers',id])).rows[0];
          amendmentHistoryCache.set(id,Array.isArray(row?.value?.voucherRevisionHistory));
        }
        return amendmentHistoryCache.get(id);
      };
      for(const change of command.changes) {
        const previous=await client.query('SELECT version,value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3',[workspace,change.entity,change.id]);
        const old=previous.rows[0]; const actual=old?Number(old.version):0;
        const verifiedWorkshopAllocation=verifiedWorkshopAllocationDelta(
          change.entity,change.id,old?.value,change.value,
          authorizedWorkshopAllocation);
        if(authorizedWorkshopAllocation&&!verifiedWorkshopAllocation)
          throw new InputError('WORKSHOP_ALLOCATION_UNVERIFIED_CHANGE',403);
        const voucherAmendmentEdit=!!trustedVoucherAmendment&&change.entity==='vouchers'&&change.id===trustedVoucherAmendment.voucherId;
        const voucherTreasuryEdit=voucherAmendmentEdit||!!trustedVoucherTreasuryRevision&&change.entity==='vouchers'&&change.id===trustedVoucherTreasuryRevision.voucherId;
        const voucherAdministrativeEdit=isVoucherAdministrativeUpdate(command,change,old?.value);
        if(change.entity==='vouchers'&&(old?.value?.voucherRevisionHistory||change.value?.voucherRevisionHistory||
           change.value?._voucherAmendmentIntentV1)&&!voucherAmendmentEdit&&
           !(voucherAdministrativeEdit&&isDeepStrictEqual(old?.value?.voucherRevisionHistory,change.value?.voucherRevisionHistory))&&
           !(authorizedVoucherReversalId===change.id&&isDeepStrictEqual(old?.value?.voucherRevisionHistory,change.value?.voucherRevisionHistory))&&
           !isDeepStrictEqual(old?.value,change.value))
          throw new InputError('VOUCHER_AMENDMENT_HISTORY_SERVER_ONLY',403);
        if(change.entity==='journalEntries'&&(old?.value?.referenceType==='voucher_amendment'||old?.value?.amendmentId)&&!isDeepStrictEqual(old.value,change.value))
          throw new InputError('VOUCHER_AMENDMENT_JOURNAL_IMMUTABLE',409);
        if(['journalEntries','treasuryTransactions'].includes(change.entity)&&
           (change.value?.referenceType==='voucher_amendment'||change.value?.amendmentId)&&
           (!trustedVoucherAmendment||actual!==0||change.entity!=='journalEntries'||
            change.value.referenceId!==trustedVoucherAmendment.voucherId||change.value.amendmentId!==command.id))
          throw new InputError('VOUCHER_AMENDMENT_EVIDENCE_SERVER_ONLY',403);
        // An unmarked extra journal for an amended voucher would poison
        // the immutable evidence graph just as surely as editing its source.
        if(change.entity==='journalEntries'&&change.value?.referenceId&&
           !isDeepStrictEqual(old?.value,change.value)&&
           trustedVoucherAmendment?.voucherId!==change.value.referenceId&&
           !(authorizedVoucherReversalId===change.value.referenceId&&change.value.referenceType==='voucher_reversal')){
          if(await hasAmendedVoucher(change.value.referenceId))throw new InputError('VOUCHER_AMENDMENT_JOURNAL_IMMUTABLE',409);
        }
        if(voucherAdministrativeEdit)administrativeVoucherOnly=true;
        if(command.id.startsWith('voucher-admin-')&&!voucherAdministrativeEdit)
          throw new InputError('VOUCHER_ADMINISTRATIVE_FIELDS_ONLY',409);
        // Keep original receipt/payment journals immutable once included in
        // a correction chain; only read an extra row on an actual journal edit.
        if(change.entity==='journalEntries'&&['receipt','payment'].includes(old?.value?.referenceType)&&
           !isDeepStrictEqual(old.value,change.value)){
          const corrected=await client.query("SELECT 1 FROM sync_records WHERE workspace=$1 AND entity='vouchers' AND record_id=$2 AND (jsonb_typeof(value->'treasuryRevisionHistory')='array' OR jsonb_typeof(value->'voucherRevisionHistory')='array') LIMIT 1",[workspace,old.value.referenceId]);
          if(corrected.rows.length)throw new InputError('VOUCHER_TREASURY_ORIGINAL_JOURNAL_IMMUTABLE',409);
        }
        if(change.entity==='journalEntries'&&(old?.value?.referenceType==='voucher_treasury_correction'||old?.value?.voucherTreasuryRevisionId)&&!isDeepStrictEqual(old.value,change.value))
          throw new InputError('VOUCHER_TREASURY_JOURNAL_IMMUTABLE',409);
        if(change.entity==='journalEntries'&&(change.value?.referenceType==='voucher_treasury_correction'||change.value?.voucherTreasuryRevisionId)&&
           (!trustedVoucherTreasuryRevision||change.value.referenceId!==trustedVoucherTreasuryRevision.voucherId||
            change.value.voucherTreasuryRevisionId!==command.id||change.id!=='je-vtr-'+command.id||actual!==0))
          throw new InputError('VOUCHER_TREASURY_JOURNAL_SERVER_ONLY',403);
        if(change.entity==='vouchers'&&(old?.value?.treasuryRevisionHistory||change.value?.treasuryRevisionHistory)&&
          !voucherTreasuryEdit&&!voucherAdministrativeEdit&&!(authorizedVoucherReversalId===change.id&&isDeepStrictEqual(old?.value?.treasuryRevisionHistory,change.value?.treasuryRevisionHistory))&&!isDeepStrictEqual(old?.value,change.value))
          throw new InputError('VOUCHER_TREASURY_HISTORY_SERVER_ONLY',409);
        if(change.entity==='journalEntries'&&old?.value?.referenceType==='party_opening'&&!isDeepStrictEqual(old.value,change.value))
          throw new InputError('PARTY_OPENING_JOURNAL_IMMUTABLE',409);
        if(change.entity==='journalEntries'&&old?.value?.referenceType==='cheque')
          throw new InputError('CHEQUE_JOURNAL_SERVER_ONLY',403);
        if(change.entity==='journalEntries'&&change.value?.referenceType==='voucher_reversal'&&
           (authorizedVoucherReversalId!==change.value.referenceId||
            change.id!=='je-voucher-reversal-'+authorizedVoucherReversalId))
          throw new InputError('VOUCHER_REVERSAL_JOURNAL_SERVER_ONLY',403);
        if(change.entity==='accounts'&&['1135','1136','1137','2185','2186'].includes(old?.value?.code))
          throw new InputError('CHEQUE_SUSPENSE_ACCOUNT_SERVER_ONLY',403);
        if(change.entity==='vouchers'){
          // A print-order advance cannot be forged by a payment, an internal
          // purchase/sale voucher or a later edit of an unrelated receipt.
          const tagged=change.value?.workshopOrderId!==undefined||
            change.value?.workshopAdvanceVersion!==undefined;
          if(tagged&&(actual===0&&(change.value?.type!=='receipt'||
             expenseFinancial||employeeFinancial||standaloneTreasury||internalReceipt(change))||
             actual>0&&old?.value?.workshopAdvanceVersion!==1))
            throw new InputError('WORKSHOP_ADVANCE_RECEIPT_ORIGIN_INVALID',409);
          // Preserve authenticated workshop-advance receipt provenance. A
          // generic browser snapshot must not remove its link to the job.
          if(actual>0&&old?.value?.workshopAdvanceVersion===1&&
             !isDeepStrictEqual(old.value,change.value)&&
             authorizedVoucherReversalId!==change.id&&
             !verifiedWorkshopAllocation)
            throw new InputError('WORKSHOP_ADVANCE_VOUCHER_IMMUTABLE',409);
          // Committed voucher reversals are audit evidence. A generic sync
          // snapshot must never fabricate or undo a server reversal marker.
          if(actual>0&&old?.value?.reversalCommandId &&
             !isDeepStrictEqual(old.value,change.value))
            throw new InputError('REVERSED_VOUCHER_IMMUTABLE',409);
          if(actual>0&&change.value?.reversalCommandId&&
             (authorizedVoucherReversalId!==change.id||
              change.value.reversalCommandId!==command.id||
              change.value.status!=='reversed'))
            throw new InputError('VOUCHER_REVERSAL_SERVER_ONLY',403);
          if(actual>0&&isInvoicePaymentEvidence(old?.value)&&!isDeepStrictEqual(old.value,change.value)&&!isTrustedDeletion(trustedInvoiceDeletion,change))throw new InputError('INVOICE_PAYMENT_EVIDENCE_REQUIRES_SOURCE_DOCUMENT',409);
          const origin=invoiceVoucherOrigin(change.value);
          if(actual>0&&origin&&!isInvoicePaymentEvidence(old?.value))throw new InputError('VOUCHER_ORIGIN_IMMUTABLE',409);
          if(actual===0&&origin){
            const purchase=origin==='purchase'&&((command.changes.some(c=>c.entity==='purchases'&&c.id===change.value.relatedDocId&&c.expectedVersion===0&&c.value))||(trustedCashierRevision?.entity==='purchases'&&trustedCashierRevision.id===change.value.relatedDocId));
            if(!purchase&&!internalReceipt(change))throw new InputError('INVOICE_PAYMENT_EVIDENCE_REQUIRES_SOURCE_DOCUMENT',409);
          }
        }
        if(['invoices','purchases','vouchers'].includes(change.entity) && old && old.value===null && change.value!==null)throw new InputError('DELETED_INVOICE_CANNOT_BE_RESURRECTED',409);
        // Outdated/offline browsers may still propose a year-prefixed legacy
        // clearing without transferVersion. Never allow them to bypass the
        // central workspace-locked official eight-digit serial allocator.
        // The originating device retains its pending command for recovery.
        if(change.entity==='debtClearings'&&actual===0&&authorizedAccountTransferId!==change.id)
          throw new InputError('CLEARING_CREATION_REQUIRES_ATOMIC_ENDPOINT',403);
        if(change.entity==='debtClearings'&&([2,3].includes(old?.value?.transferVersion)||[2,3].includes(change.value?.transferVersion))&&
          (authorizedAccountTransferId!==change.id||actual!==0))
          throw new InputError('ACCOUNT_TRANSFER_REQUIRES_ATOMIC_ENDPOINT',403);
        if(change.entity==='journalEntries'&&([2,3].includes(old?.value?.accountTransferVersion)||[2,3].includes(change.value?.accountTransferVersion))&&
          (authorizedAccountTransferId!==change.value?.referenceId||actual!==0))
          throw new InputError('ACCOUNT_TRANSFER_JOURNAL_REQUIRES_ATOMIC_ENDPOINT',403);
        if(['journalEntries','printOrders','debtClearings'].includes(change.entity))
          await forbidRetiredLegacyPrintResurrection(client,workspace,change,authorizedAccountTransferId);
        if(change.entity==='printOrders'){
          assertPrintOrderAccountingIsolation(old?.value??null,change.value,
            change.id,verifiedWorkshopAllocation?{
              allowInvoiceLink:authorizedWorkshopAllocation}:undefined);
          if(old?.value&&(change.value===null||
             (change.value?.status==='cancelled'&&old.value.status!=='cancelled'))){
            // A zero-amount workshop note may still have a separate verified
            // advance receipt. Never erase or cancel its anchor before the
            // advance is explicitly settled or reversed by a verified route.
            const advances=await client.query(
              "SELECT record_id FROM sync_records WHERE workspace=$1 AND entity='vouchers' AND value->>'workshopOrderId'=$2 AND value IS NOT NULL LIMIT 1",
              [workspace,change.id]);
            if(advances.rows.length)
              throw new InputError('WORKSHOP_ORDER_HAS_ADVANCE_REQUIRES_RECONCILIATION',409);
          }
          if(actual===0&&change.value){
            const duplicate=await client.query(
              "SELECT record_id FROM sync_records WHERE workspace=$1 AND entity='printOrders' AND value->>'orderNumber'=$2 AND record_id<>$3 LIMIT 1",
              [workspace,change.value.orderNumber,change.id]);
            if(duplicate.rows.length)
              throw new InputError('PRINT_ORDER_NUMBER_CONFLICT_REVIEW_REQUIRED',409);
          }
        }
        if(!expenseFinancial&&['journalEntries','vouchers'].includes(change.entity)&&old?.value?.expensePostingVersion===1&&JSON.stringify(old.value)!==JSON.stringify(change.value))throw new InputError('EXPENSE_POSTING_EVIDENCE_IMMUTABLE',409);
        if(!expenseFinancial&&!employeeFinancial&&['journalEntries','vouchers'].includes(change.entity)&&old?.value?.employeePostingVersion===3&&JSON.stringify(old.value)!==JSON.stringify(change.value))
          throw new InputError('EMPLOYEE_POSTING_EVIDENCE_IMMUTABLE',409);
        if(!expenseFinancial&&!employeeFinancial&&!standaloneTreasury&&change.entity==='journalEntries'&&actual===0&&change.value?.referenceType==='receipt')
          throw new InputError('RECEIPT_JOURNAL_IS_SERVER_MANAGED',409);
        const isFieldPatch=change.entity==='settings'&&isSettingsFieldPatch(change.value);
        // A NEW atomic invoice may be based on an older version of an
        // existing stock item or debtor. Rebase only these two derived effects
        // against the current PostgreSQL record, in this locked transaction.
        // New records, old/same invoice IDs and other financial writes remain strict.
        const atomicRebase=!!command.atomicInvoiceId &&
          ['inventory','parties'].includes(change.entity) &&
          Number.isSafeInteger(change.expectedVersion) &&
          change.expectedVersion>=1 && actual>=change.expectedVersion;
        if(actual!==change.expectedVersion && !isFieldPatch && !atomicRebase)
          throw new InputError('VERSION_CONFLICT',409,{entity:change.entity,id:change.id,expectedVersion:change.expectedVersion,actualVersion:actual});
        let val=isFieldPatch
          ? applySettingsFieldPatch(old?.value,change.value,actual,change.expectedVersion)
          : change.value;
        const cashierRevisionDoc=trustedCashierRevision?.entity===change.entity&&trustedCashierRevision?.id===change.id;
        if(change.entity==='purchases'&&old?.value?.isOfficial===true&&val!=null&&!cashierRevisionDoc&&!amendmentLinkedChange(change)&&!reversalLinkedChange(change)&&!isDeepStrictEqual(old.value,val))throw new InputError('POSTED_PURCHASE_REQUIRES_SERVER_REVISION',409);
        if(change.entity==='purchases'&&old?.value&&Number(old.value.paymentVoucherTotalBase||0)>0&&!cashierRevisionDoc&&!amendmentLinkedChange(change)&&!reversalLinkedChange(change)&&JSON.stringify(old.value)!==JSON.stringify(val))throw new InputError('POSTED_PURCHASE_LINKED_SETTLEMENT_REVIEW_REQUIRED',409);
        if(change.entity==='purchases'&&!isTrustedDeletion(trustedInvoiceDeletion,change)&&old?.value&&val?.inventoryLedgerAccountCode!==old.value.inventoryLedgerAccountCode)
          throw new InputError('PURCHASE_INVENTORY_LEDGER_IMMUTABLE',409);
        if(change.entity==='purchases'&&!isTrustedDeletion(trustedInvoiceDeletion,change)&&old?.value?.invoiceNumber&&val?.invoiceNumber!==old.value.invoiceNumber)
          throw new InputError('OFFICIAL_PURCHASE_NUMBER_IMMUTABLE',409);
        await guardSupplierHierarchy(client,workspace,change,old?.value,val,actorId,trustedCashPartySeed,authorizedAccountTransferId,command);
        guardCashCustomerCreation(change,old?.value,val,actorId,trustedCashPartySeed);
        if(expenseSerials.size&&val){
          if(change.entity==='vouchers'&&expenseSerials.has(change.id))val={...val,voucherNumber:expenseSerials.get(change.id)};
          if(change.entity==='expenses'&&Array.isArray(val.settlements)){const settlements=val.settlements.map(x=>expenseSerials.has(x.id)?{...x,voucherNumber:expenseSerials.get(x.id)}:x);const last=settlements.at(-1);val={...val,settlements,...(last&&expenseSerials.has(last.id)?{voucherNumber:last.voucherNumber}:{})};}
          if(change.entity==='treasuries'&&Array.isArray(val.transactions))val={...val,transactions:val.transactions.map(x=>expenseSerials.has(x.referenceId)?{...x,voucherNumber:expenseSerials.get(x.referenceId)}:x)};
        }
        if(change.entity==='printOrders'&&actual===0&&val){
          // The original offline ticket ID and sync fingerprint are preserved.
          // Only PostgreSQL assigns the globally claimed JOB serial while
          // holding the workspace lock. The resulting official number is
          // delivered in the ordinary one-record event/receipt.
          val=await claimPrintOrderNumber(client,workspace,change.id,val);
        }
        val=applyPurchaseClaim(change,val,purchaseClaim);
        if(change.entity==="expenses"&&expenseClaim?.id===change.id&&val)val={...val,invoiceNumber:expenseClaim.number};
        if(change.entity==="expenses"&&expenseFinancial&&old?.value?.invoiceNumber&&val&&val.invoiceNumber===undefined)val={...val,invoiceNumber:old.value.invoiceNumber};
        if(change.entity==="expenses"&&old?.value?.invoiceNumber&&val?.invoiceNumber!==old.value.invoiceNumber)throw new InputError("EXPENSE_NUMBER_IMMUTABLE",409);
        val=applyReturnClaim(change,val,returnClaim);
        if(['salesReturns','purchaseReturns'].includes(change.entity)&&old?.value?.postingVersion===2&&!cashierRevisionDoc&&JSON.stringify(old.value)!==JSON.stringify(val))throw new InputError('POSTED_RETURN_IMMUTABLE',409);
        if(change.entity==='treasuries'){
          // The source of truth for cleared cheque treasury movements is the
          // server-side lifecycle adapter. Do not let ordinary treasury-sync
          // updates remove/alter these or forge a fresh cheque bank credit.
          // Protect the entire correction chain including the original movement.
          const oldTx=old?.value?.transactions||[],newTx=val?.transactions||[];
          const protectedIds=new Set(oldTx.filter(t=>t.voucherTreasuryRevisionId||t.referenceType==='voucher_treasury_correction').flatMap(t=>[t.id,t.originalTransactionId].filter(Boolean)));
          if(oldTx.some(t=>protectedIds.has(t.id)&&newTx.filter(x=>x.id===t.id&&isDeepStrictEqual(x,t)).length!==1)||
             newTx.some(t=>(t.voucherTreasuryRevisionId||t.referenceType==='voucher_treasury_correction')&&
               !oldTx.some(x=>x.id===t.id)&&(!trustedVoucherTreasuryRevision||
                t.referenceId!==trustedVoucherTreasuryRevision.voucherId||t.voucherTreasuryRevisionId!==command.id)))
             throw new InputError('VOUCHER_TREASURY_HISTORY_IMMUTABLE',409);
          const amendmentIds=new Set(oldTx.filter(t=>t.amendmentId||t.referenceType==='voucher_amendment')
            .flatMap(t=>[t.id,t.originalTransactionId].filter(Boolean)));
          if(oldTx.some(t=>amendmentIds.has(t.id)&&newTx.filter(x=>x.id===t.id&&isDeepStrictEqual(x,t)).length!==1)||
             newTx.some(t=>(t.amendmentId||t.referenceType==='voucher_amendment')&&
               !oldTx.some(x=>x.id===t.id)&&(!trustedVoucherAmendment||
                t.referenceId!==trustedVoucherAmendment.voucherId||t.amendmentId!==command.id)))
             throw new InputError('VOUCHER_AMENDMENT_TREASURY_HISTORY_IMMUTABLE',409);
          // Also prevent an unmarked transaction from being appended or
          // reassigned to an amended voucher in a different treasury.
          const knownTx=new Map(oldTx.map(t=>[t.id,t]));
          const newVoucherRefs=[...new Set(newTx.filter(t=>t.referenceId&&
            !isDeepStrictEqual(knownTx.get(t.id),t)&&
            trustedVoucherAmendment?.voucherId!==t.referenceId&&
            !(authorizedVoucherReversalId===t.referenceId&&t.referenceType==='voucher_reversal')).map(t=>t.referenceId))];
          for(const ref of newVoucherRefs)if(await hasAmendedVoucher(ref))
            throw new InputError('VOUCHER_AMENDMENT_TREASURY_HISTORY_IMMUTABLE',409);
          const priorChequeTransactions=(old?.value?.transactions||[]).filter(t=>t.referenceType==='cheque');
          const proposedChequeTransactions=(val?.transactions||[]).filter(t=>t.referenceType==='cheque');
          if(priorChequeTransactions.some(t=>!proposedChequeTransactions.some(x=>x.id===t.id&&isDeepStrictEqual(x,t)))||
             proposedChequeTransactions.some(t=>!priorChequeTransactions.some(x=>x.id===t.id&&isDeepStrictEqual(x,t))))
            throw new InputError('CHEQUE_BANK_EVIDENCE_SERVER_ONLY',403);
          // Once a receipt/payment reversal is approved, its treasury
          // evidence must never be removed OR edited by another device's
          // generic snapshot. The only permitted new reversal event is the
          // exact server-derived document in this transaction.
          const reversalBefore=(old?.value?.transactions||[]).filter(t=>
            t.referenceType==='voucher_reversal');
          const reversalAfter=(val?.transactions||[]).filter(t=>
            t.referenceType==='voucher_reversal');
          if(reversalBefore.some(t=>!reversalAfter.some(next=>
               next.id===t.id&&isDeepStrictEqual(next,t))))
            throw new InputError('VOUCHER_REVERSAL_TREASURY_HISTORY_IMMUTABLE',409);
          if(reversalAfter.some(t=>
            !reversalBefore.some(prior=>prior.id===t.id)&&
            (authorizedVoucherReversalId!==t.referenceId||
             t.id!=='tx-voucher-reversal-'+authorizedVoucherReversalId)))
            throw new InputError('VOUCHER_REVERSAL_TREASURY_SERVER_ONLY',403);
          val=preserveConfirmedPurchaseTransactionNumbers(old?.value,val);
          const revisionBefore=(old?.value?.transactions||[]).filter(t=>t.cashierRevisionId);
          const revisionAfter=(val?.transactions||[]).filter(t=>t.cashierRevisionId);
          const canonicalRevision=v=>Array.isArray(v)?v.map(canonicalRevision):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonicalRevision(v[k])])):v;
          const eqRevision=(a,b)=>JSON.stringify(canonicalRevision(a))===JSON.stringify(canonicalRevision(b));
          if(revisionBefore.some(t=>!revisionAfter.some(x=>x.id===t.id&&eqRevision(x,t)))||revisionAfter.some(t=>!revisionBefore.some(x=>x.id===t.id)&&(!trustedCashierRevision||t.referenceId!==trustedCashierRevision.id||t.cashierRevisionId!==command.id)))throw new InputError('CASHIER_REVISION_TREASURY_IMMUTABLE',409);
          const before=(old?.value?.transactions||[]).filter(t=>['invoice_delete','purchase_delete'].includes(t.referenceType));
          const after=(val?.transactions||[]).filter(t=>['invoice_delete','purchase_delete'].includes(t.referenceType));
          const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
          const eq=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
          if(before.some(t=>!after.some(x=>x.id===t.id&&eq(x,t)))||after.some(t=>!before.some(x=>x.id===t.id)&&(!trustedInvoiceDeletion||t.referenceId!==trustedInvoiceDeletion.id||t.referenceType!==(trustedInvoiceDeletion.entity==='purchases'?'purchase_delete':'invoice_delete'))))throw new InputError('INVOICE_DELETION_TREASURY_EVIDENCE_IMMUTABLE',409);
        }
        if(change.entity==='purchaseReturns'&&actual===0&&val?.purchaseInvoiceId){
          const source=await client.query("SELECT value FROM sync_records WHERE workspace=$1 AND entity='purchases' AND record_id=$2",[workspace,val.purchaseInvoiceId]);
          if(!source.rows[0]?.value?.invoiceNumber)throw new InputError('PURCHASE_RETURN_SOURCE_NOT_CONFIRMED',409);
          val={...val,purchaseInvoiceNumber:source.rows[0].value.invoiceNumber};
        }
        if(command.atomicInvoiceId && ['parties','inventory'].includes(change.entity))
          val=authoritativeAtomicSaleEffect(command,change,old?.value||null,
            initialWarehouseDirectory);
        if(command.atomicInvoiceId && change.entity==='stockMovements'){
          const itemId=String(change.value?.itemId||'');
          if(!itemId)throw new InputError('ATOMIC_POS_STOCK_ITEM_REQUIRED',422);
          const stock=await client.query(
            "SELECT value FROM sync_records WHERE workspace=$1 AND entity='inventory' AND record_id=$2",
            [workspace,itemId]);
          val=authoritativeAtomicStockMovement(command,change,stock.rows[0]?.value||null,
            initialWarehouseDirectory);
        }
        val=await validateProductionCatalogChange(client,workspace,change,old?.value,val);
        assertNoLegacyStockResurrection({
          entity:change.entity,oldRecord:old||null,proposed:val,
          recordId:change.id,actualVersion:actual
        });
        // Journal entries and stock movements are permanent accounting
        // evidence. New corrections must append new records, never rewrite a
        // previously committed record (including an old client resubmission).
        assertAppendOnlyAccountingEvidence(
          change.entity,old?.value,val,change.id
        );
        let registryEdit=null;
        if(change.entity==='settings' && val){
          if(!['global','workspace-settings'].includes(change.id))
            throw new InputError('INVALID_WORKSPACE_SETTINGS_ID',422);
          // Do not erase private server-side Telegram credentials when the
          // authenticated client's sanitized bootstrap omits them.
          val=preserveWorkspaceSettingsCredentials(old?.value,val);
          // Only explicit validated field patches may update this registry.
          // Old full settings snapshots must not erase or replace the shared names.
          if(!isFieldPatch)val=preserveExpenseItemTemplatesOnLegacySettings(old?.value,val);
          if(isFieldPatch&&Object.hasOwn(change.value.changes,'expenseCategoryRegistry')){
            const codes=[...new Set(val.expenseCategoryRegistry.filter(c=>c.active).map(c=>c.code))];
            if(codes.length){
              const accounts=(await client.query("SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity='accounts' AND value->>'code'=ANY($2::text[]) AND value IS NOT NULL",[workspace,codes])).rows.filter(x=>!x.value._deleted);
              if(codes.some(code=>accounts.filter(r=>r.value.code===code).length!==1||accounts.find(r=>r.value.code===code)?.value.type!=='expense'))throw new InputError('EXPENSE_CATEGORY_ACCOUNT_INVALID',422);
            }
          }
          // A previously approved catalog migration locks category identities.
          // Old browser settings snapshots still contain retired categories;
          // retain the SQL-authoritative three definitions while accepting
          // independent settings edits. Never change the SQL catalog guard.
          const approval=await client.query(
            'SELECT EXISTS(SELECT 1 FROM sync_catalog_admin_migrations WHERE workspace=$1 AND migration_id=$2) AS approved',
            [workspace,APPROVED_CATALOG_MIGRATION_ID]
          );
          const protectedSettings=preserveApprovedCatalogSettings(
            old?.value,val,approval.rows[0]?.approved===true
          );
          if(protectedSettings.guarded) {
            console.warn('PROTECTED_APPROVED_SETTINGS_CATEGORIES_RETAINED', {
              commandId:command.id,settingsRecordId:change.id
            });
          }
          const explicitRegistry=isFieldPatch&&(Object.hasOwn(change.value.changes,'categories')||Object.hasOwn(change.value.changes,'unitsOfMeasure'));
          if(explicitRegistry){
            if(command.changes.length!==1)throw new InputError('REGISTRY_EDIT_REQUIRES_SINGLE_SETTINGS_COMMAND',409);
            const next=Object.hasOwn(change.value.changes,'categories')?val:protectedSettings.value;
            registryEdit=await prepareRegistryEdit(client,workspace,change.id,old?.value,next,change.value,approval.rows[0]?.approved===true);
            val=next;
          }else{
            val=protectedSettings.value;
            if(Array.isArray(old?.value?.unitsOfMeasure)&&old.value.unitsOfMeasure.length&&old.value.unitsOfMeasure.every(u=>u.id&&u.code))val={...val,unitsOfMeasure:old.value.unitsOfMeasure};
          }
        }
        if (change.entity==='parties' && old?.value) {
          const existingParty=old.value;
          const cashId=['pt-cust-1','cust-0001','c-0001','1'].includes(String(change.id).toLowerCase());
          const cashCode=String(existingParty.code||'').toUpperCase()==='CUST-0001';
          if (cashId || cashCode)
            throw new InputError('CASH_CUSTOMER_IMMUTABLE',403,{partyId:change.id});
          if (val?._deleted===true) {
            const linked=await client.query(
              `SELECT entity,record_id FROM sync_records
               WHERE workspace=$1 AND (
                (entity='invoices' AND
                 (value->>'customerId'=$2 OR value->>'subCustomerId'=$2 OR value->>'counterpartyId'=$2))
                OR (entity='parties' AND value->>'parentPartyId'=$2)
                OR (entity=ANY($3::text[]) AND
                 (value->>'partyId'=$2 OR value->>'customerId'=$2 OR
                  value->>'supplierId'=$2 OR value->>'counterpartyId'=$2 OR
                  value->>'creditSubCustomerId'=$2 OR value->>'debitSubCustomerId'=$2))
               ) LIMIT 1`,
              [workspace,change.id,[
                'vouchers','purchases','purchaseReturns','salesReturns',
                'printOrders','debtClearings','treasuryTransactions'
              ]]);
            if (linked.rows.length) throw new InputError('PARTY_HAS_FINANCIAL_REFERENCES',409,{
              partyId:change.id,entity:linked.rows[0].entity,recordId:linked.rows[0].record_id});
          }
        }
        if(change.entity==='inventory'&&singleWarehouseId){
          val=normalizeSingleWarehouseInventory({
            previous:old?.value,next:val,warehouseId:singleWarehouseId,
            warehouseName:warehouses[0].name,
            commandId:command.id,now:new Date().toISOString(),
            atomicSale:(!!command.atomicInvoiceId||trustedMiniPurchase)&&change.expectedVersion>0
          });
        }
        // The workspace row is locked above. Resolve only explicitly automatic
        // NEW customer/item codes; never change existing identities or manual
        // codes, even if two devices submitted the same proposed number.
        if(actual===0 && (change.entity==='parties'||change.entity==='inventory')){
          val=await allocateAutomaticEntityCode(
            client,workspace,change.entity,change.id,old?.value,val
          );
        }
        if(actual===0 && change.entity==='stockMovements' && val?.itemId &&
           val?.referenceType==='opening'){
          const linked=await client.query(
            "SELECT value->>'code' AS code FROM sync_records WHERE workspace=$1 AND entity='inventory' AND record_id=$2",
            [workspace,String(val.itemId)]
          );
          const authoritativeCode=linked.rows[0]?.code;
          if(authoritativeCode && authoritativeCode!==val.itemCode){
            const oldCode=String(val.itemCode||'');
            val={...val,itemCode:authoritativeCode,
              referenceNumber:val.referenceNumber==='OP-'+oldCode
                ?'OP-'+authoritativeCode:val.referenceNumber};
          }
        }
        // CASH-#### treasury codes are immutable identifiers throughout the app.
        // Only CASH-1101 is a cash_box; other treasuries are explicit noncash choices.
        // Reject invalid/duplicate identifiers inside the workspace transaction.
        if(change.entity==='treasuries'&&val){
          const code=assertTreasuryCodeIdentity(change.id,val,old?.value);
          await assertUniqueTreasuryCode(client,workspace,change.id,code);
        }
        // Enforce business-code identity inside the serialized PostgreSQL commit.
        // A display-name edit cannot change account/customer/item identity.
        if(change.entity==='inventory'&&val)val=await bindRegisteredUnitForWrite(client,workspace,old?.value,val);
        await assertStableEntitySerial(client,workspace,change.entity,change.id,old?.value,val);
        // Never accept journal/stock correction markers from an ordinary client.
        // Only the authenticated, server-built invoice revision can create them.
        if((change.entity==='journalEntries'||change.entity==='stockMovements') &&
          val?.referenceType==='invoice_correction' &&
          authorizedRevisionInvoiceId!==val.referenceId &&
          authorizedRevisionInvoiceId!==val.sourceInvoiceId)
          throw new InputError('INVOICE_CORRECTION_REQUIRES_SERVER_REVISION',403);
        if(['journalEntries','stockMovements'].includes(change.entity)&&['purchase_correction','sales_return_correction','purchase_return_correction'].includes(val?.referenceType)&&!(val.referenceType==='purchase_correction'&&trustedInvoiceDeletion?.entity==='purchases'&&val.referenceId===trustedInvoiceDeletion.id)&&!(trustedCashierRevision&&val.referenceId===trustedCashierRevision.id&&val.referenceType===trustedCashierRevision.kind+'_correction'))throw new InputError('CASHIER_CORRECTION_REQUIRES_SERVER_REVISION',403);
        if(['journalEntries','stockMovements','vouchers'].includes(change.entity)&&actual===0&&val?.cashierRevisionId&&(!trustedCashierRevision||val.cashierRevisionId!==command.id))throw new InputError('CASHIER_REVISION_MARKER_SERVER_ONLY',403);
        // Old POS clients can retry the same business action using new IDs.
        // A second revenue or COGS journal must never silently double-post it.
        if(actual===0 && change.entity==='journalEntries' &&
           ['pos_invoice','cogs'].includes(val?.referenceType)){
          if(!val.referenceId)throw new InputError('INVOICE_JOURNAL_REFERENCE_REQUIRED',422);
          const existing=await client.query(
            "SELECT record_id FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=$2 AND value->>'referenceType'=$3 LIMIT 1",
            [workspace,val.referenceId,val.referenceType]);
          if(existing.rows.length)
            throw new InputError('DUPLICATE_INVOICE_JOURNAL_REJECTED',409,{
              invoiceId:val.referenceId,referenceType:val.referenceType,
              existingEntryId:existing.rows[0].record_id});
        }
        if(change.entity==='invoices' && val) {
          if(authorizedRevisionInvoiceId!==change.id&&actual>0&&!sameProductionEvidence(old?.value?.productionCostBasis,val.productionCostBasis))throw new InputError('PRODUCTION_POSTING_BASIS_IMMUTABLE',409);
          if(actual===0&&val.productionCostBasis&&command.atomicInvoiceId!==change.id)throw new InputError('PRODUCTION_POSTING_ATOMIC_REQUIRED',409);
          // Historical provenance can only be created by the audited server
          // migration, never supplied or changed by a device sync command.
          if(val.legacyStockBasis&&!old?.value?.legacyStockBasis)
            throw new InputError('LEGACY_STOCK_BASIS_SERVER_ONLY',409);
          // Older clients still send valid atomic posting bundles without the summary.
          // Derive it only from the already validated atomic movement evidence.
          if(actual===0&&val.isAccountingPosted===true&&command.atomicInvoiceId===change.id&&!val.costPostingEvidence){
            const stock=command.changes.filter(c=>c.entity==='stockMovements').map(c=>c.value);
            const totalCost=Math.round(stock.reduce((sum,m)=>sum+Math.round(Number(m.totalValue??0)*100),0))/100;
            val={...val,costPostingEvidence:{version:1,kind:totalCost>0?'posted_cogs':stock.length?'verified_zero_cost':'non_stock_service',physicalItemCount:new Set(stock.map(m=>m.itemId)).size,totalCost,source:'atomic_pos_stock_movements'}};
          }
          if(val.costPostingEvidence&&actual===0&&
             command.atomicInvoiceId!==change.id)
            throw new InputError('COST_POSTING_EVIDENCE_REQUIRES_ATOMIC_SALE',409);
          if(old?.value?.costPostingEvidence&&
             JSON.stringify(old.value.costPostingEvidence)!==
             JSON.stringify(val.costPostingEvidence))
            throw new InputError('COST_POSTING_EVIDENCE_IMMUTABLE',409);
          if(old?.value?.legacyStockBasis&&
             JSON.stringify(old.value.legacyStockBasis)!==JSON.stringify(val.legacyStockBasis))
            throw new InputError('LEGACY_STOCK_BASIS_IMMUTABLE',409);
          // Sales targets are namespace-qualified: customer/supplier/employee.
          // Historical invoices with no explicit target type remain intact.
          await validateInvoiceCounterparty(client,workspace,val);
          if(actual===0) {
            // A workspace lock serializes both sales and quotation number claims.
            let invoiceNumber;
            if(val.workflowStatus==='quotation'){
              const seq=await client.query(
                "SELECT COALESCE(MAX(substring(invoice_number from 5)::bigint),0) AS last_quotation FROM invoice_claims WHERE workspace=$1 AND invoice_number ~ '^QUO-[0-9]{1,12}$'",
                [workspace]);
              const nextQuotation=Number(seq.rows[0].last_quotation)+1;
              if(!Number.isSafeInteger(nextQuotation)||nextQuotation<1||nextQuotation>999999999999)
                throw new InputError('QUOTATION_SERIAL_EXHAUSTED',409);
              invoiceNumber='QUO-'+String(nextQuotation).padStart(4,'0');
            }else{
              nextInvoice++;
              invoiceNumber=makeNumber(nextInvoice);
            }
            val={...val,invoiceNumber,tempInvoiceNumber:val.invoiceNumber||('TEMP-'+change.id),isOfficial:true};
            await client.query('INSERT INTO invoice_claims(workspace,invoice_number,invoice_id) VALUES($1,$2,$3)',[workspace,invoiceNumber,change.id]);
          } else {
            const official=old?.value?.invoiceNumber;
            if(official && val.invoiceNumber!==official) throw new InputError('OFFICIAL_NUMBER_IMMUTABLE');
            // Enforce immutable posted fields in the commit transaction too:
            // even trusted/internal writers cannot bypass the access-policy check.
            if((authorizedRevisionInvoiceId===change.id||
                authorizedVoucherReversalInvoiceId===change.id||amendmentLinkedChange(change)||
                (verifiedWorkshopAllocation&&change.entity==='invoices')) &&
              old?.value?.id===change.id &&
              val?.invoiceNumber===old.value.invoiceNumber) {
              val={...val,id:old.value.id,invoiceNumber:old.value.invoiceNumber,
                isOfficial:old.value.isOfficial===true,
                postedAt:authorizedInitialPostingId===change.id?val.postedAt:old.value.postedAt};
            } else val=preserveOfficialInvoiceFields(old?.value,val);
          }
        }
        if(change.entity==='vouchers'&&actual===0&&val?.type==='payment'){
          if(val.voucherNumber==='AUTO-PAYMENT'&&command.changes.length!==1)throw new InputError('PAYMENT_SINGLE_DOCUMENT_REQUIRED',409);
          if(val.voucherNumber!=='AUTO-PAYMENT'&&(Number(val.discountAmount||0)!==0||Number(val.baseDiscountAmount||0)!==0))throw new InputError('PAYMENT_DISCOUNT_REQUIRES_ATOMIC_POSTING',409);
        }
        if(change.entity==='vouchers'&&old?.value?.type==='payment'&&old.value.postingVersion===2&&authorizedVoucherReversalId!==change.id&&!voucherTreasuryEdit&&!voucherAdministrativeEdit&&JSON.stringify(old.value)!==JSON.stringify(val))throw new InputError('POSTED_PAYMENT_REQUIRES_LEDGER_REVISION',409);
        if(change.entity==='vouchers' && old?.value?.type==='receipt' &&
          ['amount','baseAmount','discountAmount','baseDiscountAmount','currency','exchangeRate','partyId','subCustomerId','subCustomerName','treasuryAccountCode','accountCode','referenceInvoiceId','fxLinkedReceiptVersion','receivableReliefBase','fxRealizedAmount'].some(key=>
            JSON.stringify(old.value[key]??null)!==JSON.stringify(val?.[key]??null))){
          const posted=await client.query(
            "SELECT 1 FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=$2 LIMIT 1",
            [workspace,change.id]);
          if(posted.rows.length&&!verifiedWorkshopAllocation&&!voucherTreasuryEdit)
            throw new InputError('RECEIPT_FINANCIAL_AMEND_REQUIRES_SERVER_LEDGER_REVISION',409);
        }
        // Enforce selected CASH-#### on every newly posted financial document,
        // regardless of device/browser version. Cash is always CASH-1101;
        // noncash must identify an existing noncash treasury explicitly.
        assertStandaloneEvidence(change.entity,old?.value,val,standaloneTreasury);
        if(change.entity==='treasuries')validateNativeTreasuryTransition(old?.value,val,command,trustedVoucherTreasuryRevision,trustedVoucherAmendment,trustedAmendedReversal);
        if(actual===0&&val)
          val=await validateNewFinancialTreasuries(client,workspace,change.entity,val);
        if(actual===0) await client.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,$4,$5)',[workspace,change.entity,change.id,1,val]);
        else await client.query('UPDATE sync_records SET version=$4,value=$5,updated_at=now() WHERE workspace=$1 AND entity=$2 AND record_id=$3',[workspace,change.entity,change.id,actual+1,val]);
        applied.push({entity:change.entity,id:change.id,value:val,version:actual+1,...(isTrustedDeletion(trustedInvoiceDeletion,change)?{deletionScope:{branchId:old.value.branchId||trustedInvoiceDeletion.branchId||null,companyId:old.value.companyId||trustedInvoiceDeletion.companyId||null}}:{})});
        if(registryEdit)await applyRegistryItemChanges(client,workspace,registryEdit.itemChanges,applied);
        if(change.entity==='vouchers'&&actual===0&&val?.type==='receipt'){
          if(!expenseFinancial&&!employeeFinancial&&!standaloneTreasury&&!internalReceipt(change))await postNewCustomerReceipt(client,workspace,val,applied);
        }
        if(change.entity==='vouchers'&&actual===0&&val?.type==='payment'&&val.voucherNumber==='AUTO-PAYMENT'){
          if(val.partyType==='customer')await postNewCustomerPayment(client,workspace,val,applied);else await postNewSupplierPayment(client,workspace,val,applied);
        }
        if(change.entity==='chequeActions'&&actual===0){
          await postChequeAction(client,workspace,val,actorId,applied);
        }
      }
      // Project the four (or more) GL account cards from authoritative posted
      // journal lines before recording the one atomic sync event.
      // This also repairs proven cached-account lag from earlier POS saves.
      await synchronizeAtomicSaleAccountCards(client,workspace,command,applied,authorizedRevisionInvoiceId,trustedInvoiceDeletion?.posted===true,trustedInvoiceDeletion?.entity||'invoices',trustedCashierRevision,authorizedInitialPostingId);
      // A POS journal that already debits 1101/1102 must also have matching
      // cash/bank treasury movement(s). No second revenue/receipt journal.
      await settleAtomicPosPaymentTreasuries(client,workspace,command,applied);
      const nextSequence=Number(ws.rows[0].next_sequence)+1;
      const receipt={commandId:command.id,changes:applied};
      await client.query('UPDATE sync_workspaces SET next_sequence=$2,next_invoice=$3 WHERE id=$1',[workspace,nextSequence,nextInvoice]);
      await client.query('INSERT INTO sync_commands(workspace,command_id,fingerprint,receipt,actor_id) VALUES($1,$2,$3,$4,$5)',[workspace,command.id,hash,JSON.stringify(receipt),actorId]);
      await client.query('INSERT INTO sync_events(workspace,sequence,command_id,changes) VALUES($1,$2,$3,$4)',[workspace,nextSequence,command.id,JSON.stringify(applied)]);
      // Durable notification is committed atomically with the accounting record.
      // No Telegram send takes place until PostgreSQL has committed.
      const telegramInput=trustedCashierRevision?applied.map(c=>c.entity===trustedCashierRevision.entity&&c.id===trustedCashierRevision.id?{...c,cashierRevision:true}:c):applied;
      if (!administrativeVoucherOnly&&telegramRelevantChanges(telegramInput).length) {
        const telegramChanges=await receiptTelegramOutboxChanges(client,workspace,telegramInput);
        await client.query('INSERT INTO sync_telegram_outbox(workspace,command_id,changes) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
          [workspace,command.id,JSON.stringify(telegramChanges)]);
      }
      return receipt;
  }
}

