import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const src=(file:string)=>readFileSync(new URL('../'+file,import.meta.url),'utf8');

test('ledger readiness is one on-demand admin-only small count request, never a bootstrap',()=>{
 const transport=src('src/sync-next/httpTransport.ts');
 const i=transport.indexOf('async fetchManualJournalLedgerReadiness()');
 const j=transport.indexOf('async fetchAuthoritativeBootstrap()',i);
 assert.ok(i>0&&j>i);
 const part=transport.slice(i,j);
 assert.match(part,/admin\/manual-journal-ledger-readiness/);
 assert.doesNotMatch(part,/fetchAuthoritativeBootstrap|push\(|retryCommand\(/);
 const repo=src('src/sync-next/repository.ts');
 const a=repo.indexOf('async inspectPostgresManualJournalLedgerReadinessReadOnly()');
 const b=repo.indexOf('async inspectPendingAgainstServer()',a);
 assert.ok(a>0&&b>a);
 const readOnly=repo.slice(a,b);
 assert.match(readOnly,/await remote\.fetchManualJournalLedgerReadiness\(\)/);
 assert.doesNotMatch(readOnly,/local\.pending\(|commit\(|enqueue\(|tombstone\(|requestSync\(/);
});

test('accounting UI runs audit on click only, preserves manual posting path',()=>{
 const ui=src('src/components/AccountingView.tsx');
 assert.match(ui,/onClick=\{inspectManualLedger\}/);
 assert.match(ui,/await unifiedRepository\.inspectPostgresManualJournalLedgerReadinessReadOnly\(\)/);
 assert.match(ui,/مطابقة أستاذ PostgreSQL \(قراءة فقط\)/);
 assert.match(ui,/ledgerBaselinesMatch/);
 assert.doesNotMatch(ui,/manualJournalPosting|fetchAuthoritativeBootstrap/);
 assert.match(ui,/const handleSubmitEntry = \(e: React\.FormEvent\) => \{/);
});

test('response contract only publishes aggregate counts; production approval remains false',()=>{
 const model=src('src/sync-next/manualJournalLedgerReadiness.ts');
 const validator=src('local-server/manual-journal-ledger-readiness.mjs');
 assert.match(model,/readyForProduction:false/);
 assert.match(validator,/readyForProduction:false/);
 assert.match(validator,/BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY/);
 assert.match(validator,/record_id,value FROM sync_records/);
 assert.doesNotMatch(validator,/UPDATE sync_records|DELETE FROM sync_records|INSERT INTO sync_records/);
 assert.match(validator,/noFinancialRecordPayloadReturned:true/);
});
