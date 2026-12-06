import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {planClearingNumberReconciliation} from '../clearing-number-reconcile.mjs';

const date='2026-12-06T10:00:00.000Z';
const row=(id,number,{reversesId,replacesId}={})=>({
 id,version:'1',value:{id,clearingNumber:number,transferVersion:2,
  journalEntryId:'entry-'+id,date:'2026-11-30',createdAt:date,
  ...(reversesId?{reversesId}:{}),...(replacesId?{replacesId}:{})}
});
const journal=r=>({id:'entry-'+r.id,version:'1',value:{
 id:'entry-'+r.id,entryNumber:'JV-'+r.value.clearingNumber,
 referenceType:'clearance',referenceId:r.id,accountTransferVersion:2,
 lines:[{accountCode:'1201',debit:0,credit:10},{accountCode:'2101',debit:10,credit:0}]
}});

test('historical reversal and edit use original document number, no gaps in public sequence',()=>{
 const rows=[
  row('doc-a','CLR-2026-001'),
  row('reverse-a','CLR-2026-002',{reversesId:'doc-a'}),
  row('replace-a','CLR-2026-003',{replacesId:'doc-a'}),
  row('doc-b','CLR-2026-004')
 ];
 const plan=planClearingNumberReconciliation(rows,rows.map(journal),date);
 assert.deepEqual(plan.documents.map(d=>[d.oldNumber,d.newNumber]),[
  ['CLR-2026-001','CLR-2026-001'],['CLR-2026-004','CLR-2026-002']
 ]);
 const cs=plan.changes.filter(c=>c.entity==='debtClearings');
 assert.equal(cs.length,4);
 assert.equal(cs.find(c=>c.id==='reverse-a').value.clearingNumber,'CLR-2026-001');
 assert.equal(cs.find(c=>c.id==='replace-a').value.clearingNumber,'CLR-2026-001');
 assert.equal(cs.find(c=>c.id==='doc-b').value.clearingNumber,'CLR-2026-002');
 assert.equal(cs.find(c=>c.id==='doc-b').value.amount,undefined);
 assert.equal(plan.changes.filter(c=>c.entity==='journalEntries').length,3);
 const actual=plan.changes.filter(c=>c.entity==='journalEntries').map(c=>c.value.entryNumber);
 assert.equal(new Set(actual).size,3);
 assert.ok(actual.some(n=>n.startsWith('JV-CLR-2026-001-REV-')));
 assert.ok(actual.some(n=>n.startsWith('JV-CLR-2026-001-EDIT-')));
 assert.equal(plan.changes[0].value.numberingReconciliation.previousClearingNumber,'CLR-2026-001');
});
test('unknown link, legacy clearing and missing journal stop reconciliation',()=>{
 const r=row('a','CLR-2026-001');
 const missing=row('b','CLR-2026-003',{replacesId:'not-found'});
 assert.throws(()=>planClearingNumberReconciliation([r,missing],[journal(r),journal(missing)]),/MISSING_PARENT/);
 assert.throws(()=>planClearingNumberReconciliation([{...r,value:{...r.value,transferVersion:undefined}}],[journal(r)]),/LEGACY_REVIEW_REQUIRED/);
 assert.throws(()=>planClearingNumberReconciliation([r],[]),/MISSING_LINKED_JOURNAL/);
});
test('two documents share one new number only within same amendment family',()=>{
 const rows=[row('a','CLR-2026-001'),row('b','CLR-2026-003'),row('c','CLR-2027-001')];
 const plan=planClearingNumberReconciliation(rows,rows.map(journal),date);
 assert.deepEqual(plan.documents.map(x=>x.newNumber),['CLR-2026-001','CLR-2026-002','CLR-2027-001']);
});

test('backup authorization is scoped to the pg_dump process and erased before Node starts',()=>{
 const script=readFileSync(new URL('../../scripts/start-secure-sync.ps1',import.meta.url),'utf8');
 assert.match(script,/\$env:PGPASSWORD=\$pwd/);
 assert.match(script,/\& \$dump -w -Fc/);
 const dumpPos=script.indexOf('& $dump -w -Fc');
 const clearPos=script.indexOf('Remove-Item Env:PGPASSWORD',dumpPos);
 const nodePos=script.indexOf('& node.exe $cli',dumpPos);
 assert.ok(dumpPos>0&&clearPos>dumpPos&&nodePos>clearPos);
 assert.match(script,/CLEARING_RECONCILE_BACKUP_NOT_READABLE/);
});
