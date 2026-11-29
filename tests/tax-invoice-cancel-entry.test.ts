import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../src/components/TaxInvoicePrintView.tsx',import.meta.url),'utf8');
test('cancel clears unsaved entry without allocating a number or mutating shared storage',()=>{
 const cancel=s.slice(s.indexOf('const cancelEntry='),s.indexOf('const reset=async'));
 assert.match(cancel,/const currentSerial=serial;\s*clearForm\(currentSerial\)/);
 assert.doesNotMatch(cancel,/await |queueTaxSave|refreshArchive|flushTaxPending|setNextSerial|deleteTax/);
 assert.match(cancel,/!pendingReady\|\|pending\|\|archiveBusy\|\|stampUploading\|\|archiveLock.current/);
 assert.match(cancel,/loadData\(JSON.parse\(saved.fingerprint\) as TaxPrintData\)/);
 assert.match(s,/onClick=\{cancelEntry\}[^>]*>إلغاء<\/button>/);
 const clear=s.slice(s.indexOf('const clearForm='),s.indexOf('const cancelEntry='));
 assert.match(clear,/setSerial\(next\)/);
 for(const field of ['Customer','Address','Note','Words'])assert.ok(clear.includes("set"+field+"('')"));
 assert.match(clear,/setVat\('0'\)/);
 assert.match(clear,/setLines\(\[blank\(\)\]\)/);
 assert.match(clear,/setDate\(today\)/);
 assert.match(clear,/setApplyStamp\(null\)/);
});
