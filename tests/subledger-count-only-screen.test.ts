import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=(path:string)=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('subsidiary counts require one explicit click and an admin-only GET, never sync bootstrap',()=>{
 const ui=read('src/components/AccountingView.tsx');
 assert.match(ui,/onClick=\{inspectSubledger\}/);
 assert.match(ui,/await unifiedRepository\.inspectPostgresSubledgerCountsReadOnly\(\)/);
 assert.match(ui,/فحص ترابط الدفاتر الفرعية \(قراءة فقط\)/);
 const repository=read('src/sync-next/repository.ts');
 const a=repository.indexOf('async inspectPostgresSubledgerCountsReadOnly()');
 const b=repository.indexOf('async inspectPendingAgainstServer()',a);
 assert.ok(a>0&&b>a);
 const method=repository.slice(a,b);
 assert.match(method,/await remote\.fetchSubledgerAuditCounts\(\)/);
 assert.doesNotMatch(method,/pending\(|requestSync\(|commit\(|enqueue\(|tombstone\(|fetchAuthoritativeBootstrap/);
 const http=read('src/sync-next/httpTransport.ts');
 const i=http.indexOf('async fetchSubledgerAuditCounts()');
 const j=http.indexOf('async fetchAuthoritativeBootstrap()',i);
 assert.ok(i>0&&j>i);
 const req=http.slice(i,j);
 assert.match(req,/admin\/subledger-audit-counts/);
 assert.doesNotMatch(req,/push\(|fetchAuthoritativeBootstrap|retryCommand|method:'POST'/);
});

test('count-only report prevents unearned accounting cutover approval',()=>{
 const types=read('src/sync-next/subledgerAuditCounts.ts');
 const api=read('local-server/subledger-audit-counts.mjs');
 assert.match(types,/readyForProduction:false/);
 assert.match(types,/reconciledAllSubsidiaryBalances:false/);
 assert.match(api,/readyForProduction:false/);
 assert.match(api,/reconciledAllSubsidiaryBalances:false/);
 assert.match(api,/noFinancialRecordPayloadReturned:true/);
 assert.doesNotMatch(api,/return \{\.\.\.full|return \{\.\.\.report/);
 const server=read('local-server/server.mjs');
 assert.match(server,/req\.method==='GET'&&url\.pathname==='\/api\/v1\/admin\/subledger-audit-counts'/);
 assert.match(server,/await readSubledgerAuditCountsReadOnly\(pool,workspace\)/);
 const ui=read('src/components/AccountingView.tsx');
 assert.match(ui,/PR #198 غير معتمد للإنتاج/);
 assert.match(ui,/ليست شهادة مطابقة لكل رصيد أو حركة/);
});


test('subledger result shows only allowlisted finding types with translated descriptions',()=>{
 const ui=read('src/components/AccountingView.tsx');
 const types=read('src/sync-next/subledgerAuditCounts.ts');
 const server=read('local-server/subledger-audit-counts.mjs');
 assert.match(ui,/counts\.financialFindingTypes\.map/);
 assert.match(ui,/counts\.operationalFindingTypes\.map/);
 assert.match(ui,/describeSubledgerFindingKind\(kind\)/);
 assert.match(ui,/بدون أسماء أو مبالغ/);
 assert.match(types,/financialFindingTypes:Array<\{kind:string;count:number\}>/);
 assert.match(types,/operationalFindingTypes:Array<\{kind:string;count:number\}>/);
 assert.match(server,/approvedFinancialKinds=new Set/);
 assert.match(server,/approvedOperationalKinds=new Set/);
 assert.match(server,/OTHER_FINANCIAL_FINDING/);
 assert.match(server,/OTHER_OPERATIONAL_FINDING/);
 assert.doesNotMatch(server,/\\.\\.\\.chain\\.problems|\\.\\.\\.report\\.issues|return full/);
});


test('new audit screen fails closed on previous API payload without type arrays',()=>{
 const repo=read('src/sync-next/repository.ts');
 const ui=read('src/components/AccountingView.tsx');
 const i=repo.indexOf('async inspectPostgresSubledgerCountsReadOnly()');
 const j=repo.indexOf('async inspectPendingAgainstServer()',i);
 assert.ok(i>=0&&j>i);
 const section=repo.slice(i,j);
 assert.match(section,/Array\.isArray\(report\.counts\.financialFindingTypes\)/);
 assert.match(section,/Array\.isArray\(report\.counts\.operationalFindingTypes\)/);
 assert.match(section,/SUBLEDGER_AUDIT_API_UPDATE_REQUIRED/);
 assert.match(section,/Number\.isSafeInteger\(x\.count\)/);
 assert.match(section,/SUBLEDGER_AUDIT_INVALID_KIND_COUNTS/);
 assert.match(ui,/نسخة خدمة API لا تتضمن تصنيف الملاحظات الجديد/);
 assert.match(ui,/SUBLEDGER_AUDIT_API_UPDATE_REQUIRED/);
 assert.doesNotMatch(section,/requestSync\(|push\(|pending\(|enqueue\(|fetchAuthoritativeBootstrap/);
});

test('subledger preview indicates count of strictly proven reversals and requires compatible API',()=>{
 const ui=read('src/components/AccountingView.tsx');
 const model=read('src/sync-next/subledgerAuditCounts.ts');
 const repository=read('src/sync-next/repository.ts');
 const audit=read('local-server/operational-health-audit.mjs');
 assert.match(ui,/counts\.verifiedDeletedInvoices/);
 assert.match(ui,/counts\.unverifiedTombstoneRefs/);
 assert.match(ui,/counts\.unverifiedSoftDeletedRefs/);
 assert.match(ui,/counts\.noInvoiceRecordRefs/);
 assert.match(repository,/report\.counts\.unverifiedTombstoneRefs/);
 assert.match(model,/verifiedDeletedInvoices:number/);
 assert.match(repository,/Number\.isSafeInteger\(report\.counts\.verifiedDeletedInvoices\)/);
 assert.match(repository,/SUBLEDGER_AUDIT_API_UPDATE_REQUIRED/);
 assert.match(audit,/loadDeletedInvoiceAuditProof\(/);
 assert.match(audit,/verifiedDeletedInvoiceCount:verifiedDeletedInvoices\.length/);
 assert.match(audit,/BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY/);
});
