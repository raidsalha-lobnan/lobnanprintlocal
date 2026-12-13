import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('quota error recovery prompts before removing only Workbox app shell assets',()=>{
 const s=readFileSync(new URL('../src/components/ErrorBoundary.tsx',import.meta.url),'utf8');
 assert.match(s,/inspectAppCloseSafety\(\)/);
 assert.match(s,/if\(!status\.mayClose\)/);
 assert.match(s,/if\(!window\.confirm\(/);
 assert.match(s,/workbox-\(\?:precache\|runtime\)/);
 assert.match(s,/reg\.unregister\(\)/);
 assert.doesNotMatch(s,/localStorage\.clear\(\)|indexedDB\.deleteDatabase\(|localStorage\.removeItem\(/);
});
test('new Excel screen identifies its actual browser or native durable backend',()=>{
 const s=readFileSync(new URL('../src/components/ExcelOneDriveDraftsView.tsx',import.meta.url),'utf8');
 assert.match(s,/createExcelDraftRepository/);
 assert.match(s,/vaultKind==='desktop'/);
 assert.match(s,/IndexedDB داخل المتصفح/);
 assert.match(s,/vaultRevision\.current/);
 assert.match(s,/EXCEL_LEGACY_DRAFTS_RECOVERY_REQUIRED/);
 assert.match(s,/EXCEL_LEGACY_RECEIPT_RECOVERY_REQUIRED/);
});
