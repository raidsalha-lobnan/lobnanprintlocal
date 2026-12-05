import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const home=readFileSync(new URL('../src/components/HomeScreenView.tsx',import.meta.url),'utf8');
const app=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
const reports=readFileSync(new URL('../src/components/ReportsView.tsx',import.meta.url),'utf8');

test('customer and supplier statement shortcuts open their real report routes',()=>{
  assert.match(home,/const handleOpenCustomerStatement = \(\) => \{\s*setActiveTab\('report_customer_statement'\);\s*\}/);
  assert.match(home,/const handleOpenSupplierStatement = \(\) => \{\s*setActiveTab\('report_supplier_statement'\);\s*\}/);
  assert.doesNotMatch(home,/setActiveTab\('(customers|suppliers)'\)/);
  assert.match(app,/case 'report_customer_statement':\s*return <ReportsView initialReport="customer_statement"\s*\/>;/);
  assert.match(app,/case 'report_supplier_statement':\s*return <ReportsView initialReport="supplier_statement"\s*\/>;/);
  assert.match(reports,/useState<ReportType>\(initialReport \|\| 'customer_statement'\)/);
});

test('report shortcuts preserve their saved keys and target the same onClick handlers',()=>{
  assert.match(home,/id: 'customer_statement',[\s\S]*?onClick: \(h\) => h\.openCustomerStatement\(\)/);
  assert.match(home,/id: 'supplier_statement',[\s\S]*?onClick: \(h\) => h\.openSupplierStatement\(\)/);
  assert.match(home,/settings\.homeShortcuts/);
});

test('statement shortcut visibility follows the reports permission required by App',()=>{
  assert.match(app,/case 'report_customer_statement':[\s\S]*?case 'report_supplier_statement':[\s\S]*?return hasPermission\('view_reports'\)/);
  assert.match(home,/case 'customer_statement':\s*case 'supplier_statement':\s*return hasPermission\('view_reports'\);/);
});
