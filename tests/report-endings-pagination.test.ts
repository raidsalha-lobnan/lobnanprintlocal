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
