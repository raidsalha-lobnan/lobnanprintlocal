import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source=(p:string)=>readFileSync(new URL(p,import.meta.url),'utf8');

test('customer, supplier and employee show item and photo controls',()=>{
  const report=source('../src/components/ReportsView.tsx');
  const modal=source('../src/components/AccountStatementModal.tsx');
  assert.ok(report.includes("activeReport === 'employee_statement' && ("));
  assert.ok(report.includes("kind:'employee',showItemDetails:showStatementItemDetails,showImages:showStatementImageThumbnails"));
  assert.ok(report.includes('showImageThumbnailsInStatement={showStatementImageThumbnails}'));
  assert.ok(modal.includes("showImages:showImageThumbnailsInStatement"));
  assert.ok(modal.includes('showImageThumbnailsInStatement={showImageThumbnailsInStatement}'));
  assert.ok(report.includes("activeReport === 'customer_statement' && ("));
  assert.ok(report.includes("activeReport === 'supplier_statement' && ("));
});

test('employee images work independently of details and use shared photo loader',()=>{
  const employee=source('../src/components/UnifiedEmployeeStatementDocument.tsx');
  assert.ok(employee.includes('showItemDetails || (showImageThumbnailsInStatement && statementPhotoSources(row.items)'));
  assert.ok(employee.includes('data-statement-invoice-photos'));
  assert.ok(employee.includes('<StatementPrintPhoto'));
  assert.ok(employee.includes('setPreviewModalImage?.'));
});
