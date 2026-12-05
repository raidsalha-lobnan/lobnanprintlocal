import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {StatementClosingTotalLine} from '../src/components/common/StatementClosingTotalLine';

const source=(p:string)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');

test('all statement totals render exactly one RTL line: words right, numbers at the far left',()=>{
  const html=renderToStaticMarkup(React.createElement(StatementClosingTotalLine,{
    words:'ثلاثة وثلاثون شيكل',amount:'33.00',currency:'₪'
  }));
  assert.match(html,/data-statement-closing-total/);
  assert.match(html,/dir="rtl"/);
  assert.match(html,/class="[^"]*flex[^"]*justify-between[^"]*whitespace-nowrap/);
  assert.equal((html.match(/الإجمالي كلمات:/g)||[]).length,1);
  assert.equal((html.match(/الإجمالي أرقام:/g)||[]).length,1);
  assert.ok(html.indexOf('الإجمالي كلمات:')<html.indexOf('الإجمالي أرقام:'));
  assert.match(html,/ثلاثة وثلاثون شيكل/);
  assert.match(html,/33\.00 ₪/);
  assert.match(html,/<bdi dir="ltr"/);
  const credit=renderToStaticMarkup(React.createElement(StatementClosingTotalLine,{
    words:'اثنا عشر شيكل',amount:'-12.50',currency:'₪'
  }));
  assert.match(credit,/-12\.50 ₪/,'negative balances must retain their sign when the old debit/credit label is removed');
});

test('customer supplier and employee reports reuse exactly the same single-line total',()=>{
  const party=source('src/components/UnifiedPartyStatementDocument.tsx');
  const employee=source('src/components/UnifiedEmployeeStatementDocument.tsx');
  assert.equal((party.match(/<StatementClosingTotalLine\b/g)||[]).length,1);
  assert.equal((employee.match(/<StatementClosingTotalLine\b/g)||[]).length,1);
  assert.match(party,/words=\{partyTafqeet\}/);
  assert.match(party,/amount=\{partyStatement\.closingBalance\.toFixed\(2\)\}/);
  assert.match(employee,/words=\{tafqeet\(Math\.abs\(statement\.closingBalance\)/);
  assert.match(employee,/amount=\{number\(statement\.closingBalance\)\}/);
  for(const s of [party,employee]){
    assert.doesNotMatch(s,/الكشف بحسب آخر نسخة معتمدة للمستندات/);
    assert.doesNotMatch(s,/المبلغ كتابة وتفقيطاً/);
    assert.match(s,/<PrintHeader className="!mb-0 print:!mb-0"/);
    assert.match(s,/statement-document-heading flex w-full items-center justify-between/);
    assert.match(s,/border-b border-slate-900 pb-0\.5/);
    assert.match(s,/الفترة من <bdi dir="ltr"/);
  }
});

test('customer report shows main/sub name on the right and date range on the left',()=>{
  const party=source('src/components/UnifiedPartyStatementDocument.tsx');
  const reports=source('src/components/ReportsView.tsx');
  const modal=source('src/components/AccountStatementModal.tsx');
  assert.match(party,/text-right text-\[13px\]/);
  assert.match(party,/text-left text-\[11px\]/);
  assert.match(party,/dir="rtl" className="statement-document-heading/);
  assert.match(party,/clientDisplayName/);
  assert.match(reports,/customerStatementData\.party\?\.name \|\| 'غير محدد'\}\s*\/ \$\{selectedSubCustObj\.name\}/);
  assert.match(reports,/supplierStatementData\.party\?\.name \|\| 'غير محدد'\}\s*\/ \$\{selectedSubSuppObj\.name\}/);
  assert.match(modal,/parentParty\.name\} \/ \$\{currentParty\.name\}/);
});
