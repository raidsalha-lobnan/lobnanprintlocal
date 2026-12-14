import fs from 'node:fs';
import crypto from 'node:crypto';
import pg from 'pg';
import {SyncService} from './sync-service.mjs';
import {prepareInvoice1178Repair,INVOICE_1178_CASE as spec}
  from './invoice-1178-specific-repair.mjs';
import {verifyInvoiceRevisionBaseline} from './invoice-revision-baseline.mjs';
import {fingerprint} from './sync-domain.mjs';

const apply=process.argv.includes('--apply');
const permitted=process.argv.slice(2).every(arg=>['--apply','--dry-run'].includes(arg));
if(!permitted||!process.env.DATABASE_URL){
  console.error('Usage: DATABASE_URL=<private> node local-server/run-invoice-1178-repair.mjs --dry-run');
  process.exitCode=2;
}else{
  const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1,
    connectionTimeoutMillis:5000});
  const fail=reason=>{throw Error('INVOICE_1178_REPAIR_STOP_'+reason);};
  const readCase=async(client,lock=false)=>{
    if(lock){
      const ws=(await client.query('SELECT id FROM sync_workspaces WHERE id=$1 FOR UPDATE',[spec.workspace])).rows;
      if(ws.length!==1)fail('WORKSPACE_NOT_FOUND');
    }
    const suffix=lock?' FOR UPDATE':'';
    const invoiceRows=(await client.query(
      "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='invoices' AND record_id=$2 AND value IS NOT NULL"+suffix,
      [spec.workspace,spec.invoiceId])).rows;
    if(invoiceRows.length!==1)fail('INVOICE_NOT_FOUND');
    const journalRows=(await client.query(
      "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=$2"+suffix,
      [spec.workspace,spec.invoiceId])).rows;
    const movementRows=(await client.query(
      "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='stockMovements' AND (value->>'sourceInvoiceId'=$2 OR value->>'referenceId'=$2 OR value->>'referenceNumber'=ANY($3::text[]))"+suffix,
      [spec.workspace,spec.invoiceId,[spec.invoiceNumber,'TEMP-'+spec.invoiceId]])).rows;
    const partyRows=(await client.query(
      "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='parties' AND record_id=$2"+suffix,
      [spec.workspace,spec.customerId])).rows;
    const linkedRows=(await client.query(
      "SELECT entity,record_id FROM sync_records WHERE workspace=$1 AND entity IN ('vouchers','treasuryTransactions','salesReturns','debtClearings','printOrders','purchaseReturns') AND value IS NOT NULL AND (value->>'invoiceId'=$2 OR value->>'referenceInvoiceId'=$2 OR value->>'sourceInvoiceId'=$2 OR value->>'relatedDocId'=$2 OR value->>'associatedInvoiceId'=$2 OR value->>'referenceId'=$2) LIMIT 2",
      [spec.workspace,spec.invoiceId])).rows;
    const revisions=(await client.query(
      'SELECT request_id FROM sync_invoice_revision_requests WHERE workspace=$1 AND invoice_id=$2 LIMIT 2',
      [spec.workspace,spec.invoiceId])).rows;
    const existingCommand=(await client.query(
      'SELECT command_id FROM sync_commands WHERE workspace=$1 AND command_id=$2',
      [spec.workspace,spec.commandId])).rows;
    if(existingCommand.length)fail('ALREADY_APPLIED_COMMAND');
    return {invoiceRow:invoiceRows[0],journalRows,movementRows,
      partyRow:partyRows[0]||null,linkedDocuments:linkedRows.length,
      priorRevisions:revisions.length};
  };
  const requireBackup=()=>{
    const path=process.env.INVOICE1178_BACKUP_FILE;
    if(!path||!path.toLowerCase().endsWith('.dump')||!fs.existsSync(path))
      fail('VERIFIED_BACKUP_FILE_REQUIRED');
    const s=fs.statSync(path);
    if(!s.isFile()||s.size<1000000||Date.now()-s.mtimeMs>24*60*60*1000)
      fail('BACKUP_NOT_RECENT_OR_TOO_SMALL');
    const fd=fs.openSync(path,'r');
    try{
      const magic=Buffer.alloc(5);
      if(fs.readSync(fd,magic,0,5,0)!==5||magic.toString('ascii')!=='PGDMP')
        fail('BACKUP_IS_NOT_POSTGRES_CUSTOM_FORMAT');
    }finally{fs.closeSync(fd);}
  };
  const verifyAfter=async(client,expected)=>{
    const invoiceRows=(await client.query(
      "SELECT version,value FROM sync_records WHERE workspace=$1 AND entity='invoices' AND record_id=$2",
      [spec.workspace,spec.invoiceId])).rows;
    const original=expected.invoiceRow.value,now=invoiceRows[0];
    if(Number(now?.version)!==2||now?.value?.totalAmount!==540||
       now?.value?.invoiceNumber!==spec.invoiceNumber)fail('POST_APPLY_INVOICE_MISMATCH');
    const journals=(await client.query(
      "SELECT record_id,value FROM sync_records WHERE workspace=$1 AND entity='journalEntries' AND value->>'referenceId'=$2",
      [spec.workspace,spec.invoiceId])).rows;
    if(journals.length!==4)fail('POST_APPLY_JOURNALS_MISMATCH');
    verifyInvoiceRevisionBaseline({invoice:now.value,proposed:now.value,
      journals,movements:expected.movementRows});
    const before=expected.partyRow;
    const after=(await client.query(
      "SELECT version,value FROM sync_records WHERE workspace=$1 AND entity='parties' AND record_id=$2",
      [spec.workspace,spec.customerId])).rows[0];
    if(after?.version!==before?.version||
       JSON.stringify(after.value)!==JSON.stringify(before.value))
      fail('CUSTOMER_CACHE_WAS_CHANGED');
    const stock=(await client.query(
      "SELECT record_id FROM sync_records WHERE workspace=$1 AND entity='stockMovements' AND (value->>'sourceInvoiceId'=$2 OR value->>'referenceId'=$2 OR value->>'referenceNumber'=ANY($3::text[]))",
      [spec.workspace,spec.invoiceId,[spec.invoiceNumber,'TEMP-'+spec.invoiceId]])).rows;
    if(stock.length!==3)fail('NEW_STOCK_MOVEMENT_DETECTED');
    return {invoiceVersion:now.version,journalCount:journals.length,
      stockMovementCount:stock.length,partyVersion:after.version,
      previousTotal:original.totalAmount,correctedTotal:now.value.totalAmount};
  };
  try{
    if(apply){
      if(process.env.INVOICE1178_APPROVE!=='INV-00001178/540/253.80')
        fail('EXPLICIT_OPERATOR_APPROVAL_REQUIRED');
      requireBackup();
      const service=new SyncService(pool);
      const result=await service.withTx(async client=>{
        const before=await readCase(client,true);
        const prepared=prepareInvoice1178Repair(before);
        // This identifier cannot be reused for a different invoice, and
        // normal client sync can never post these trusted corrections.
        const command=prepared.command;
        const receipt=await service.pushInTx(spec.workspace,command,
          'system-audited-invoice-1178',client,spec.invoiceId);
        const allowed=new Set(['invoices','journalEntries','accounts']);
        if(receipt.changes.some(change=>!allowed.has(change.entity)))
          fail('UNAUTHORIZED_ENTITY_CHANGED');
        const after=await verifyAfter(client,before);
        await client.query(
          'INSERT INTO sync_invoice_revision_requests(workspace,request_id,invoice_id,request_fingerprint,actor_id,receipt) VALUES($1,$2,$3,$4,$5,$6)',
          [spec.workspace,spec.commandId,spec.invoiceId,fingerprint(command),
            'system-audited-invoice-1178',JSON.stringify({
              ...receipt,oneCaseRepairAudit:{
                ...prepared.audit,confirmedAt:new Date().toISOString(),
                approval:'operator_verified_local_backup',
                cacheBalanceUnchanged:true,physicalStockUnchanged:true
              }
            })]);
        return {...after,commandId:spec.commandId,syncChanges:receipt.changes.length};
      });
      console.log(JSON.stringify({status:'APPLIED_AND_VERIFIED',
        ...result,customerBalance:'PRESERVED_REQUIRES_SEPARATE_RECONCILIATION'},null,2));
    }else{
      const client=await pool.connect();
      try{
        await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
        await client.query("SET LOCAL statement_timeout='20s'");
        const input=await readCase(client);
        const prepared=prepareInvoice1178Repair(input);
        console.log(JSON.stringify({status:'DRY_RUN_ONLY_NO_CHANGES',
          ...prepared.audit,expectedCommandId:prepared.command.id,
          proposedEntities:prepared.command.changes.map(x=>x.entity)},null,2));
        await client.query('COMMIT');
      }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}
      finally{client.release();}
    }
  }catch(error){
    console.error(String(error?.message||error));
    process.exitCode=1;
  }finally{
    await pool.end();
  }
}