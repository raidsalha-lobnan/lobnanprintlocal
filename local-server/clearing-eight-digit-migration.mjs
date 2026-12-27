import {createHash} from 'node:crypto';

const MIGRATION_ID='clearing-eight-digit-format-20261206-v1';
// Historic year-prefixed numbers are read only during this one-time conversion.
const numberPattern=/^CLR-(\d{4})-(\d+)$/;
function check(ok,code){if(!ok)throw Error(code);}
const hash=id=>createHash('sha256').update(id).digest('hex').slice(0,16).toUpperCase();
const parseNumber=value=>{
 const match=numberPattern.exec(String(value||''));
 check(match,'CLEARING_EIGHT_DIGIT_BAD_SERIAL');
 return {year:match[1],serial:Number(match[2])};
};

// Pure, deterministic eight-digit migration plan. Names, amounts, IDs, balances and journal lines
// are never modified. A revision and its reversal belong to ONE public document.
export function planEightDigitClearingNumbers(clearings,journals,at='2026-12-06T00:00:00.000Z'){
 const byId=new Map();
 for(const row of clearings){
  check(!byId.has(row.id),'CLEARING_RECONCILE_DUPLICATE_ID');
  byId.set(row.id,row);
  check(row.value?.transferVersion===2,'CLEARING_RECONCILE_LEGACY_REVIEW_REQUIRED');
  check(Number.isSafeInteger(Number(row.version))&&Number(row.version)>0,'CLEARING_RECONCILE_BAD_VERSION');
  parseNumber(row.value.clearingNumber);
 }
 const rootCache=new Map();
 const rootFor=(id,visited=new Set())=>{
  if(rootCache.has(id))return rootCache.get(id);
  check(!visited.has(id),'CLEARING_RECONCILE_CHAIN_CYCLE');
  visited.add(id);
  const row=byId.get(id);
  check(!!row,'CLEARING_RECONCILE_MISSING_PARENT');
  const parent=row.value.reversesId||row.value.replacesId;
  const root=parent?rootFor(parent,visited):id;
  rootCache.set(id,root);return root;
 };
 const groups=new Map();
 for(const row of clearings){
  const root=rootFor(row.id);
  if(!groups.has(root))groups.set(root,[]);
  groups.get(root).push(row);
 }
 const roots=[...groups.keys()].map(id=>{
  const row=byId.get(id);
  check(!row.value.reversesId&&!row.value.replacesId,'CLEARING_RECONCILE_BAD_ROOT');
  return {id,number:parseNumber(row.value.clearingNumber),created:String(row.value.createdAt||''),row};
 });
 roots.sort((a,b)=>a.number.year.localeCompare(b.number.year)||
  a.number.serial-b.number.serial||a.created.localeCompare(b.created)||a.id.localeCompare(b.id));
 const publicNumber=new Map();
 let next=0;
 for(const root of roots){
  next++;
  check(next<=99999999,'CLEARING_EIGHT_DIGIT_SEQUENCE_EXHAUSTED');
  publicNumber.set(root.id,'CLR-'+String(next).padStart(8,'0'));
 }
 const journalsById=new Map(journals.map(row=>[row.id,row]));
 check(journalsById.size===journals.length,'CLEARING_RECONCILE_DUPLICATE_JOURNAL');
 const changes=[];
 const documentMapping=[];
 const plannedJournalNumbers=new Set();
 const linkedJournalIds=new Set(clearings.map(row=>row.value.journalEntryId));
 for(const root of roots){
  const number=publicNumber.get(root.id);
  documentMapping.push({originalId:root.id,oldNumber:root.row.value.clearingNumber,newNumber:number});
  for(const row of groups.get(root.id)){
   const old=row.value, journalId=old.journalEntryId, j=journalsById.get(journalId);
   check(j&&j.value?.referenceType==='clearance'&&j.value.referenceId===row.id&&
     j.value.accountTransferVersion===2,'CLEARING_RECONCILE_MISSING_LINKED_JOURNAL');
   const oldBase='JV-'+old.clearingNumber;
   check(j.value.entryNumber===old.journalEntryNumber &&
     j.value.entryNumber.startsWith(oldBase),'CLEARING_EIGHT_DIGIT_JOURNAL_NUMBER_MISMATCH');
   const suffix=j.value.entryNumber.slice(oldBase.length);
   check(old.reversesId? /^-REV-[-a-zA-Z0-9_]{1,150}$/.test(suffix)
    :old.replacesId? /^-EDIT-[-a-zA-Z0-9_]{1,150}$/.test(suffix)
    :suffix==='','CLEARING_EIGHT_DIGIT_JOURNAL_SUFFIX_INVALID');
   const journalNumber='JV-'+number+suffix;
   check(!plannedJournalNumbers.has(journalNumber),'CLEARING_RECONCILE_JOURNAL_SERIAL_COLLISION');
   plannedJournalNumbers.add(journalNumber);
   const newClear={...old,clearingNumber:number,journalEntryNumber:journalNumber};
   const newJournal={...j.value,entryNumber:journalNumber};
   if(old.clearingNumber!==number||old.journalEntryNumber!==journalNumber){
    newClear.eightDigitFormatMigration=old.eightDigitFormatMigration||{
     migrationId:MIGRATION_ID,previousClearingNumber:old.clearingNumber,
     previousJournalEntryNumber:j.value.entryNumber,at};
    changes.push({entity:'debtClearings',id:row.id,version:Number(row.version),
     oldNumber:old.clearingNumber,newNumber:number,value:newClear});
   }
   if(j.value.entryNumber!==journalNumber){
    newJournal.eightDigitFormatMigration=j.value.eightDigitFormatMigration||{
     migrationId:MIGRATION_ID,previousEntryNumber:j.value.entryNumber,at};
    changes.push({entity:'journalEntries',id:j.id,version:Number(j.version),
     oldNumber:j.value.entryNumber,newNumber:journalNumber,value:newJournal});
   }
  }
 }
 // Another source may never own a newly proposed journal number.
 for(const j of journals){
  if(!linkedJournalIds.has(j.id)&&
     (j.value?.referenceType==='clearance'||j.value?.accountTransferVersion===2||
      /^JV-CLR-\d{4}-\d+/.test(j.value?.entryNumber||'')||
      plannedJournalNumbers.has(j.value?.entryNumber)))
   throw Error('CLEARING_EIGHT_DIGIT_UNLINKED_JOURNAL_REVIEW_REQUIRED');
 }
 return {migrationId:MIGRATION_ID,documents:documentMapping,changes};
}

