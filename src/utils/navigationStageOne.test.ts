import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=(name:string)=>readFileSync(new URL('../components/'+name,import.meta.url),'utf8');
const desktop=read('Navbar.tsx'),mobile=read('MobileNavigationModal.tsx');
const mobileHome=read('MobileHomeScreen.tsx');
const app=readFileSync(new URL('../App.tsx',import.meta.url),'utf8');

const desktopMenu=desktop.slice(desktop.indexOf('const menuSections: TopMenuSection[] = ['),desktop.indexOf('\n  ];',desktop.indexOf('const menuSections: TopMenuSection[] = [')));
const mobileMenu=mobile.slice(mobile.indexOf('const mainSections: MainMenuSection[] = useMemo(() => ['),mobile.indexOf('\n  ], [users.length]);',mobile.indexOf('const mainSections: MainMenuSection[] = useMemo(() => [')));
const sections=[
  'control_panel_menu','sales_menu','purchases_expenses_menu','items_menu',
  'finance_accounting_menu','hr_menu','reports_menu','settings_menu'
];
const expected:Record<string,string[]>={
  control_panel_menu:['home','dashboard'],
  sales_menu:['pos','print_orders','parties','invoices','quotations','excel_drafts','daily_entry_sheet','sales_returns','special_invoice','tax_invoice_print'],
  purchases_expenses_menu:['purchases_suppliers','purchases_invoices','purchases_returns'],
  items_menu:['inventory','warehouses'],
  finance_accounting_menu:['treasuries','receipt_vouchers','payment_vouchers','expenses','cheques','debt_clearing','accounting'],
  hr_menu:['employees','employees_adjustments','employees_payroll'],
  reports_menu:['report_customer_statement','report_customer_items','report_supplier_statement','report_supplier_items','report_receipt_vouchers','report_payment_vouchers','report_employee_statement','report_payroll_sheets','report_treasuries_movement','reports'],
  settings_menu:['users_permissions','branches','settings_general','settings_currency','settings_telegram','settings_sql','sync_statement','audit_log','settings_backup','action_about']
};
const expectedDesktop={...expected,
 control_panel_menu:[...expected.control_panel_menu,'action_logout']
};

function groups(source:string):Record<string,string[]> {
  const found=[...source.matchAll(/\n      id: '([a-z_]+_menu)',/g)];
  return Object.fromEntries(found.map((match,index)=>{
    const section=source.slice(match.index,found[index+1]?.index||source.length);
    const options=[...section.matchAll(/\n        \{\s*\n?\s*id: '([^']+)'/g)].map(m=>m[1]);
    return [match[1],options];
  }));
}
function effectiveMobile(){
  const result=groups(mobileMenu);
  const staff='report_employee_statement';
  assert.ok(result.hr_menu.includes(staff));
  result.hr_menu=result.hr_menu.filter(id=>id!==staff);
  result.reports_menu.splice(6,0,staff);
  return result;
}
test('eight desktop sections and mobile sections contain every original option in the correct group',()=>{
  const a=groups(desktopMenu),b=effectiveMobile();
  assert.deepEqual(Object.keys(a),sections);
  assert.deepEqual(new Set(Object.keys(b)),new Set(sections));
  assert.match(mobile,/const order = \['control_panel_menu', 'sales_menu', 'purchases_expenses_menu', 'items_menu', 'finance_accounting_menu', 'hr_menu', 'reports_menu', 'settings_menu'\]/);
  assert.match(mobile,/\.\.\.section\.items\.slice\(0,6\), staffReport, \.\.\.section\.items\.slice\(6\)/);
  for(const section of sections){
    assert.deepEqual(a[section],expectedDesktop[section],'Desktop section: '+section);
    assert.deepEqual(b[section],expected[section],'Mobile section: '+section);
  }
  const aIds=Object.values(a).flat(),bIds=Object.values(b).flat();
  assert.equal(aIds.length,48);
  assert.equal(new Set(aIds).size,48);
  assert.equal(new Set(bIds).size,47);
});
test('Home logout action is handled locally, separate from screen routes',()=>{
 assert.match(desktop,/if \(itemId === 'action_logout'\)/);
 assert.match(desktop,/handleExitApp\(\)/);
 assert.doesNotMatch(app,/case 'action_logout':/);
});
test('every non-action item has its own actual App route, including settings currency and Telegram',()=>{
  const routes=new Set([...app.slice(app.indexOf('const renderContent =')).matchAll(/case '([^']+)':/g)].map(m=>m[1]));
  for(const id of Object.values(expected).flat()){
    if(id==='action_about')continue;
    assert.ok(routes.has(id),'Missing App route: '+id);
  }
  assert.match(app,/case 'settings_currency':\s*return <SettingsView initialTab="currency"/);
  assert.match(app,/case 'settings_telegram':\s*return <SettingsView initialTab="telegram"/);
});
test('mobile home keeps all 24 original links and renders them in coherent groups',()=>{
  const entries=[...mobileHome.matchAll(/\{ id: '([^']+)', label: '[^']+',[^\n]+?category: '([^']+)'/g)];
  const ids=entries.map(m=>m[1]);
  const original=[
    'pos','invoices','special_invoice','sales_returns','print_orders','parties',
    'purchases_suppliers','inventory','purchases_invoices','warehouses','treasuries',
    'receipt_vouchers','payment_vouchers','cheques','debt_clearing','accounting',
    'report_customer_statement','report_supplier_statement','report_treasuries_movement',
    'reports','employees','branches','users_permissions','settings_general'
  ];
  assert.deepEqual(new Set(ids),new Set(original));
  assert.deepEqual(new Set(entries.map(m=>m[2])),new Set([
    'sales','purchases','inventory','finance','hr','reports','settings'
  ]));
  assert.match(mobileHome,/orderedMenus\.map\(\(menu, index\)/);
  assert.match(mobileHome,/MOBILE_MENU_TITLES\[menu.category\]/);
});
test('navigation permissions and administrative protection are still active',()=>{
  assert.match(desktop,/const filterMenuItems/);
  assert.match(desktop,/case 'settings_currency'/);
  assert.match(desktop,/case 'settings_telegram'/);
  assert.match(mobile,/hasPermission\(item.perm as any\)/);
  assert.match(mobile,/adminOnly/);
  assert.match(app,/case 'settings_currency'/);
  assert.match(app,/case 'settings_telegram'/);
});
