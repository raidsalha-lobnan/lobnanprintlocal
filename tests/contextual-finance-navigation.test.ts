import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=(path:string)=>readFileSync(new URL('../src/components/'+path,import.meta.url),'utf8');
const reports=read('ReportsView.tsx');
const nav=read('Navbar.tsx');
const mobile=read('MobileNavigationModal.tsx');
const home=read('MobileHomeScreen.tsx');
const cheques=read('ChequesView.tsx');
const clearing=read('DebtClearingView.tsx');
const customers=read('PartiesView.tsx');
const purchases=read('PurchasesView.tsx');
const employees=read('EmployeesView.tsx');
const expenses=read('ExpensesView.tsx');
const app=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');

test('all 15 existing reports remain selectable under exactly six visible category headings',()=>{
  const start=reports.indexOf('const reportsCategories: ReportCategory[] = [');
  const end=reports.indexOf('\n  ];',start);
  assert.ok(start>=0&&end>start);
  const definitions=reports.slice(start,end);
  const groups=[...definitions.matchAll(/group:\s*'([^']+)'/g)].map(x=>x[1]);
  assert.deepEqual(groups,[
    'الكشوفات التشغيلية المشتركة مع تلجرام',
    'تقارير العملاء والمبيعات',
    'تقارير الموردين والمشتريات',
    'سندات القبض والصرف',
    'الموظفون والخزائن',
    'القوائم الختامية والضريبية'
  ]);
  const reportsInGroups=[...definitions.matchAll(/\bid:\s*'([^']+)'\s+as const/g)].map(x=>x[1]);
  assert.deepEqual(new Set(reportsInGroups),new Set([
    'purchases_report','inventory_report','expenses_report',
    'customer_statement','customer_items','supplier_statement','supplier_items',
    'receipt_vouchers','payment_vouchers','employee_statement','payroll_sheets',
    'treasuries_movement','income','balance_sheet','vat'
  ]));
  assert.equal(reportsInGroups.length,15);
  assert.match(reports,/\]\.map\(category => \(/);
  assert.match(reports,/\{category\.group\}/);
  assert.match(reports,/category\.items\.map\(item => \{/);
  assert.match(reports,/onClick=\{\(\) => setActiveReport\(item\.id\)\}/);
  assert.match(reports,/aria-pressed=\{isSelected\}/);
  assert.doesNotMatch(reports,/flatMap\(cat => cat\.items\)/);
});

test('one primary finance menu has separate cheque lifecycle and ledger-only debt clearing',()=>{
  const a=nav.slice(nav.indexOf('const menuSections: TopMenuSection[] = ['),
   nav.indexOf('\n  ];',nav.indexOf('const menuSections: TopMenuSection[] = [')));
  const b=mobile.slice(mobile.indexOf('const mainSections: MainMenuSection[] = useMemo(() => ['),
   mobile.indexOf('\n  ], [users.length]);',mobile.indexOf('const mainSections: MainMenuSection[] = useMemo(() => [')));
  for(const text of [a,b]){
    for(const route of ['receipt_vouchers','payment_vouchers','cheques','debt_clearing']){
      assert.equal([...text.matchAll(new RegExp("id: '"+route+"'","g"))].length,1,route);
    }
    assert.match(text,/label: '5\. دفتر الشيكات والتظهير'/);
    assert.match(text,/label: '6\. المقاصة وتسوية الذمم'/);
  }
  assert.match(home,/id: 'cheques', label: 'دفتر الشيكات والتظهير'/);
  assert.match(cheques,/دفتر الشيكات والتظهير<\/h1>/);
  assert.match(cheques,/المقاصة البنكية هنا تخص الشيك فقط/);
  assert.match(clearing,/المقاصة وتسوية الذمم<\/strong>/);
  assert.match(clearing,/دون شيك أو حركة صندوق أو بنك/);
  assert.match(app,/case 'cheques':\s*return <ChequesView/);
  assert.match(app,/case 'debt_clearing':\s*return <DebtClearingView/);
});

test('contextual actions preserve the same financial posting paths without a second register',()=>{
  assert.match(customers,/openOfficialPartyFinance\(\{/);
  assert.match(customers,/openCustomerFinance\(party,'receipt',currentBalance\)/);
  assert.match(customers,/openCustomerFinance\(party,'payment',currentBalance\)/);
  assert.match(customers,/openCustomerFinance\(party,'clearing',currentBalance\)/);
  assert.doesNotMatch(customers,/createReceiptVoucherAtomic\(|createCounterpartyPaymentAtomic\(/);
  assert.match(purchases,/onPay=\{supplier => handleOpenVoucherModal\(supplier\)\}/);
  assert.match(purchases,/handleOpenVoucherModal\(supp, remaining\)/);
  assert.match(purchases,/سندات صرف الموردين المرتبطة/);
  assert.match(purchases,/hasPermission\('view_accounting'\) && \([\s\S]*?navigateTab\('payment_vouchers'\)/);
  assert.match(purchases,/ليست دفتر صرف آخر/);
  assert.match(employees,/handleOpenPay\(selectedEmployeeForDetail\)/);
  assert.match(employees,/setPayrollPreselectedEmployee\(emp\.id\)/);
  assert.match(expenses,/openAction\(exp,'settle'\)/);
  assert.match(expenses,/settleExpense\(action\.id/);
  assert.match(expenses,/دون تسجيل المصروف مرة أخرى/);
});

test('existing accounting document registers and customer/supplier report routes remain available',()=>{
  for(const id of ['receipt_vouchers','payment_vouchers','report_customer_statement','report_supplier_statement']){
    assert.match(app,new RegExp("case '"+id+"':"));
  }
  assert.match(app,/return <ReportsView initialReport="customer_statement"/);
  assert.match(app,/return <ReportsView initialReport="supplier_statement"/);
});
