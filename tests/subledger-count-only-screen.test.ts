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
