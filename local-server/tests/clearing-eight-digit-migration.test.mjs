import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {planEightDigitClearingNumbers,inspectEightDigitClearingRecords} from '../clearing-eight-digit-migration.mjs';

const when='2026-12-06T12:00:00.000Z';
const record=(id,clearingNumber,opts={})=>({
 id,version:'3',
 value:{
  id,clearingNumber,journalEntryNumber:'JV-'+clearingNumber+
   (opts.reversesId?'-REV-'+id:opts.replacesId?'-EDIT-'+id:''),
  journalEntryId:'entry-'+id,transferVersion:2,date:'2026-11-30',createdAt:when,
  amount:123.45,numberingReconciliation:{previousClearingNumber:'CLR-2026-999'},
  ...(opts.reversesId?{reversesId:opts.reversesId}:{}),
  ...(opts.replacesId?{replacesId:opts.replacesId}:{})
 }});
const journal=r=>({
 id:'entry-'+r.id,version:'2',
 value:{
  id:'entry-'+r.id,entryNumber:r.value.journalEntryNumber,
  referenceType:'clearance',referenceId:r.id,accountTransferVersion:2,
  lines:[{accountCode:'1201',debit:0,credit:123.45},{accountCode:'2101',debit:123.45,credit:0}],
  numberingReconciliation:{previousEntryNumber:'JV-CLR-2026-999'}
 }
});

test('historic CLR-YYYY-NNN becomes one global eight-digit series, including across years',()=>{
 const rows=[
  record('doc-26-a','CLR-2026-001'),
  record('reverse-a','CLR-2026-001',{reversesId:'doc-26-a'}),
  record('edit-a','CLR-2026-001',{replacesId:'doc-26-a'}),
  record('doc-26-b','CLR-2026-002'),
  record('doc-27-a','CLR-2027-001'),
 ];
 const plan=planEightDigitClearingNumbers(rows,rows.map(journal),when);
 assert.deepEqual(plan.documents.map(x=>[x.oldNumber,x.newNumber]),[
  ['CLR-2026-001','CLR-00000001'],
  ['CLR-2026-002','CLR-00000002'],
  ['CLR-2027-001','CLR-00000003']
 ]);
 assert.equal(plan.changes.length,10);
 for(const c of plan.changes){
  assert.match(c.newNumber,/^(?:CLR-\d{8}|JV-CLR-\d{8}(?:-(?:REV|EDIT)-[\w-]+)?)$/);
  assert.equal(c.value.eightDigitFormatMigration.migrationId,'clearing-eight-digit-format-20261206-v1');
  assert.ok(c.value.numberingReconciliation,'old immutable reconciliation history must stay');
  if(c.entity==='debtClearings')assert.equal(c.value.amount,123.45);
  if(c.entity==='journalEntries')assert.equal(c.value.lines[0].credit,123.45);
 }
 assert.equal(plan.changes.find(x=>x.id==='reverse-a'&&x.entity==='debtClearings').value.clearingNumber,'CLR-00000001');
 assert.equal(plan.changes.find(x=>x.id==='entry-edit-a'&&x.entity==='journalEntries').value.entryNumber,'JV-CLR-00000001-EDIT-edit-a');
 assert.equal(plan.changes.find(x=>x.id==='doc-27-a').value.clearingNumber,'CLR-00000003');
});
test('a historic mismatch or unknown linked journal aborts without partial changes',()=>{
 const r=record('a','CLR-2026-001');
 assert.throws(()=>planEightDigitClearingNumbers([r],[]),/MISSING_LINKED_JOURNAL/);
 assert.throws(()=>planEightDigitClearingNumbers([r,{...r,id:'b'}],[journal(r)]),/MISSING_LINKED_JOURNAL/);
 const j=journal(r);
 assert.throws(()=>planEightDigitClearingNumbers([r],[{...j,value:{...j.value,entryNumber:'JV-CLR-2026-005'}}]),/JOURNAL_NUMBER_MISMATCH/);
 const parentMissing=record('b','CLR-2026-002',{replacesId:'absent'});
 assert.throws(()=>planEightDigitClearingNumbers([r,parentMissing],[j,journal(parentMissing)]),/MISSING_PARENT/);
});
test('legacy-only migration refuses already-format numbers and unrelated year-formatted journals',()=>{
 const row=record('a','CLR-2026-001');
 const j=journal(row);
 assert.throws(()=>planEightDigitClearingNumbers([record('new','CLR-00000001')],[]),/BAD_SERIAL/);
 assert.throws(()=>planEightDigitClearingNumbers([row],[j,{id:'unlinked',version:'1',value:{entryNumber:'JV-CLR-2026-001'}}]),/UNLINKED_JOURNAL_REVIEW_REQUIRED/);
});
test('reversed and edited entries retain distinct internal suffixes, never consume public serials',()=>{
 const rows=[
  record('first','CLR-2026-001'),
  record('reverse-first','CLR-2026-001',{reversesId:'first'}),
  record('edit-first','CLR-2026-001',{replacesId:'first'}),
  record('second','CLR-2026-003')
 ];
 const plan=planEightDigitClearingNumbers(rows,rows.map(journal),when);
 assert.equal(plan.documents.length,2);
 assert.deepEqual(plan.documents.map(x=>x.newNumber),['CLR-00000001','CLR-00000002']);
 const numbers=plan.changes.filter(c=>c.entity==='journalEntries').map(c=>c.value.entryNumber);
 assert.equal(new Set(numbers).size,numbers.length);
});
test('production backup gate and migration CLI are explicit and use protected credentials',()=>{
 const script=readFileSync(new URL('../../scripts/start-secure-sync.ps1',import.meta.url),'utf8');
 assert.match(script,/\[string\]\$ClearingNumberFormat='none'/);
 assert.match(script,/clearing-eight-digit-cli\.mjs/);
 assert.match(script,/\$mode -eq 'apply'/);
 assert.match(script,/& \$dump -w -Fc/);
 assert.match(script,/CLEARING_RECONCILE_BACKUP_NOT_READABLE/);
 assert.match(script,/\$env:PGPASSWORD=\$pwd/);
 assert.ok(script.indexOf('Remove-Item Env:PGPASSWORD')<script.indexOf('& node.exe $cli'));
});


