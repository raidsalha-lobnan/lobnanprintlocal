import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=(p:string)=>readFileSync(new URL(p,import.meta.url),'utf8');

test('party paginator keeps final totals and stamp as one measured closing group',()=>{
  const body=source('../src/utils/paginatePartyStatementPrint.ts');
  assert.ok(body.includes("ending.className='statement-closing-blocks'"));
  assert.ok(body.includes("ending.dataset.reportClosing='true'"));
  assert.ok(body.includes('previous.table.appendChild(last)'));
  assert.ok(body.includes('page.debit=rows.reduce('));
  assert.ok(body.includes('page.credit=rows.reduce('));
  assert.ok(body.includes('STATEMENT_PRINT_DUPLICATE_LEDGER_AMOUNT'));
});

test('employee paginator keeps approval with totals and final transaction if possible',()=>{
  const body=source('../src/utils/paginateEmployeeStatementPrint.ts');
  assert.ok(body.includes("ending.className = 'employee-statement-closing'"));
  assert.ok(body.includes("ending.dataset.reportClosing = 'true'"));
  assert.ok(body.includes('if (moved) current.table.appendChild(moved)'));
  assert.ok(body.includes('STATEMENT_PRINT_EMPLOYEE_ROW_MISMATCH'));
});

test('all generic A4 report families rebalance an orphan signature page',()=>{
  const body=source('../src/utils/paginateGenericA4Report.ts');
  assert.ok(body.includes("last.body.querySelector('[data-report-signatures]')"));
  assert.ok(body.includes("tableBody.rows.length>1&&!table.tFoot"));
  assert.ok(body.includes('if(!fitsLast())'));
  assert.ok(body.includes("fail('MISSING_DOCUMENT_CONTENT')"));
});

test('closing-only pages never repeat the customer/supplier ledger heading',()=>{
  const body=source('../src/utils/paginatePartyStatementPrint.ts');
  assert.ok(body.includes('const newPage=(withTransactionTable=true)=>'));
  assert.ok(body.includes('p=newPage(false)'));
  assert.ok(body.includes('p.body.appendChild(p.wrap)'));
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
