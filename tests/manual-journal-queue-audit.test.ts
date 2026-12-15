import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {reviewManualJournalQueueReadOnly} from '../src/sync-next/manualJournalQueueAudit';
import type {SyncCommand} from '../src/sync-next/types';

const command=(id:string,changes:SyncCommand['changes'],status:SyncCommand['status']='pending')=>
 ({id,changes,status} as SyncCommand);
const journal=(id:string,referenceType:string,extra:object={})=>
 ({entity:'journalEntries' as const,id,
   expectedVersion:0,value:{id,referenceType,...extra}});

test('legacy audit summarizes THIS local outbox without record contents or mutations',()=>{
 const entries=[
  command('old-1',[journal('je-old','manual')]),
  command('old-2',[journal('je-old2','manual')],'conflict'),
  command('old-3',[journal('je-old3','manual')],'rejected'),
  command('manual-journal-mj-123',[
   journal('je-mj','manual',{manualJournalVersion:1,manualJournalRequest:{id:'mj-123'}}),
   {entity:'accounts',id:'5206',expectedVersion:1,value:{code:'5206',balance:10}}
  ]),
  command('other',[journal('je-sale','sale')]),
  command('invoice',[{entity:'invoices',id:'inv-1',expectedVersion:0,value:{id:'inv-1'}}])
 ];
 const original=JSON.stringify(entries);
 const result=reviewManualJournalQueueReadOnly(entries);
 assert.deepEqual(result,{
  reviewedCommandCount:6,manualCommandCount:4,
  legacyManualCount:3,legacyPendingCount:1,legacyBlockedCount:2,
  atomicV1Count:1,atomicPendingCount:1,atomicBlockedCount:0
 });
 assert.equal(JSON.stringify(entries),original);
 assert.doesNotMatch(JSON.stringify(result),/je-old|5206|balance|inv-1/);
});

test('missing v1 proof is never classified as centrally saved',()=>{
 const entries=[
  command('manual-journal-old-format',[journal('je-1','manual')]),
  command('unknown-v1',[journal('je-2','manual',{manualJournalVersion:1})]),
  command('manual-journal-mj-3',[journal('je-3','manual',{manualJournalVersion:1})],'conflict')
 ];
 const result=reviewManualJournalQueueReadOnly(entries);
 assert.equal(result.legacyManualCount,3);
 assert.equal(result.legacyBlockedCount,1);
 assert.equal(result.atomicV1Count,0);
});

test('production-safe local preflight does not post, retry, discard, request network or change manual posting',()=>{
 const repository=readFileSync(new URL('../src/sync-next/repository.ts',import.meta.url),'utf8');
 const start=repository.indexOf('async inspectManualJournalQueueReadOnly()');
 const end=repository.indexOf('async inspectPendingAgainstServer()',start);
 assert.ok(start>=0&&end>start);
 const method=repository.slice(start,end);
 assert.match(method,/reviewManualJournalQueueReadOnly\(await this\.local\.pending\(\)\)/);
 assert.doesNotMatch(method,/requestSync\(|put\(|enqueue\(|discard\(|retryCommand\(|fetchAuthoritative/);
 const ui=readFileSync(new URL('../src/components/AccountingView.tsx',import.meta.url),'utf8');
 assert.match(ui,/await unifiedRepository\.inspectManualJournalQueueReadOnly\(\)/);
 assert.match(ui,/هذا الفحص لا يشمل الأجهزة الأخرى ولا يؤكد اعتماد PostgreSQL/);
 assert.match(ui,/const handleSubmitEntry = \(e: React\.FormEvent\) => \{/);
 assert.doesNotMatch(ui,/manualJournalPosting/);
});
