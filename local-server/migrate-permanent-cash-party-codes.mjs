// Explicit, audited migration. Default: dry-run. Only human-visible serials
// change; record IDs, balances, journal entries, invoices and payments stay put.
import pg from 'pg';
import crypto from 'node:crypto';
import fs from 'node:fs';
import {planCashSupplierSerialMigration} from './cash-party-code-migration-plan.mjs';
const apply=process.argv.includes('--apply');
const workspace=process.env.SYNC_WORKSPACE||'lobnan_main';
if(!process.env.DATABASE_URL)throw Error('DATABASE_URL_REQUIRED');
const backup=process.env.PERMANENT_CASH_PARTY_BACKUP_FILE||'';
if(apply&&(!backup||!fs.existsSync(backup)||fs.statSync(backup).size<1024))
 throw Error('VERIFIED_PRIVATE_BACKUP_REQUIRED');
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1});
const client=await pool.connect();
try{
 await client.query(apply?'BEGIN':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 await client.query("SET LOCAL lock_timeout='8s'");
 await client.query("SET LOCAL statement_timeout='45s'");
 const lock=await client.query(apply?
  'SELECT next_sequence FROM sync_workspaces WHERE id=$1 FOR UPDATE':
  'SELECT next_sequence FROM sync_workspaces WHERE id=$1',[workspace]);
 if(lock.rowCount!==1)throw Error('WORKSPACE_NOT_FOUND');
 const rows=(await client.query(
  "SELECT record_id,version,value FROM sync_records WHERE workspace=$1 AND entity='parties' AND value IS NOT NULL",
  [workspace])).rows;
 const plan=planCashSupplierSerialMigration(rows);
 // Exact old codes inside other financial records need document-specific review.
 const references=(await client.query(
  "SELECT entity,record_id FROM sync_records WHERE workspace=$1 AND entity<>'parties' AND value IS NOT NULL AND (value::text LIKE '%SUPP-0001%' OR value::text LIKE '%SUPP-0002%') LIMIT 20",
  [workspace])).rows;
 const summary={mode:apply?'apply':'dry-run',workspace,alreadyApplied:plan.alreadyApplied,
  records:plan.changes.map(({id,from,to})=>({id,from,to})),
  customerRetained:plan.customerId,unmodifiedHistoricalCodeReferences:references.length};
 console.log(JSON.stringify(summary));
 if(plan.changes.length&&references.length)
  throw Error('HISTORICAL_DOCUMENT_CODE_REFERENCES_REQUIRE_REVIEW');
 if(!apply){await client.query('ROLLBACK');console.log('CASH_PARTY_SERIAL_DRY_RUN_OK');}
 else if(plan.alreadyApplied){await client.query('COMMIT');console.log('CASH_PARTY_SERIAL_ALREADY_APPLIED');}
 else{
  const commandId='cash-supplier-first-serial-migration-v1';
  const previous=await client.query(
   'SELECT 1 FROM sync_commands WHERE workspace=$1 AND command_id=$2',[workspace,commandId]);
  if(previous.rows.length)throw Error('MIGRATION_COMMAND_ALREADY_USED');
  const changes=[];
  for(const {id,from,to,row} of plan.changes){
   const version=Number(row.version)+1;
   const updated={...row.value,code:to};
   const result=await client.query(
    "UPDATE sync_records SET version=$4,value=$5::jsonb,updated_at=now() WHERE workspace=$1 AND entity='parties' AND record_id=$2 AND version=$3 AND value->>'code'=$6",
    [workspace,id,row.version,version,JSON.stringify(updated),from]);
   if(result.rowCount!==1)throw Error('PARTY_VERSION_OR_SERIAL_CHANGED');
   changes.push({entity:'parties',id,version,value:updated});
  }
  const next=Number(lock.rows[0].next_sequence)+1;
  if(!Number.isSafeInteger(next))throw Error('SYNC_SEQUENCE_OVERFLOW');
  const fingerprint=crypto.createHash('sha256').update(JSON.stringify(summary)).digest('hex');
  const receipt={commandId,changes,serialMigration:{
   kind:'permanent_cash_supplier_numbers',oldFirstSupplierId:plan.changes[0].id,
   cashSupplierId:plan.changes[1].id}};
  await client.query('INSERT INTO sync_commands(workspace,command_id,fingerprint,receipt,actor_id) VALUES($1,$2,$3,$4,$5)',
   [workspace,commandId,fingerprint,JSON.stringify(receipt),'cash-serial-operator']);
  await client.query('INSERT INTO sync_events(workspace,sequence,command_id,changes) VALUES($1,$2,$3,$4)',
   [workspace,next,commandId,JSON.stringify(changes)]);
  await client.query('UPDATE sync_workspaces SET next_sequence=$2 WHERE id=$1',[workspace,next]);
  await client.query('COMMIT');
  console.log('CASH_PARTY_SERIAL_MIGRATION_COMMITTED');
 }
}catch(error){
 await client.query('ROLLBACK').catch(()=>{});
 console.error('CASH_PARTY_SERIAL_MIGRATION_ABORTED: '+error.message);
 process.exitCode=1;
}finally{client.release();await pool.end();}
