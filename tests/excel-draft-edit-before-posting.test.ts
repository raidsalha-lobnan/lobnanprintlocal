import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const view=readFileSync(new URL('../src/components/ExcelOneDriveDraftsView.tsx',import.meta.url),'utf8');
const pos=readFileSync(new URL('../src/components/PosView.tsx',import.meta.url),'utf8');
const start=view.indexOf('  const handleApproveDraft = async (');
const until=view.indexOf('  // Keyboard shortcut listener for Ctrl+Enter',start);
const direct=view.slice(start,until);

test('cashier edit requests an unposted sale with original source draft and no accounting action',()=>{
  const open=view.slice(view.indexOf('  const handleEditDraftInCashier='),start);
  assert.match(open,/requestCashier\(\{/);
  assert.match(open,/excelDraft:current/);
  assert.match(open,/excelDraftIndex:/);
  assert.doesNotMatch(open,/postPosSaleOnline|createPosSale|saveDraftSnapshot|recordCreatedOneDriveInvoice/);
  assert.match(pos,/if\(request.excelDraft\)\{/);
  assert.match(pos,/setEditingPosInvoiceId\(null\)/);
  assert.match(pos,/setInvoiceSeqNumber\(''\)/);
  assert.match(pos,/openExcelDraftInCashier\(request\.excelDraft,/);
  assert.match(pos,/excelDraftToCashierLines\(draft,inventory,/);
});

test('each draft has exactly two visible invoice actions and no extra picker',()=>{
  assert.equal((view.match(/<span>تعديل في الكاشير<\/span>/g)||[]).length,1);
  assert.equal((view.match(/<span>اعتماد مباشر<\/span>/g)||[]).length,1);
  assert.doesNotMatch(view,/مراجعة وتعديل قبل الاعتماد ➔/);
  assert.doesNotMatch(view,/handleApproveDraft\(draft, false, true\)/);
  assert.doesNotMatch(view,/aria-label="اقتراحات مطابقة الزبون"/);
  assert.match(view,/onChangeCustomerName=\{name => \{/);
  assert.match(view,/resolveRegisteredNameInput\(name,matchingAccounts,true\)/);
});

test('direct approval still uses one atomic posting and durable source receipt',()=>{
  assert.ok(start>=0&&until>start);
  assert.match(direct,/const postingResult=await postPosSaleOnline\(/);
  assert.match(direct,/posDraftId: draft.id/);
  assert.doesNotMatch(direct,/createPosSale\(/);
  assert.match(direct,/await saveDraftSnapshot\(next,updatedLedger\)/);
  assert.match(direct,/recordCreatedOneDriveInvoice\(/);
});

test('POS save acknowledges Excel only after successful accounting posting and resumes sequence',()=>{
  const save=pos.slice(pos.indexOf('  const handleSaveInvoice = async ('),pos.indexOf('  // Direct Pay Cash'));
  const post=save.indexOf('postRes = await postPosSaleOnline(');
  const proof=save.indexOf('if (!postRes.success || !postRes.invoice)');
  const ack=save.indexOf('await acknowledgeExcelDraftCashierSale(');
  const nav=save.indexOf("await completeCashierDeparture('excel_drafts')");
  assert.ok(post>=0&&post<proof&&proof<ack&&ack<nav);
  assert.match(save,/if\(excelCashierOrigin\?\.committedInvoiceId\)/);
  assert.match(save,/posDraftId: draftIdRef.current/);
  assert.match(save,/openExcelDraftInCashier\(nextExcelDraft,nextExcelDraftIndex,nextExcelRemaining\)/);
  assert.match(pos,/تخطي والانتقال للمسودة التالية/);
  assert.match(pos,/handleClearInvoiceDirect\(true\)/);
});
