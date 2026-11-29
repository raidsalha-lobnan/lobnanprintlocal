import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const s=readFileSync(new URL('../src/components/TaxInvoicePrintView.tsx',import.meta.url),'utf8');
const c=readFileSync(new URL('../src/services/sharedTaxArchive.ts',import.meta.url),'utf8');
test('rejected tax request can be retired without touching central invoices',()=>{
 const close=s.slice(s.indexOf('const closeRejectedRequest='),s.indexOf('const downloadRejectedCopy='));
 assert.match(close,/pending.status!==\x27conflict\x27/);
 assert.match(close,/await refreshArchive\(\)/);
 assert.match(close,/snapshot\?\.online/);
 assert.match(close,/window.confirm\(description/);
 assert.match(close,/await archiveRejectedTaxPending\(rejected\)/);
 assert.match(close,/clearForm\(snapshot.next\)/);
 assert.doesNotMatch(close,/queueTaxSave|taxSave|flushTaxPending/);
 const archive=c.slice(c.indexOf('export async function archiveRejectedTaxPending'),c.indexOf('let flushing:'));
 assert.match(archive,/p.status!==\x27conflict\x27/);
 assert.match(archive,/old.status!==\x27conflict\x27/);
 assert.match(archive,/store.put\(old,\x27rejected:\x27\+old.requestId\);store.delete\(key\(p.actor\)\)/);
 assert.match(s,/إغلاق الطلب المتعارض<\/button>/);
 assert.match(s,/نسخة استرداد<\/button>/);
});