export async function migrateEightDigitClearingNumbers(pool,workspace,{apply=false}={}){
 check(/^[a-z0-9_-]{2,64}$/.test(workspace),'CLEARING_RECONCILE_WORKSPACE_INVALID');
 const client=await pool.connect();
 try{
  await client.query(apply?'BEGIN ISOLATION LEVEL SERIALIZABLE':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const ws=await client.query(
   'SELECT next_sequence FROM sync_workspaces WHERE id=$1'+(apply?' FOR UPDATE':''),
   [workspace]);
  check(ws.rows.length===1,'CLEARING_RECONCILE_WORKSPACE_MISSING');
  const prior=await client.query('SELECT 1 FROM sync_commands WHERE workspace=$1 AND command_id=$2',
   [workspace,MIGRATION_ID]);
  if(prior.rows.length){
   await client.query('COMMIT');return {alreadyApplied:true,documents:[],changedCount:0};
  }
  const records=(await client.query(
   "SELECT entity,record_id AS id,version,value FROM sync_records WHERE workspace=$1 AND entity IN ('debtClearings','journalEntries') AND value IS NOT NULL",
   [workspace])).rows;
  const clearings=records.filter(r=>r.entity==='debtClearings');
  const journals=records.filter(r=>r.entity==='journalEntries');
  check(clearings.length>0,'CLEARING_RECONCILE_NO_DOCUMENTS');
  const plan=planEightDigitClearingNumbers(clearings,journals,new Date().toISOString());
  // Unstructured references outside clearing/journal rows need a manual
  // review; never blindly replace user-supplied notes or other documents.
  const cross=(await client.query(
   "SELECT entity,record_id FROM sync_records WHERE workspace=$1 AND entity NOT IN ('debtClearings','journalEntries') AND value::text ~ 'CLR-[0-9]{4}-[0-9]+' LIMIT 1",
   [workspace])).rows;
  check(cross.length===0,'CLEARING_RECONCILE_EXTERNAL_REFERENCE_REVIEW_REQUIRED');
  if(!apply||plan.changes.length===0){
   await client.query('COMMIT');
   return {alreadyApplied:false,dryRun:!apply,documents:plan.documents,changedCount:plan.changes.length};
  }
  const applied=[];
  for(const change of plan.changes){
   const updated=await client.query(
    'UPDATE sync_records SET value=$5,version=version+1,updated_at=now() WHERE workspace=$1 AND entity=$2 AND record_id=$3 AND version=$4',
    [workspace,change.entity,change.id,change.version,change.value]);
   check(updated.rowCount===1,'CLEARING_RECONCILE_CONCURRENT_CHANGE');
   applied.push({entity:change.entity,id:change.id,value:change.value,version:change.version+1});
  }
  const commandId=MIGRATION_ID;
  const nextSequence=Number(ws.rows[0].next_sequence)+1;
  check(Number.isSafeInteger(nextSequence),'CLEARING_RECONCILE_INVALID_CURSOR');
  const receipt={commandId,changes:applied,numberFormatReconciliation:plan.documents};
  const digest=createHash('sha256').update(JSON.stringify(plan.documents)).digest('hex');
  await client.query('UPDATE sync_workspaces SET next_sequence=$2 WHERE id=$1',[workspace,nextSequence]);
  await client.query(
   'INSERT INTO sync_commands(workspace,command_id,fingerprint,receipt,actor_id) VALUES($1,$2,$3,$4,$5)',
   [workspace,commandId,digest,JSON.stringify(receipt),'system-audited-reconciliation']);
  await client.query(
   'INSERT INTO sync_events(workspace,sequence,command_id,changes) VALUES($1,$2,$3,$4)',
   [workspace,nextSequence,commandId,JSON.stringify(applied)]);
  await client.query('COMMIT');
  return {alreadyApplied:false,dryRun:false,documents:plan.documents,changedCount:applied.length};
 }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}
 finally{client.release();}
}


