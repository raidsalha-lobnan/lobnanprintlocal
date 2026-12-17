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
 assert.match(ui,/describeManualJournalLedgerReadiness\(manualLedgerReport\)/);
 // Audit and accounting posting may coexist in this staging branch.
 // Only the click handler for the read-only audit must be write-free.
 const start=ui.indexOf('  const inspectManualLedger=async()=>');
 const end=ui.indexOf('  const [showNewAccountModal',start);
 assert.ok(start>=0&&end>start);
 const audit=ui.slice(start,end);
 assert.match(audit,/await unifiedRepository\.inspectPostgresManualJournalLedgerReadinessReadOnly\(\)/);
 assert.doesNotMatch(audit,/manualJournalPosting|fetchAuthoritativeBootstrap|addJournalEntry\(|queueCatalogBundle\(|requestSync\(|\.put\(/);
 assert.match(ui,/const handleSubmitEntry/);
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

test('zero-eligible diagnostics distinguish empty data from protected accounts without financial payloads',async()=>{
 const {describeManualJournalLedgerReadiness}=await import('../src/sync-next/manualJournalLedgerReadiness');
 const counts={
   accountRecords:0,journalRecords:0,eligibleAccounts:0,verifiedEligibleAccounts:0,
   mismatchedEligibleAccounts:0,invalidBalanceAccounts:0,protectedAccounts:0,
   protectedMatchedJournalNet:0,protectedDifferentFromJournalNet:0,
   protectedWithoutJournalEvidence:0,protectedInvalidBalanceAccounts:0,
   protectedDuplicateCodeRecords:0,duplicateAccountCodes:0,invalidAccountRecords:0,
   malformedJournalEntries:0,
   unbalancedJournalEntries:0,orphanAccountCodes:0
 };
 const report={
   ok:true as const,readOnly:true as const,source:'PostgreSQL repeatable-read snapshot',
   counts,ledgerBaselinesMatch:false,readyForProduction:false as const,
   requiresAllDeviceLegacyQueueReview:true as const,requiresApprovedAccountingCutover:true as const,
   noFinancialRecordPayloadReturned:true as const
 };
 assert.match(describeManualJournalLedgerReadiness(report),/لم يعثر الفحص على أي سجل حسابات نشط/);
 assert.match(describeManualJournalLedgerReadiness({...report,counts:{...counts,accountRecords:5,protectedAccounts:5}}),/جميع سجلات الحسابات الموجودة نظامية أو محمية/);
 assert.match(describeManualJournalLedgerReadiness({...report,counts:{...counts,accountRecords:5,protectedAccounts:3,invalidAccountRecords:2}}),/لا توجد حسابات مؤهلة للمقارنة/);
 assert.match(describeManualJournalLedgerReadiness({...report,counts:{...counts,accountRecords:5,protectedAccounts:3,eligibleAccounts:2,verifiedEligibleAccounts:2},ledgerBaselinesMatch:true}),/الأرصدة المؤهلة التي أمكن تدقيقها متطابقة/);
 const ui=src('src/components/AccountingView.tsx');
 assert.match(ui,/manualLedgerReport\.counts\.accountRecords/);
 assert.match(ui,/manualLedgerReport\.counts\.journalRecords/);
 assert.match(ui,/manualLedgerReport\.counts\.protectedAccounts/);
 assert.match(ui,/manualLedgerReport\.counts\.invalidAccountRecords/);
 assert.match(ui,/describeManualJournalLedgerReadiness\(manualLedgerReport\)/);
});

test('protected GL snapshot preview remains aggregate, read-only and explicitly preliminary',()=>{
 const ui=src('src/components/AccountingView.tsx');
 const validator=src('local-server/manual-journal-ledger-readiness.mjs');
 const model=src('src/sync-next/manualJournalLedgerReadiness.ts');
 for(const key of ['protectedMatchedJournalNet','protectedDifferentFromJournalNet',
                   'protectedWithoutJournalEvidence','protectedInvalidBalanceAccounts',
                   'protectedDuplicateCodeRecords']){
   assert.match(ui,new RegExp('counts\\.'+key));
   assert.match(model,new RegExp(key+':number'));
   assert.match(validator,new RegExp(key));
 }
 assert.match(ui,/مقارنة أولية للحسابات المحمية/);
 assert.match(ui,/لا تثبت سلامة أرصدة العملاء أو الموردين أو الخزائن أو المخزون/);
 assert.match(validator,/readyForProduction:false/);
 assert.match(validator,/BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY/);
 assert.doesNotMatch(validator,/UPDATE sync_records|DELETE FROM sync_records|INSERT INTO sync_records/);
});
