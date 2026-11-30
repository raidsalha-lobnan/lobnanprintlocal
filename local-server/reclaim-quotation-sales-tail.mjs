// Explicit one-time recovery of INV-0867 after the audited QUO-0001 migration.
// Dry run by default; never fill internal gaps or renumber existing sales.
import pg from 'pg';
import fs from 'node:fs';
import crypto from 'node:crypto';
const apply=process.argv.includes('--apply');
const workspace='lobnan_main';
const old='INV-0867',quote='QUO-0001',tail=867;
const invoiceId='inv-pos-cd509065-6492-4bc0-8342-1be76d72eff0';
const auditId='quotation-release-sales-tail-0867-v1';
if(!process.env.DATABASE_URL)throw Error('DATABASE_URL_REQUIRED');
if(apply&&(!process.env.QUOTATION_BACKUP_FILE||!fs.existsSync(process.env.QUOTATION_BACKUP_FILE)||fs.statSync(process.env.QUOTATION_BACKUP_FILE).size<100))
 throw Error('VERIFIED_BACKUP_REQUIRED');
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1});
const c=await pool.connect();
try{
 await c.query('BEGIN');
 await c.query("SET LOCAL lock_timeout='10s'");
 const w=await c.query('SELECT next_invoice FROM sync_workspaces WHERE id=$1 FOR UPDATE',[workspace]);
 if(w.rowCount!==1)throw Error('WORKSPACE_NOT_FOUND');
 const current=Number(w.rows[0].next_invoice);
 const previous=await c.query('SELECT receipt FROM sync_commands WHERE workspace=$1 AND command_id=$2',[workspace,auditId]);
 if(previous.rowCount){
  await c.query('ROLLBACK');
  console.log('SALES_TAIL_ALREADY_RELEASED: '+current);
 }else{
  if(current!==tail)throw Error('SALES_COUNTER_NOT_0867: '+current);
  const migrated=await c.query("SELECT command_id FROM sync_commands WHERE workspace=$1 AND actor_id='quotation-renumber-operator' AND receipt->'quotationRenumber'->>'oldNumber'=$2 AND receipt->'quotationRenumber'->>'newNumber'=$3 AND receipt->'quotationRenumber'->>'invoiceId'=$4",[workspace,old,quote,invoiceId]);
  if(migrated.rowCount!==1)throw Error('AUDITED_QUOTATION_MIGRATION_NOT_FOUND');
  const q=await c.query("SELECT value FROM sync_records WHERE workspace=$1 AND entity='invoices' AND record_id=$2",[workspace,invoiceId]);
  const v=q.rows[0]?.value;
  if(!v||v.id!==invoiceId||v.invoiceNumber!==quote||v.workflowStatus!=='quotation'||v.isAccountingPosted===true||v.postedAt||['paidAmount','basePaidAmount','cashPaidAmount','bankPaidAmount'].some(k=>Number(v[k]??0)!==0))
   throw Error('QUOTATION_STATE_MISMATCH');
  const claims=(await c.query('SELECT invoice_number,invoice_id FROM invoice_claims WHERE workspace=$1',[workspace])).rows;
  if(!claims.some(r=>r.invoice_id===invoiceId&&r.invoice_number===quote))throw Error('QUOTATION_CLAIM_NOT_FOUND');
  if(claims.some(r=>/^INV-\d+$/.test(r.invoice_number)&&Number(r.invoice_number.slice(4))>=tail))
   throw Error('SALES_NUMBER_ALREADY_RESERVED');
  const records=(await c.query('SELECT entity,record_id,value FROM sync_records WHERE workspace=$1 AND value IS NOT NULL',[workspace])).rows;
  const oldReference=/(?:^|[^A-Za-z0-9])INV-0*867(?![0-9])/i;
  if(records.some(r=>oldReference.test(JSON.stringify(r.value))))throw Error('OLD_NUMBER_STILL_REFERENCED_IN_LIVE_RECORDS');
  const history=(await c.query("SELECT item->>'id' AS id,item->'value'->>'workflowStatus' AS status,item->'value'->>'invoiceNumber' AS number FROM sync_events CROSS JOIN LATERAL jsonb_array_elements(changes) AS item WHERE workspace=$1 AND item->>'entity' IN ('invoices','deletedInvoices') AND item->'value'->>'invoiceNumber' ~ '^INV-0*867$'",[workspace])).rows;
  if(!history.length||history.some(r=>r.id!==invoiceId||r.status!=='quotation'))
   throw Error('HISTORICAL_SALES_USAGE_OR_MISSING_HISTORY');
  const result={mode:apply?'apply':'dry-run',quote,oldNumber:old,previousCounter:current,newCounter:tail-1,nextSale:old};
  console.log(JSON.stringify(result,null,2));
  if(apply){
   const update=await c.query('UPDATE sync_workspaces SET next_invoice=$2 WHERE id=$1 AND next_invoice=$3',[workspace,tail-1,tail]);
   if(update.rowCount!==1)throw Error('COUNTER_CHANGED');
   const receipt={commandId:auditId,changes:[],salesTailRelease:result,quotationId:invoiceId};
   const hash=crypto.createHash('sha256').update(JSON.stringify(receipt)).digest('hex');
   await c.query('INSERT INTO sync_commands(workspace,command_id,fingerprint,receipt,actor_id) VALUES($1,$2,$3,$4::jsonb,$5)',[workspace,auditId,hash,JSON.stringify(receipt),'quotation-renumber-operator']);
   await c.query('COMMIT');
   console.log('SALES_TAIL_RELEASE_COMMITTED: INV-0867');
  }else{
   await c.query('ROLLBACK');
   console.log('SALES_TAIL_RELEASE_DRY_RUN_OK');
  }
 }
}catch(e){await c.query('ROLLBACK').catch(()=>{});console.error('SALES_TAIL_RELEASE_ABORTED: '+e.message);process.exitCode=1;}
finally{c.release();await pool.end();}