/** Independent read-only post-commit proof: validates actual SQL records,
 * journal links, document families, uniqueness and a gap-free global series.
 * Unlike the migration marker, it is not satisfied just by a past command.
 */
export function inspectEightDigitClearingRecords(clearings,journals){
 const byId=new Map(clearings.map(r=>[r.id,r]));
 check(byId.size===clearings.length,'CLEARING_EIGHT_DIGIT_DUPLICATE_DOCUMENT_ID');
 check(clearings.length>0,'CLEARING_EIGHT_DIGIT_EMPTY_VERIFICATION');
 const journalsById=new Map(journals.map(j=>[j.id,j]));
 check(journalsById.size===journals.length,'CLEARING_EIGHT_DIGIT_DUPLICATE_JOURNAL_ID');
 const seenJournalNumbers=new Set(),seenJournalIds=new Set(),rootGroups=new Map();
 const resolveRoot=(id,path=new Set())=>{
  const row=byId.get(id);
  check(!!row,'CLEARING_EIGHT_DIGIT_MISSING_PARENT');
  check(!path.has(id),'CLEARING_EIGHT_DIGIT_CHAIN_CYCLE');
  const parent=row.value.reversesId||row.value.replacesId;
  if(!parent)return id;
  path.add(id);
  return resolveRoot(parent,path);
 };
 for(const row of clearings){
  const doc=row.value;
  check(/^CLR-\d{8}$/.test(doc?.clearingNumber||'')&&Number(doc.clearingNumber.slice(4))>0,
   'CLEARING_EIGHT_DIGIT_INVALID_DOCUMENT_NUMBER');
  const root=resolveRoot(row.id);
  if(!rootGroups.has(root))rootGroups.set(root,[]);
  rootGroups.get(root).push(row);
  const j=journalsById.get(doc.journalEntryId);
  check(!!j&&j.value?.referenceType==='clearance'&&
   [2,3].includes(doc.transferVersion)&&j.value.accountTransferVersion===doc.transferVersion&&j.value.referenceId===row.id,
   'CLEARING_EIGHT_DIGIT_JOURNAL_LINK_INVALID');
  const prefix='JV-'+doc.clearingNumber;
  check(j.value.entryNumber===doc.journalEntryNumber &&
   typeof j.value.entryNumber==='string'&&j.value.entryNumber.startsWith(prefix),
   'CLEARING_EIGHT_DIGIT_JOURNAL_NUMBER_INVALID');
  const suffix=j.value.entryNumber.slice(prefix.length);
  check(doc.reversesId? /^-REV-[-a-zA-Z0-9_]{1,150}$/.test(suffix)
   :doc.replacesId? /^-EDIT-[-a-zA-Z0-9_]{1,150}$/.test(suffix)
   :suffix==='','CLEARING_EIGHT_DIGIT_JOURNAL_SUFFIX_INVALID');
  check(!seenJournalIds.has(j.id)&&!seenJournalNumbers.has(j.value.entryNumber),
   'CLEARING_EIGHT_DIGIT_DUPLICATE_JOURNAL');
  seenJournalIds.add(j.id);seenJournalNumbers.add(j.value.entryNumber);
 }
 for(const j of journals){
  if([2,3].includes(j.value?.accountTransferVersion)||j.value?.referenceType==='clearance')
   check(seenJournalIds.has(j.id),'CLEARING_EIGHT_DIGIT_UNLINKED_TRANSFER_JOURNAL');
 }
 const numbers=[];
 for(const [root,rows] of rootGroups){
  const number=byId.get(root).value.clearingNumber;
  check(rows.every(r=>r.value.clearingNumber===number),'CLEARING_EIGHT_DIGIT_FAMILY_NUMBER_MISMATCH');
  numbers.push(number);
 }
 numbers.sort((a,b)=>Number(a.slice(4))-Number(b.slice(4)));
 for(let i=0;i<numbers.length;i++)
  check(numbers[i]==='CLR-'+String(i+1).padStart(8,'0'),
   'CLEARING_EIGHT_DIGIT_SEQUENCE_GAP_OR_DUPLICATE');
 check(numbers.length<99999999,'CLEARING_EIGHT_DIGIT_SEQUENCE_EXHAUSTED');
 return {verified:true,documents:numbers.length,recordCount:clearings.length,
  linkedJournalCount:seenJournalIds.size,publicNumbers:numbers,
  nextNumber:'CLR-'+String(numbers.length+1).padStart(8,'0')};
}

export async function verifyEightDigitClearingNumbers(pool,workspace){
 check(/^[a-z0-9_-]{2,64}$/.test(workspace),'CLEARING_EIGHT_DIGIT_WORKSPACE_INVALID');
 const client=await pool.connect();
 try{
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const rs=(await client.query(
   "SELECT entity,record_id AS id,version,value FROM sync_records WHERE workspace=$1 AND entity IN ('debtClearings','journalEntries') AND value IS NOT NULL",
   [workspace])).rows;
  const proof=inspectEightDigitClearingRecords(
   rs.filter(r=>r.entity==='debtClearings'),rs.filter(r=>r.entity==='journalEntries'));
  await client.query('COMMIT');
  return proof;
 }catch(e){await client.query('ROLLBACK').catch(()=>{});throw e;}
 finally{client.release();}
}
