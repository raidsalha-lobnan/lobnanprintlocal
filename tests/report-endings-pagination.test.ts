import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=(p:string)=>readFileSync(new URL(p,import.meta.url),'utf8');

test('party paginator keeps final totals and stamp as one measured closing group',()=>{
  const body=source('../src/utils/paginatePartyStatementPrint.ts');
  assert.ok(body.includes("ending.className='statement-closing-blocks'"));
  assert.ok(body.includes("ending.dataset.reportClosing='true'"));
  assert.ok(!body.includes('previous.table.appendChild(last)'));
  assert.ok(body.includes('page.debit=rows.reduce('));
  assert.ok(body.includes('page.credit=rows.reduce('));
  assert.ok(body.includes('STATEMENT_PRINT_DUPLICATE_LEDGER_AMOUNT'));
});

test('employee paginator keeps approval with totals without relocating transactions',()=>{
  const body=source('../src/utils/paginateEmployeeStatementPrint.ts');
  assert.ok(body.includes("ending.className = 'employee-statement-closing'"));
  assert.ok(body.includes("ending.dataset.reportClosing = 'true'"));
  assert.ok(!body.includes('current.table.appendChild(moved)'));
  assert.ok(body.includes('STATEMENT_PRINT_EMPLOYEE_ROW_MISMATCH'));
});

test('all generic A4 report families preserve accepted detail rows',()=>{
  const body=source('../src/utils/paginateGenericA4Report.ts');
  assert.ok(body.includes('Accepted detail rows stay'));
  assert.ok(!body.includes('tableBody.appendChild(moved)'));
  assert.ok(!body.includes('last.body.prepend(wrapper)'));
  assert.ok(body.includes("fail('MISSING_DOCUMENT_CONTENT')"));
});

test('closing-only pages never repeat the customer/supplier ledger heading',()=>{
  const body=source('../src/utils/paginatePartyStatementPrint.ts');
  assert.ok(body.includes('const newPage=(withTransactionTable=true)=>'));
  assert.ok(body.includes('p=newPage(false)'));
  assert.ok(body.includes('if(!hasTableRows)sheet.wrap.remove()'));
  assert.ok(body.includes('sheet.page.remove()'));
  const geometry=source('../scripts/verify-statement-invoice-part-pagination.mjs');
  assert.ok(geometry.includes("closing-only-no-phantom-header"));
  assert.ok(geometry.includes("PHANTOM_TABLE_HEADER_ON_EMPTY_PAGE"));
});

test('employee and generic A4 print modes suppress empty repeated table heads',()=>{
  const employee=source('../src/utils/paginateEmployeeStatementPrint.ts');
  const generic=source('../src/utils/paginateGenericA4Report.ts');
  assert.ok(employee.includes('const newPage = (withTransactionTable = true) =>'));
  assert.ok(employee.includes('current = newPage(false)'));
  assert.ok(employee.includes('sheet.table.tHead?.remove()'));
  assert.ok(employee.includes('pages.splice(i, 1)'));
  assert.ok(generic.includes('table.tHead?.remove()'));
  assert.ok(generic.includes('table.remove()'));
  assert.ok(generic.includes('pages.splice(i,1)'));
});

test('financial statements try compact closing then ledger padding, undoing both before a new sheet',()=>{
  const party=source('../src/utils/paginatePartyStatementPrint.ts');
  const employee=source('../src/utils/paginateEmployeeStatementPrint.ts');
  for(const [body,move] of [[party,'p=newPage(false)'],[employee,'current = newPage(false)']]){
    const closing=body.indexOf("classList.add('statement-compact-closing')");
    const rows=body.indexOf("classList.add('statement-compact-rows')",closing);
    const restore=body.indexOf("classList.remove('statement-compact-closing'",rows);
    const next=body.indexOf(move,restore);
    assert.ok(closing>=0&&closing<rows&&rows<restore&&restore<next);
  }
  const css=source('../src/index.css');
  assert.match(css,/--statement-footer-bottom:\s*max\(3mm, calc\(var\(--mb, 6mm\) - 3mm\)\)/);
  assert.match(css,/padding-bottom: calc\(var\(--statement-footer-bottom\) \+ 10mm\)/);
  const compactCss=css.slice(css.indexOf('.statement-compact-closing .statement-final-summary-wrap'));
  assert.doesNotMatch(compactCss,/font-size|scale\(|transform:|\.official-stamp/);
  const geometry=source('../scripts/verify-statement-closing-fit.mjs');
  for(const marker of ['CLOSING_SHOULD_MERGE_IN_LAST_PAGE','GENUINE_OVERFLOW_MUST_GET_NEW_PAGE','CONTENT_OVERLAPS_FOOTER','STAMP_SIZE_CHANGED','MISSING_OR_DUPLICATE_LEDGER_ROWS'])
    assert.ok(geometry.includes(marker));
});


test('already paginated statements remain idempotent even when the source table was replaced',()=>{
  const party=source('../src/utils/paginatePartyStatementPrint.ts');
  const employee=source('../src/utils/paginateEmployeeStatementPrint.ts');
  assert.ok(party.indexOf("root.dataset.statementPaginated==='true'")<party.indexOf("if(!table)return 0"));
  assert.ok(employee.indexOf("root.dataset.employeeStatementPaginated === 'true'")<employee.indexOf("if (!source) return 0"));
});
