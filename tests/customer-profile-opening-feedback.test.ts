import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parsePartyMoneyInput,describePartySaveFailure} from '../src/utils/partyProfileSaveFeedback';

test('opening balance and credit limit preserve correct two-decimal amounts',()=>{
  assert.equal(parsePartyMoneyInput('0','الرصيد'),0);
  assert.equal(parsePartyMoneyInput('1500.25','الرصيد'),1500.25);
  assert.equal(parsePartyMoneyInput('١٥٠٠٫٢٥','الرصيد'),1500.25);
  assert.equal(parsePartyMoneyInput('۱۲٫۳۰','الرصيد'),12.30);
  assert.equal(parsePartyMoneyInput('1500.2','الرصيد'),1500.20);
});

test('customer money form never silently saves empty or malformed input as 0',()=>{
  for(const bad of ['',' ','-1','12.345','1,500','1e3','Infinity','12abc','.50','999999999999999999999']){
    assert.throws(()=>parsePartyMoneyInput(bad,'الرصيد'),/الرصيد:/,bad);
  }
});

test('accounting rejection messages explain opening reconciliation, pending writes and authority',()=>{
  assert.match(describePartySaveFailure(Error('PARTY_OPENING_RECONCILE_FIRST')),/مطابقة وترحيل/);
  assert.match(describePartySaveFailure(Error('PARTY_OPENING_LEDGER_BASELINE_REVIEW')),/اختلافاً محاسبياً/);
  assert.match(describePartySaveFailure(Error('توجد عمليات محلية بانتظار المزامنة')),/عمليات محلية غير متزامنة/);
  assert.match(describePartySaveFailure(Error('PARTY_OPENING_ADMIN_REQUIRED')),/مدير النظام/);
  assert.match(describePartySaveFailure(Error('LOCAL_REPOSITORY_NOT_INITIALIZED')),/الحفظ المحلي/);
});

test('editing a customer hydrates previous credit limit and notes before saving',()=>{
  const src=readFileSync(new URL('../src/components/PartiesView.tsx',import.meta.url),'utf8');
  const open=src.slice(src.indexOf('const handleOpenEditModal = '),src.indexOf('// The same full Add/Edit customer form'));
  const save=src.slice(src.indexOf('const handleSaveParty = '),src.indexOf('const handleDeleteParty',src.indexOf('const handleSaveParty = ')));
  assert.match(open,/setCreditLimit\(String\(party\.creditLimit \?\? 0\)\)/);
  assert.match(open,/setNotes\(party\.notes \|\| ''\)/);
  assert.match(open,/setOpeningBalance\(String\(manualOpeningBal\)\)/);
  assert.match(save,/confirmedCreditLimit=parsePartyMoneyInput\(creditLimit/);
  assert.match(save,/confirmedOpeningBalance=parsePartyMoneyInput\(openingBalance/);
  assert.match(save,/creditLimit: confirmedCreditLimit/);
  assert.match(save,/openingBalance: confirmedOpeningBalance/);
  assert.match(save,/await savePartyProfile\(editingPartyId/);
  assert.match(save,/if\(!saved\)\{/);
  assert.match(save,/text: describePartySaveFailure\(err\)/);
});

test('errors appear inside customer modal, input keeps in-progress decimal, save stays atomic',()=>{
  const src=readFileSync(new URL('../src/components/PartiesView.tsx',import.meta.url),'utf8');
  assert.match(src,/data-testid="party-save-error"/);
  assert.match(src,/role=\{toastMsg\.type==='error'\?'alert':'status'\} aria-live=\{toastMsg\.type==='error'\?'assertive':'polite'\}/);
  assert.match(src,/\{!showPartyModal && toastMsg && \(/);
  assert.match(src,/value=\{openingBalance\}\s+onChange=\{e => \{setOpeningBalance\(e.target.value\);setOpeningDiagnosis\(null\);\}\}/);
  assert.match(src,/value=\{creditLimit\}\s+onChange=\{e => setCreditLimit\(e.target.value\)\}/);
  assert.doesNotMatch(src,/openingBalance: Number\(openingBalance\) \|\| 0/);
  assert.doesNotMatch(src,/creditLimit: Number\(creditLimit\) \|\| 0/);
  const context=readFileSync(new URL('../src/context/AccountingContext.tsx',import.meta.url),'utf8');
  const handler=context.slice(context.indexOf("const savePartyProfile:"),context.indexOf("const correctPartyOpening=",context.indexOf("const savePartyProfile:")));
  assert.match(handler,/if\(before!==after\)/);
  assert.match(handler,/buildPartyOpeningPosting\(rows,request\)/);
  assert.match(handler,/await queueCanonicalChanges\(changes,commandId,undefined,expected\)/);
});
