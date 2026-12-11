import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {HOME_SHORTCUTS,mayOpenHomeShortcut} from '../src/utils/homeShortcutCatalog';

const home=readFileSync(new URL('../src/components/HomeScreenView.tsx',import.meta.url),'utf8');
const app=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
const reports=readFileSync(new URL('../src/components/ReportsView.tsx',import.meta.url),'utf8');

test('customer and supplier statements target the real reports, not party directories',()=>{
  const customer=HOME_SHORTCUTS.find(s=>s.id==='customer_statement');
  const supplier=HOME_SHORTCUTS.find(s=>s.id==='supplier_statement');
  assert.equal(customer?.route,'report_customer_statement');
  assert.equal(supplier?.route,'report_supplier_statement');
  assert.equal(customer?.voucher,null);
  assert.equal(supplier?.voucher,null);
  assert.match(home,/if\(shortcut\.route\)setActiveTab\(shortcut\.route\)/);
  assert.match(app,/case 'report_customer_statement':\s*return <ReportsView initialReport="customer_statement"\s*\/>;/);
  assert.match(app,/case 'report_supplier_statement':\s*return <ReportsView initialReport="supplier_statement"\s*\/>;/);
  assert.match(reports,/useState<ReportType>\(initialReport \|\| 'customer_statement'\)/);
});

test('saved statement identifiers and reporting permission are preserved',()=>{
  for(const id of ['customer_statement','supplier_statement'] as const){
    const shortcut=HOME_SHORTCUTS.find(s=>s.id===id);
    assert.ok(shortcut);
    assert.equal(mayOpenHomeShortcut(shortcut,perm=>perm==='view_reports'),true);
    assert.equal(mayOpenHomeShortcut(shortcut,()=>false),false);
  }
  assert.match(home,/resolveHomeShortcutIds\(settings\.homeShortcuts\)/);
  assert.match(app,/case 'report_customer_statement':[\s\S]*?case 'report_supplier_statement':[\s\S]*?return hasPermission\('view_reports'\)/);
});
