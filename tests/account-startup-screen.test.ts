import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {readFileSync} from 'node:fs';
import {AccountStartupScreen,accountStartupErrorCode} from '../src/components/AccountStartupScreen';
test('account startup screen reports actual local phases and a safe diagnostic code, not a sync error',()=>{
 const render=(phase:'local-cache'|'initial-download'|'projection',error:string|null=null)=>renderToStaticMarkup(React.createElement(AccountStartupScreen,{phase,error,onRetry(){},onLogout(){}}));
 assert.match(render('local-cache'),/فتح البيانات المحلية/);
 assert.match(render('projection'),/المزامنة تتم بعد فتح البرنامج/);
 assert.match(render('initial-download'),/يلزم الاتصال بالسيرفر لهذه الخطوة فقط/);
 const code=accountStartupErrorCode(new Error("Error invoking remote method 'lobnan:read-store-manifest': Error: DESKTOP_SQLITE_PENDING_OUTBOX_RECONCILIATION_REQUIRED"));
 assert.equal(code,'DESKTOP_SQLITE_PENDING_OUTBOX_RECONCILIATION_REQUIRED');
 assert.match(render('local-cache',code),/إعادة المحاولة/);
 assert.match(render('local-cache',code),/بقيت العمليات محفوظة/);
 assert.equal(accountStartupErrorCode(new Error('https://private.example secret-token')), 'ACCOUNT_STARTUP_RETRY');
});
test('initial secure projection uses no legacy employees and starts network verification only after local view readiness',()=>{
 const s=readFileSync(new URL('../src/context/AccountingContext.tsx',import.meta.url),'utf8');
 assert.match(s,/if\(secureLoginEnabled\(\)\)return \[\];\s*return safeLoadArray\(`\$\{STORAGE_KEY\}_employees/);
 assert.match(s,/secureLoginEnabled\(\)&&!canonicalProjectionReadyRef.current\s*\? \{employees:grouped.employees as Employee\[\]\}/);
 assert.match(s,/deferBackgroundWork:secureLoginEnabled\(\)/);
 assert.ok(s.indexOf('setLocalProjectionReady(true)')<s.indexOf('layer.startBackgroundWork()'));
 assert.match(s,/!localProjectionReady\|\|!roles.some/);
 assert.match(s,/<AccountStartupScreen phase=\{startupPhase\} error=\{startupError\}/);
});