test('independent committed-record audit proves gap-free serials and correct journal references',()=>{
 const old=[
  record('first','CLR-2026-001'),
  record('reverse','CLR-2026-001',{reversesId:'first'}),
  record('second','CLR-2026-002')
 ];
 const oldJournals=old.map(journal);
 const plan=planEightDigitClearingNumbers(old,oldJournals,when);
 const modified=new Map(plan.changes.map(c=>[c.entity+':'+c.id,c.value]));
 const docs=old.map(r=>({...r,value:modified.get('debtClearings:'+r.id)||r.value}));
 const journals=oldJournals.map(r=>({...r,value:modified.get('journalEntries:'+r.id)||r.value}));
 const verified=inspectEightDigitClearingRecords(docs,journals);
 assert.deepEqual(verified.publicNumbers,['CLR-00000001','CLR-00000002']);
 assert.equal(verified.recordCount,3);
 assert.equal(verified.linkedJournalCount,3);
 assert.equal(verified.nextNumber,'CLR-00000003');
 assert.throws(()=>inspectEightDigitClearingRecords(
  docs.map(r=>r.id==='second'?{...r,value:{...r.value,clearingNumber:'CLR-00000004'}}:r),journals),
  /JOURNAL_NUMBER_INVALID|SEQUENCE_GAP/);
 assert.throws(()=>inspectEightDigitClearingRecords(
  docs,[...journals,{id:'orphan',version:'1',value:{entryNumber:'JV-CLR-00000099',accountTransferVersion:2}}]),
  /UNLINKED_TRANSFER_JOURNAL/);
});
