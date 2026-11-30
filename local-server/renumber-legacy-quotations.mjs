// One-time, operator-run migration. Dry run by default. Never changes sales,
// journal entries, stocks, payments, or the existing sales sequence.
import pg from 'pg';
import crypto from 'node:crypto';
import fs from 'node:fs';
const apply=process.argv.includes('--apply');
const workspace='lobnan_main';
if(!process.env.DATABASE_URL)throw Error('DATABASE_URL_REQUIRED');
if(apply&&(!process.env.QUOTATION_BACKUP_FILE||!fs.existsSync(process.env.QUOTATION_BACKUP_FILE)||fs.statSync(process.env.QUOTATION_BACKUP_FILE).size<100))
 throw Error('VERIFIED_BACKUP_REQUIRED');
const pool=new pg.Pool({connectionString:process.env.DATABASE_URL,max:1});
const c=await pool.connect();
const num=v=>Number(v||0);
const financialEntities=new Set(['journalEntries','stockMovements','treasuryTransactions','vouchers','salesReturns','purchases','purchaseReturns','debtClearings','printOrders']);
function references(value,id,old){
 if(typeof value==='string')return value===id||value===old||value===('TEMP-'+id)||value.includes(old+' ')||value.includes(old+' -')||value.includes('('+old+')');
 if(Array.isArray(value))return value.some(v=>references(v,id,old));
 if(value&&typeof value==='object')return Object.values(value).some(v=>references(v,id,old));
 return false;
}
try{
 await c.query('BEGIN');
 await c.query("SET LOCAL lock_timeout='10s'");
 const ws=await c.query('SELECT next_sequence,next_invoice FROM sync_workspaces WHERE id=$1 FOR UPDATE',[workspace]);
 if(ws.rowCount!==1)throw Error('WORKSPACE_NOT_FOUND');
 const salesCounter=Number(ws.rows[0].next_invoice);
 let sequence=Number(ws.rows[0].next_sequence);
 const all=(await c.query('SELECT entity,record_id,version,value FROM sync_records WHERE workspace=$1 AND value IS NOT NULL',[workspace])).rows;
 const claims=(await c.query('SELECT invoice_number,invoice_id FROM invoice_claims WHERE workspace=$1',[workspace])).rows;
 const numbers=new Map(claims.map(row=>[row.invoice_number,row.invoice_id]));
 const byId=new Map(claims.map(row=>[row.invoice_id,row.invoice_number]));
 let next=Math.max(0,...claims.filter(r=>/^QUO-\d{1,12}$/.test(r.invoice_number)).map(r=>Number(r.invoice_number.slice(4))));
 const candidates=all.filter(r=>r.entity==='invoices'&&r.value.workflowStatus==='quotation'&&/^INV-\d+$/.test(String(r.value.invoiceNumber||'')))
  .sort((a,b)=>Number(a.value.invoiceNumber.slice(4))-Number(b.value.invoiceNumber.slice(4))||a.record_id.localeCompare(b.record_id));
 const plan=[],blocked=[];
 for(const row of candidates){
  const v=row.value,id=row.record_id,old=v.invoiceNumber;
  const reason=[];
  if(v.id!==id||v.isOfficial===false||byId.get(id)!==old||numbers.get(old)!==id)reason.push('IDENTITY_OR_CLAIM_MISMATCH');
  if(!Number.isSafeInteger(salesCounter)||Number(old.slice(4))>salesCounter)reason.push('OLD_NUMBER_ABOVE_SALES_COUNTER');
  if(v.isAccountingPosted===true||v.postedAt||v.costPostingEvidence||v.legacyStockBasis||['paidAmount','basePaidAmount','cashPaidAmount','bankPaidAmount'].some(k=>!Number.isFinite(num(v[k]))||num(v[k])!==0))reason.push('POSTING_OR_PAYMENT_EVIDENCE');
  const linked=all.filter(r=>financialEntities.has(r.entity)&&references(r.value,id,old));
  if(linked.length)reason.push('LINKED_FINANCIAL_OR_PRINT_RECORD');
  const duplicate=all.some(r=>r.entity==='invoices'&&r.record_id!==id&&r.value.invoiceNumber===old);
  if(duplicate)reason.push('DUPLICATE_OLD_NUMBER');
  if(reason.length){blocked.push({id,old,reason,linked:linked.map(r=>({entity:r.entity,id:r.record_id}))});continue;}
  next++;
  if(!Number.isSafeInteger(next)||next>999999999999)throw Error('QUOTATION_SERIAL_EXHAUSTED');
  const newNumber='QUO-'+String(next).padStart(4,'0');
  if(numbers.has(newNumber)||all.some(r=>r.entity==='invoices'&&r.value.invoiceNumber===newNumber))throw Error('NEW_NUMBER_COLLISION');
  plan.push({row,old,newNumber});
 }
 const summary={mode:apply?'apply':'dry-run',salesCounterUnchanged:salesCounter,eligible:plan.map(({row,old,newNumber})=>({id:row.record_id,old,newNumber})),blocked};
 console.log(JSON.stringify(summary,null,2));
 // Fail closed rather than partially migrate a mixed set.
 if(apply&&blocked.length)throw Error('BLOCKED_QUOTATIONS_REQUIRE_REVIEW');
 if(!apply){await c.query('ROLLBACK');console.log('QUOTATION_RENUMBER_DRY_RUN_OK');}
 else{
  for(const {row,old,newNumber} of plan){
   const id=row.record_id,version=Number(row.version)+1;
   const value={...row.value,invoiceNumber:newNumber};
   const claim=await c.query('UPDATE invoice_claims SET invoice_number=$3 WHERE workspace=$1 AND invoice_id=$2 AND invoice_number=$4',[workspace,id,newNumber,old]);
   if(claim.rowCount!==1)throw Error('CLAIM_CHANGED');
   const rec=await c.query('UPDATE sync_records SET version=$4,value=$5::jsonb,updated_at=now() WHERE workspace=$1 AND entity=$2 AND record_id=$3 AND version=$6',[workspace,'invoices',id,version,JSON.stringify(value),row.version]);
   if(rec.rowCount!==1)throw Error('RECORD_CHANGED');
   const changes=[{entity:'invoices',id,version,value}];
   const commandId='quotation-renumber-'+crypto.randomUUID();
   const audit={oldNumber:old,newNumber,invoiceId:id};
   const receipt={commandId,changes,quotationRenumber:audit};
   const hash=crypto.createHash('sha256').update(JSON.stringify(audit)).digest('hex');
   sequence++;
   await c.query('INSERT INTO sync_events(workspace,sequence,command_id,changes) VALUES($1,$2,$3,$4::jsonb)',[workspace,sequence,commandId,JSON.stringify(changes)]);
   await c.query('INSERT INTO sync_commands(workspace,command_id,fingerprint,receipt,actor_id) VALUES($1,$2,$3,$4::jsonb,$5)',[workspace,commandId,hash,JSON.stringify(receipt),'quotation-renumber-operator']);
  }
  if(plan.length)await c.query('UPDATE sync_workspaces SET next_sequence=$2 WHERE id=$1',[workspace,sequence]);
  const after=await c.query('SELECT next_invoice FROM sync_workspaces WHERE id=$1',[workspace]);
  if(Number(after.rows[0].next_invoice)!==salesCounter)throw Error('SALES_COUNTER_CHANGED');
  await c.query('COMMIT');
  console.log('QUOTATION_RENUMBER_COMMITTED: '+plan.length);
 }
}catch(e){await c.query('ROLLBACK').catch(()=>{});console.error('QUOTATION_RENUMBER_ABORTED: '+e.message);process.exitCode=1;}
finally{c.release();await pool.end();}
