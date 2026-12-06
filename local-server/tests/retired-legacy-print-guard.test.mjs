import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {forbidRetiredLegacyPrintResurrection as check} from '../retired-legacy-print-guard.mjs';

const retiredIds=new Set(['journalEntries:je-old-1','printOrders:job-old-1','journalEntries:source:inv-demo-missing','debtClearings:clr-1']);
const client={async query(query,args){
 assert.match(query,/sync_retired_legacy_records/);
 return {rows:retiredIds.has(args[1]+':'+args[2])||retiredIds.has(args[1]+':'+args[3])?[{exists:1}]:[]};
}};

test('old printing journal sources cannot be recreated with new IDs',async()=>{
 for(const referenceType of ['print_order','print_order_void_reversal']){
  await assert.rejects(()=>check(client,'lobnan_main',{
   entity:'journalEntries',id:'newly-recreated',value:{referenceType}
  }),/RETIRED_FAKE_PRINT_JOURNAL_FORBIDDEN/);
 }
});
test('original and void journal IDs cannot be resurrected under another source',async()=>{
 await assert.rejects(()=>check(client,'lobnan_main',{
  entity:'journalEntries',id:'je-old-1',value:{referenceType:'manual'}
 }),/RETIRED_LEGACY_PRINT_RECORD_CANNOT_RESURRECT/);
});
test('retired print-order records cannot be revived by offline devices',async()=>{
 await assert.rejects(()=>check(client,'lobnan_main',{
  entity:'printOrders',id:'job-old-1',value:{id:'job-old-1'}
 }),/RETIRED_LEGACY_PRINT_RECORD_CANNOT_RESURRECT/);
});
test('new valid nonfinancial print orders and invoice journals remain available',async()=>{
 await assert.doesNotReject(()=>check(client,'lobnan_main',{
  entity:'printOrders',id:'job-mini-new-1',value:{id:'job-mini-new-1'}
 }));
 await assert.doesNotReject(()=>check(client,'lobnan_main',{
  entity:'journalEntries',id:'je-sales-new',value:{referenceType:'pos_invoice'}
 }));
 await assert.doesNotReject(()=>check(client,'lobnan_main',{
  entity:'invoices',id:'inv-new',value:{}
 }));
});

test('new fake journal IDs cannot resurrect a retired sale source',async()=>{
 await assert.rejects(()=>check(client,'lobnan_main',{
  entity:'journalEntries',id:'new-random-journal',value:{referenceType:'pos_invoice',referenceId:'inv-demo-missing'}
 }),/RETIRED_LEGACY_PRINT_RECORD_CANNOT_RESURRECT/);
});
test('retired experimental clearing cannot reappear but new genuine debt clearing stays available',async()=>{
 await assert.rejects(()=>check(client,'lobnan_main',{
  entity:'debtClearings',id:'clr-1',value:{id:'clr-1',clearingNumber:'CLR-2026-999'}
 }),/RETIRED_LEGACY_PRINT_RECORD_CANNOT_RESURRECT/);
 await assert.doesNotReject(()=>check(client,'lobnan_main',{
  entity:'debtClearings',id:'clr-new-authorized',value:{id:'clr-new-authorized',clearingNumber:'CLR-2026-002'}
 }));
});

test('old fictional clearing number cannot be reused under a fresh document ID',async()=>{
 await assert.rejects(()=>check(client,'lobnan_main',{
  entity:'debtClearings',id:'clr-fake-new',value:{id:'clr-fake-new',clearingNumber:'CLR-2026-001'}
 }),/RETIRED_FAKE_CLEARING_NUMBER_RESERVED/);
});
test('legacy frontend never seeds or reloads the fake clearing or independently claims its number',()=>{
 const src=readFileSync(new URL('../../src/context/AccountingContext.tsx',import.meta.url),'utf8');
 assert.doesNotMatch(src,/entry-clr-sample-1/);
 assert.doesNotMatch(src,/customerId: 'p-cust-1'/);
 assert.ok(src.includes("const clean = stored.filter(record => record.id !== 'clr-1');"));
 assert.match(src,/const addDebtClearing =/);
 assert.match(src,/يجب اعتماد المقاصة من شاشة المقاصة المتصلة بالخادم/);
 assert.doesNotMatch(src,/lastClearingSequence \+ 1/);
 assert.doesNotMatch(src,/currentYear === 2026/);
});

test('only central atomic transfer can use the retired serial on a new genuine ID',async()=>{
 const id='clr-transfer-new-123456';const change={entity:'debtClearings',id,value:{id,clearingNumber:'CLR-2026-001',transferVersion:2}};
 await assert.rejects(()=>check(client,'lobnan_main',change),/RESERVED/);
 await assert.rejects(()=>check(client,'lobnan_main',change,'different-id'),/RESERVED/);
 await assert.doesNotReject(()=>check(client,'lobnan_main',change,id));
 const journal={entity:'journalEntries',id:'entry-'+id,value:{entryNumber:'JV-CLR-2026-001',referenceId:id,accountTransferVersion:2}};
 await assert.rejects(()=>check(client,'lobnan_main',journal),/RESERVED/);
 await assert.doesNotReject(()=>check(client,'lobnan_main',journal,id));
 await assert.rejects(()=>check(client,'lobnan_main',{entity:'debtClearings',id:'clr-1',value:{id:'clr-1',clearingNumber:'CLR-2026-001',transferVersion:2}},'clr-1'),/RESERVED|CANNOT_RESURRECT/);
});
