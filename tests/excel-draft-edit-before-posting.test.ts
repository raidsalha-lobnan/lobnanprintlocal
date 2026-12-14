import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const view=readFileSync(new URL('../src/components/ExcelOneDriveDraftsView.tsx',import.meta.url),'utf8');
const from=view.indexOf('  const handleApproveDraft = async (');
const until=view.indexOf('  // Approve all selected drafts',from);
const approve=view.slice(from,until);

test('review-and-edit always opens the existing imported draft without posting an invoice',()=>{
 assert.ok(from>0&&until>from);
 const gate=approve.indexOf('if(openInPos){');
 const saving=approve.indexOf('postingDraftsRef.current.add(draft.id)');
 const actualPost=approve.indexOf('const postingResult=await postPosSaleOnline(');
 const deleteDraft=approve.indexOf('const next=currentDraftsRef.current.filter(');
 assert.ok(gate>=0&&gate<saving&&saving<actualPost&&actualPost<deleteDraft,
   'must enter review before any sale, stock mutation or draft deletion');
 const branch=approve.slice(gate,saving);
 assert.match(branch,/setActiveDraftIndex\(draftIndex\)/);
 assert.match(branch,/setViewMode\('dedicated_invoice'\)/);
 assert.match(branch,/return null;/);
 assert.doesNotMatch(branch,/postPosSaleOnline|createPosSale|markDailyEntryRowsApproved|saveDraftSnapshot|setEditingPosInvoiceId/);
});

test('all three approve-and-edit buttons are explicitly labeled pre-posting review',()=>{
 assert.equal((view.match(/onClick=\{\(\) => handleApproveDraft\((?:currentDraft|draft), (?:true|false), true\)\}/g)||[]).length,3);
 assert.equal((view.match(/مراجعة وتعديل قبل الاعتماد ➔/g)||[]).length,3);
 assert.doesNotMatch(view,/<span>اعتماد وتعديل (?:في )?الكاشير/);
});

test('posting is a different explicit action with a visible warning and original draft is preserved during review',()=>{
 assert.match(view,/عملية بيع رسمية عند الضغط على «اعتماد وحفظ» فقط/);
 assert.match(view,/لم تُنشأ فاتورة ولم يتغيّر المخزون أو رصيد العميل/);
 assert.match(view,/onClick=\{\(\) => handleApproveDraft\(currentDraft, true, false\)\}/);
 assert.match(approve,/const postingResult=await postPosSaleOnline\(/);
 assert.match(approve,/posDraftId: draft.id/);
 assert.doesNotMatch(approve,/createPosSale\(/);
 assert.match(approve,/await saveDraftSnapshot\(next,updatedLedger\)/);
 assert.match(approve,/recordCreatedOneDriveInvoice\(/);
});
