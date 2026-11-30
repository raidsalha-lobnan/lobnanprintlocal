import {InputError, fingerprint, makeNumber, makeCursor, validateCommand} from './sync-domain.mjs';
import {preserveOfficialInvoiceFields} from './invoice-amendments.mjs';
import {telegramRelevantChanges} from './telegram-delivery.mjs';
import {receiptTelegramOutboxChanges} from './telegram-receipt-format.mjs';
import {validateAtomicInvoicePosting} from './atomic-invoice-posting.mjs';
import {authoritativeAtomicSaleEffect,authoritativeAtomicStockMovement} from './atomic-pos-ledger-scope.mjs';
import {assertStableEntitySerial,allocateAutomaticEntityCode} from './entity-identity.mjs';
import {validateInvoiceCounterparty} from './invoice-counterparty.mjs';
import {assertAppendOnlyAccountingEvidence} from './append-only-financial-evidence.mjs';
import {normalizeSingleWarehouseInventory} from './single-warehouse-inventory.mjs';
import {preserveWorkspaceSettingsCredentials} from './workspace-settings-public.mjs';
import {APPROVED_CATALOG_MIGRATION_ID,preserveApprovedCatalogSettings} from './approved-settings-guard.mjs';
import {applySettingsFieldPatch,isSettingsFieldPatch} from './settings-field-patch.mjs';
import {assertTreasuryCodeIdentity,assertUniqueTreasuryCode} from './treasury-code-guard.mjs';
import {validateNewFinancialTreasuries} from './treasury-routing-guard.mjs';
import {postNewCustomerReceipt} from './atomic-receipt-posting.mjs';
import {synchronizeAtomicSaleAccountCards} from './atomic-pos-account-cache.mjs';
import {settleAtomicPosPaymentTreasuries} from './atomic-pos-treasury-settlement.mjs';
import {forbidRetiredLegacyPrintResurrection} from './retired-legacy-print-guard.mjs';
import {assertNoLegacyStockResurrection} from './legacy-stock-history-guard.mjs';
function parseRows(rows) { return rows.map(r=>({key:r.entity+'\u001f'+r.record_id,entity:r.entity,id:r.record_id,version:Number(r.version),value:r.value})); }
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
  async pushInTx(workspace,command,actorId,client,authorizedRevisionInvoiceId=null,authorizedMiniPurchase=false,authorizedAccountTransferId=null) {
    validateCommand(command,workspace);
    validateAtomicInvoicePosting(command);
    const hash=fingerprint(command);
    // Only the internal, already-authorized Telegram purchase worker may
    // reconcile legacy warehouse presentation maps after a true stock receipt.
    // The public push endpoint never receives this privileged boolean.
    const trustedMiniPurchase=authorizedMiniPurchase===true&&
      command.changes.some(c=>c.entity==='purchases'&&
       c.id==='pur-mini-'+command.id&&c.value?.source==='telegram-mini');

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
      if(command.changes.some(c=>c.entity==='vouchers'&&c.expectedVersion===0&&c.value?.type==='receipt') && command.changes.length!==1)
        throw new InputError('RECEIPT_SERVER_ATOMIC_POSTING_REQUIRES_SINGLE_VOUCHER',422);
      const partyOnlyBulk=command.changes.length>10 &&
        command.changes.every(change=>change.entity==='parties');
      if(partyOnlyBulk) throw new InputError('BULK_PARTY_SNAPSHOT_REJECTED_USE_LEDGER_RECONCILIATION',409);
      let nextInvoice=Number(ws.rows[0].next_invoice);
      const applied=[];
      const hasInventoryUpdate=command.changes.some(change=>change.entity==='inventory');
      const warehouses=hasInventoryUpdate?(await client.query(
        "SELECT record_id AS id,value->>'name' AS name FROM sync_records WHERE workspace=$1 AND entity='warehouses'",
        [workspace])).rows:[];
      const singleWarehouseId=warehouses.length===1?warehouses[0].id:null;
      for(const change of command.changes) {
        const previous=await client.query('SELECT version,value FROM sync_records WHERE workspace=$1 AND entity=$2 AND record_id=$3',[workspace,change.entity,change.id]);
        const old=previous.rows[0]; const actual=old?Number(old.version):0;
        if(change.entity==='debtClearings'&&(old?.value?.transferVersion===2||change.value?.transferVersion===2)&&
          (authorizedAccountTransferId!==change.id||actual!==0))
          throw new InputError('ACCOUNT_TRANSFER_REQUIRES_ATOMIC_ENDPOINT',403);
        if(change.entity==='journalEntries'&&(old?.value?.accountTransferVersion===2||change.value?.accountTransferVersion===2)&&
          (authorizedAccountTransferId!==change.value?.referenceId||actual!==0))
          throw new InputError('ACCOUNT_TRANSFER_JOURNAL_REQUIRES_ATOMIC_ENDPOINT',403);
        if(['journalEntries','printOrders','debtClearings'].includes(change.entity))
          await forbidRetiredLegacyPrintResurrection(client,workspace,change);
        if(change.entity==='journalEntries'&&actual===0&&change.value?.referenceType==='receipt')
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
        if(command.atomicInvoiceId && ['parties','inventory'].includes(change.entity))
          val=authoritativeAtomicSaleEffect(command,change,old?.value||null);
        if(command.atomicInvoiceId && change.entity==='stockMovements'){
          const itemId=String(change.value?.itemId||'');
          if(!itemId)throw new InputError('ATOMIC_POS_STOCK_ITEM_REQUIRED',422);
          const stock=await client.query(
            "SELECT value FROM sync_records WHERE workspace=$1 AND entity='inventory' AND record_id=$2",
            [workspace,itemId]);
          val=authoritativeAtomicStockMovement(command,change,stock.rows[0]?.value||null);
        }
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
        if(change.entity==='settings' && val){
          if(!['global','workspace-settings'].includes(change.id))
            throw new InputError('INVALID_WORKSPACE_SETTINGS_ID',422);
          // Do not erase private server-side Telegram credentials when the
          // authenticated client's sanitized bootstrap omits them.
          val=preserveWorkspaceSettingsCredentials(old?.value,val);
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
          val=protectedSettings.value;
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
        await assertStableEntitySerial(client,workspace,change.entity,change.id,old?.value,val);
        // Never accept journal/stock correction markers from an ordinary client.
        // Only the authenticated, server-built invoice revision can create them.
        if((change.entity==='journalEntries'||change.entity==='stockMovements') &&
          val?.referenceType==='invoice_correction' &&
          authorizedRevisionInvoiceId!==val.referenceId &&
          authorizedRevisionInvoiceId!==val.sourceInvoiceId)
          throw new InputError('INVOICE_CORRECTION_REQUIRES_SERVER_REVISION',403);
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
          // Historical provenance can only be created by the audited server
          // migration, never supplied or changed by a device sync command.
          if(val.legacyStockBasis&&!old?.value?.legacyStockBasis)
            throw new InputError('LEGACY_STOCK_BASIS_SERVER_ONLY',409);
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
            // The workspace row is already locked, so quotations share the same
            // transactional serialization but NEVER consume the sales counter.
            // Claims survive deletion and are restored during snapshot imports.
            let invoiceNumber;
            if(val.workflowStatus==='quotation'){
              const seq=await client.query(
                "SELECT COALESCE(MAX(substring(invoice_number from 5)::bigint),0) AS last_quotation FROM invoice_claims WHERE workspace=$1 AND invoice_number ~ '^QUO-[0-9]{1,12}
            val={...val,invoiceNumber,tempInvoiceNumber:val.invoiceNumber||('TEMP-'+change.id),isOfficial:true};
            await client.query('INSERT INTO invoice_claims(workspace,invoice_number,invoice_id) VALUES($1,$2,$3)',[workspace,invoiceNumber,change.id]);
          } else {
            const official=old?.value?.invoiceNumber;
            if(official && val.invoiceNumber!==official) throw new InputError('OFFICIAL_NUMBER_IMMUTABLE');
            // Enforce immutable posted fields in the commit transaction too:
            // even trusted/internal writers cannot bypass the access-policy check.
            if(authorizedRevisionInvoiceId===change.id && old?.value?.id===change.id &&
              val?.invoiceNumber===old.value.invoiceNumber) {
              val={...val,id:old.value.id,invoiceNumber:old.value.invoiceNumber,
                isOfficial:old.value.isOfficial===true,postedAt:old.value.postedAt};
            } else val=preserveOfficialInvoiceFields(old?.value,val);
          }
        }
        if(change.entity==='vouchers' && old?.value?.type==='receipt' &&
          ['amount','baseAmount','currency','exchangeRate','partyId','treasuryAccountCode','accountCode'].some(key=>
            JSON.stringify(old.value[key]??null)!==JSON.stringify(val?.[key]??null))){
          const posted=await client.query(
            "SELECT 1 FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=$2 LIMIT 1",
            [workspace,change.id]);
          if(posted.rows.length)throw new InputError('RECEIPT_FINANCIAL_AMEND_REQUIRES_SERVER_LEDGER_REVISION',409);
        }
        // Enforce selected CASH-#### on every newly posted financial document,
        // regardless of device/browser version. Cash is always CASH-1101;
        // noncash must identify an existing noncash treasury explicitly.
        if(actual===0&&val)
          val=await validateNewFinancialTreasuries(client,workspace,change.entity,val);
        if(actual===0) await client.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,$4,$5)',[workspace,change.entity,change.id,1,val]);
        else await client.query('UPDATE sync_records SET version=$4,value=$5,updated_at=now() WHERE workspace=$1 AND entity=$2 AND record_id=$3',[workspace,change.entity,change.id,actual+1,val]);
        applied.push({entity:change.entity,id:change.id,value:val,version:actual+1});
        if(change.entity==='vouchers'&&actual===0&&val?.type==='receipt')
          await postNewCustomerReceipt(client,workspace,val,applied);
      }
      // Project the four (or more) GL account cards from authoritative posted
      // journal lines before recording the one atomic sync event.
      // This also repairs proven cached-account lag from earlier POS saves.
      await synchronizeAtomicSaleAccountCards(client,workspace,command,applied,authorizedRevisionInvoiceId);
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
      if (telegramRelevantChanges(applied).length) {
        const telegramChanges=await receiptTelegramOutboxChanges(client,workspace,applied);
        await client.query('INSERT INTO sync_telegram_outbox(workspace,command_id,changes) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
          [workspace,command.id,JSON.stringify(telegramChanges)]);
      }
      return receipt;
  }
}
",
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
            if(authorizedRevisionInvoiceId===change.id && old?.value?.id===change.id &&
              val?.invoiceNumber===old.value.invoiceNumber) {
              val={...val,id:old.value.id,invoiceNumber:old.value.invoiceNumber,
                isOfficial:old.value.isOfficial===true,postedAt:old.value.postedAt};
            } else val=preserveOfficialInvoiceFields(old?.value,val);
          }
        }
        if(change.entity==='vouchers' && old?.value?.type==='receipt' &&
          ['amount','baseAmount','currency','exchangeRate','partyId','treasuryAccountCode','accountCode'].some(key=>
            JSON.stringify(old.value[key]??null)!==JSON.stringify(val?.[key]??null))){
          const posted=await client.query(
            "SELECT 1 FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=$2 LIMIT 1",
            [workspace,change.id]);
          if(posted.rows.length)throw new InputError('RECEIPT_FINANCIAL_AMEND_REQUIRES_SERVER_LEDGER_REVISION',409);
        }
        // Enforce selected CASH-#### on every newly posted financial document,
        // regardless of device/browser version. Cash is always CASH-1101;
        // noncash must identify an existing noncash treasury explicitly.
        if(actual===0&&val)
          val=await validateNewFinancialTreasuries(client,workspace,change.entity,val);
        if(actual===0) await client.query('INSERT INTO sync_records(workspace,entity,record_id,version,value) VALUES($1,$2,$3,$4,$5)',[workspace,change.entity,change.id,1,val]);
        else await client.query('UPDATE sync_records SET version=$4,value=$5,updated_at=now() WHERE workspace=$1 AND entity=$2 AND record_id=$3',[workspace,change.entity,change.id,actual+1,val]);
        applied.push({entity:change.entity,id:change.id,value:val,version:actual+1});
        if(change.entity==='vouchers'&&actual===0&&val?.type==='receipt')
          await postNewCustomerReceipt(client,workspace,val,applied);
      }
      // Project the four (or more) GL account cards from authoritative posted
      // journal lines before recording the one atomic sync event.
      // This also repairs proven cached-account lag from earlier POS saves.
      await synchronizeAtomicSaleAccountCards(client,workspace,command,applied,authorizedRevisionInvoiceId);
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
      if (telegramRelevantChanges(applied).length) {
        const telegramChanges=await receiptTelegramOutboxChanges(client,workspace,applied);
        await client.query('INSERT INTO sync_telegram_outbox(workspace,command_id,changes) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
          [workspace,command.id,JSON.stringify(telegramChanges)]);
      }
      return receipt;
  }
}
