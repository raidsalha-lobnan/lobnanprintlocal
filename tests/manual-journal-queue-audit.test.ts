import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {reviewManualJournalQueueReadOnly} from '../src/sync-next/manualJournalQueueAudit';
import type {SyncCommand} from '../src/sync-next/types';
import {isManualJournalAccountEligible} from '../src/sync-next/manualJournalPosting.mjs';

const command=(id:string,changes:SyncCommand['changes'],status:SyncCommand['status']='pending')=>
 ({id,changes,status} as SyncCommand);
const journal=(id:string,referenceType:string,extra:object={})=>
 ({entity:'journalEntries' as const,id,
   expectedVersion:0,value:{id,referenceType,...extra}});

test('offline-only legacy audit classifies one command once without touching financial data',()=>{
 const rows=[
  command('legacy-101',[journal('je-old','manual')]),
  command('legacy-conflict',[journal('je-old2','manual')],'conflict'),
  command('legacy-rejected',[journal('je-old3','manual')],'rejected'),
  command('manual-journal-mj-123',[
   journal('je-mj','manual',{manualJournalVersion:1,manualJournalRequest:{id:'mj-123'}}),
   {entity:'accounts',id:'5206',expectedVersion:1,value:{code:'5206',balance:10}}
  ]),
  command('non-journal',[journal('je-sale','sale')]),
  command('invoice',[{entity:'invoices',id:'inv-1',expectedVersion:0,value:{id:'inv-1'}}])
 ];
 const snapshot=JSON.stringify(rows);
 const result=reviewManualJournalQueueReadOnly(rows);
 assert.deepEqual(result,{
  reviewedCommandCount:6,manualCommandCount:4,
  legacyManualCount:3,legacyPendingCount:1,legacyBlockedCount:2,
  atomicV1Count:1,atomicPendingCount:1,atomicBlockedCount:0
 });
 assert.equal(JSON.stringify(rows),snapshot,'read-only audit changed a command');
 assert.doesNotMatch(JSON.stringify(result),/je-old|5206|balance|inv-1/,'read-only summary exposed record details');
});

test('missing v1 proof or wrong atomic command prefix is not certified central',()=>{
 const rows=[
  command('manual-journal-old-format',[journal('je-1','manual')]),
  command('unknown-v1',[journal('je-2','manual',{manualJournalVersion:1})]),
  command('manual-journal-mj-3',[journal('je-3','manual',{manualJournalVersion:1})],'conflict')
 ];
 const audit=reviewManualJournalQueueReadOnly(rows);
 assert.equal(audit.legacyManualCount,3);
 assert.equal(audit.legacyBlockedCount,1);
 assert.equal(audit.atomicV1Count,0);
});

test('UI uses same protected-account rule as PostgreSQL builder',()=>{
 assert.equal(isManualJournalAccountEligible({code:'1102',type:'asset',isSystem:false}),false);
 assert.equal(isManualJournalAccountEligible({code:'5206',type:'expense',isSystem:false}),true);
 assert.equal(isManualJournalAccountEligible({code:'5206',type:'expense',isSystem:true}),false);
 const ui=readFileSync(new URL('../src/components/AccountingView.tsx',import.meta.url),'utf8');
 assert.match(ui,/accounts\.filter\(\s*isManualJournalAccountEligible\)/);
 assert.match(ui,/await unifiedRepository\.inspectManualJournalQueueReadOnly\(\)/);
 assert.match(ui,/هذا الفحص لا يشمل الأجهزة الأخرى ولا يؤكد اعتماد PostgreSQL/);
 const repository=readFileSync(new URL('../src/sync-next/repository.ts',import.meta.url),'utf8');
 const start=repository.indexOf('async inspectManualJournalQueueReadOnly()');
 const end=repository.indexOf('async inspectPendingAgainstServer()',start);
 assert.ok(start>=0&&end>start);
 assert.match(repository.slice(start,end),/reviewManualJournalQueueReadOnly\(await this\.local\.pending\(\)\)/);
 assert.doesNotMatch(repository.slice(start,end),/requestSync\(|put\(|enqueue\(|discard\(|retryCommand\(/);
});
