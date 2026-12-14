import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const register=readFileSync(new URL('../src/components/InvoicesView.tsx',import.meta.url),'utf8');
const dialog=readFileSync(new URL('../src/components/InvoiceRevisionReviewModal.tsx',import.meta.url),'utf8');

test('Rejected invoice messages are opened in a proper responsive dialog instead of clipped in the register',()=>{
  assert.match(register,/data-testid="sales-invoice-revision-notices"/);
  assert.match(register,/onClick=\{\(\)=>setSelectedRevisionId\(cmd\.id\)\}/);
  assert.match(register,/عرض التفاصيل في نافذة منبثقة/);
  assert.match(register,/selectedRevision&&\s*<InvoiceRevisionReviewModal/);
  assert.doesNotMatch(register,/<details key=\{cmd\.id\} className="rounded border border-amber-300/);
  assert.doesNotMatch(register,/<pre dir="ltr" className="max-h-48 overflow-auto">/);
});
test('Dialog is RTL, large, scrollable, readable and dismissible via close and Escape',()=>{
  assert.match(dialog,/role="dialog" aria-modal="true"/);
  assert.match(dialog,/aria-labelledby="invoice-revision-review-title"/);
  assert.match(dialog,/className="fixed inset-0 z-\[250\]/);
  assert.match(dialog,/max-h-\[94dvh\]/);
  assert.match(dialog,/data-testid="invoice-revision-review-scroll-content"/);
  assert.match(dialog,/overflow-y-auto overflow-x-hidden/);
  assert.match(dialog,/whitespace-pre-wrap break-words text-base leading-8/);
  assert.match(dialog,/dir="rtl"/);
  assert.match(dialog,/event\.key==='Escape'/);
  assert.match(dialog,/onClick=\{onClose\}/);
  assert.match(dialog,/onClose\(\)/);
});
test('Read-only diagnostic and full local recovery data are preserved inside the dialog',()=>{
  assert.match(dialog,/<InvoiceRevisionAuditQuickCheck invoiceId=\{change\.id\}/);
  assert.match(dialog,/data-testid="invoice-revision-local-json"/);
  assert.match(dialog,/JSON\.stringify\(change\.value,null,2\)/);
  assert.match(dialog,/server\?\.value&&server\.version>change\.expectedVersion/);
  assert.match(dialog,/onResolveRevision\(cmd,server\.version,false\)/);
  assert.match(dialog,/onResolveRevision\(cmd,server\.version,true\)/);
  assert.match(dialog,/لا يغيّر الفاتورة أو قيودها أو طابور المزامنة/);
});
test('New rejection transitions open automatically once without re-opening on refresh or silently retrying',()=>{
  assert.match(register,/const justRejected=previousStatuses&&review\.find/);
  assert.match(register,/previousStatuses\.has\(item\.id\)/);
  assert.match(register,/previousStatuses\.get\(item\.id\)!=='rejected'/);
  assert.match(register,/if\(justRejected\)setSelectedRevisionId\(justRejected\.id\)/);
  assert.match(register,/onClose=\{\(\)=>setSelectedRevisionId\(null\)\}/);
  assert.doesNotMatch(dialog,/retryRejectedInvoiceRevision|resolveReviewedRevision\(cmd\.id,.*true\)/);
});
