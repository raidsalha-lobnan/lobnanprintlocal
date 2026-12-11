import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
 HOME_SHORTCUTS,ALL_HOME_SHORTCUT_IDS,DEFAULT_HOME_SHORTCUT_IDS,resolveHomeShortcutIds,
 toggleHomeShortcut,moveHomeShortcut,placeHomeShortcutBefore,mayOpenHomeShortcut
} from '../src/utils/homeShortcutCatalog';

const read=(path:string)=>readFileSync(new URL('../src/'+path,import.meta.url),'utf8');
const home=read('components/HomeScreenView.tsx');
const settings=read('components/SettingsView.tsx');
const app=read('App.tsx');
const purchases=read('components/PurchasesView.tsx');
const treasuries=read('components/TreasuriesView.tsx');
const permissions=(...keys:string[])=>(key:string)=>keys.includes(key);

test('professional 4x4 daily layout is well-defined and never reorders existing saved preferences',()=>{
 assert.equal(DEFAULT_HOME_SHORTCUT_IDS.length,16);
 assert.equal(new Set(DEFAULT_HOME_SHORTCUT_IDS).size,16);
 assert.equal(new Set(ALL_HOME_SHORTCUT_IDS).size,HOME_SHORTCUTS.length);
 assert.deepEqual(resolveHomeShortcutIds(undefined),DEFAULT_HOME_SHORTCUT_IDS);
 assert.deepEqual(resolveHomeShortcutIds(null),DEFAULT_HOME_SHORTCUT_IDS);
 assert.deepEqual(resolveHomeShortcutIds([]),[],'empty saved choices intentionally show no shortcuts');
 assert.deepEqual(resolveHomeShortcutIds(['supplier_statement','pos','supplier_statement','old-unknown-id']),
  ['supplier_statement','pos']);
 assert.deepEqual(DEFAULT_HOME_SHORTCUT_IDS.slice(0,4),
  ['pos','new_invoice','new_print_order','print_orders']);
 assert.ok(!DEFAULT_HOME_SHORTCUT_IDS.includes('dashboard_info'),
  'dashboard already has a top-bar button');
 assert.ok(ALL_HOME_SHORTCUT_IDS.includes('employees_payroll'));
 assert.ok(ALL_HOME_SHORTCUT_IDS.includes('cheques'));
});

test('all shortcuts have a unique route or a verified overlay and permission rules',()=>{
 for(const shortcut of HOME_SHORTCUTS){
  assert.ok(shortcut.id&&shortcut.title&&shortcut.description&&shortcut.code);
  assert.equal(Boolean(shortcut.route)+Boolean(shortcut.voucher),1,shortcut.id);
  assert.ok(shortcut.requiredPermissions.length||shortcut.anyPermissions.length,
   'every shortcut must require explicit permission: '+shortcut.id);
  assert.equal(mayOpenHomeShortcut(shortcut,()=>false),false,
   'shortcuts must not appear to a user with no rights: '+shortcut.id);
 }
 const receipt=HOME_SHORTCUTS.find(x=>x.id==='receipt_voucher')!;
 const payment=HOME_SHORTCUTS.find(x=>x.id==='payment_voucher')!;
 const transfer=HOME_SHORTCUTS.find(x=>x.id==='treasury_transfer')!;
 const salesReturns=HOME_SHORTCUTS.find(x=>x.id==='sales_returns')!;
 assert.equal(mayOpenHomeShortcut(receipt,permissions('view_accounting','create_receipt')),true);
 assert.equal(mayOpenHomeShortcut(receipt,permissions('view_accounting')),false);
 assert.equal(mayOpenHomeShortcut(payment,permissions('view_accounting','create_receipt')),false);
 assert.equal(mayOpenHomeShortcut(transfer,permissions('view_accounting')),false);
 assert.equal(mayOpenHomeShortcut(transfer,permissions('view_accounting','transfer_funds')),true);
 assert.equal(mayOpenHomeShortcut(salesReturns,permissions('view_invoices')),true);
 assert.equal(mayOpenHomeShortcut(salesReturns,permissions('view_pos')),false);
 const parties=HOME_SHORTCUTS.find(x=>x.id==='parties')!;
 assert.equal(mayOpenHomeShortcut(parties,permissions('view_pos')),true);
 assert.equal(mayOpenHomeShortcut(parties,permissions('view_reports')),false);
});

test('toggling and reordering is deterministic, keyboard accessible and keeps hidden entries hidden',()=>{
 assert.deepEqual(toggleHomeShortcut(['pos','inventory'],'inventory'),['pos']);
 assert.deepEqual(toggleHomeShortcut(['pos','inventory'],'reports'),['pos','inventory','reports']);
 assert.deepEqual(moveHomeShortcut(['pos','inventory','reports'],'reports',-1),['pos','reports','inventory']);
 assert.deepEqual(moveHomeShortcut(['pos','inventory','reports'],'pos',-1),['pos','inventory','reports']);
 assert.deepEqual(placeHomeShortcutBefore(['pos','inventory','reports'],'reports','pos'),['reports','pos','inventory']);
 assert.deepEqual(placeHomeShortcutBefore(['pos','inventory'],'reports','pos'),['pos','inventory']);
 assert.match(home,/placeHomeShortcutBefore\(enabledShortcutIds,source,target\)/);
 assert.match(home,/moveHomeShortcut\(enabledShortcutIds,id,offset\)/);
 assert.match(home,/draggable=\{isChecked\}/);
 assert.match(home,/onDragStart=/);
 assert.match(home,/onDrop=/);
 assert.match(home,/aria-label=\{\`نقل/);
 assert.match(home,/canCustomize=hasPermission\('view_settings'\)/);
});

test('homepage and Settings use one synchronized catalogue and identical defaults',()=>{
 assert.match(home,/HOME_SHORTCUTS\.map\(shortcut=>/);
 assert.match(home,/resolveHomeShortcutIds\(settings\.homeShortcuts\)/);
 assert.match(home,/updateSettings\(\{homeShortcuts:\[\.\.\.DEFAULT_HOME_SHORTCUT_IDS\]\}\)/);
 assert.match(home,/updateSettings\(\{homeShortcuts:\[\.\.\.ALL_HOME_SHORTCUT_IDS\]\}\)/);
 assert.match(home,/mayOpenHomeShortcut\(s!,hasPermission\)/);
 assert.match(settings,/import \{HOME_SHORTCUTS,ALL_HOME_SHORTCUT_IDS,DEFAULT_HOME_SHORTCUT_IDS/);
 assert.match(settings,/selectedHomeShortcutIds=resolveHomeShortcutIds\(settings\.homeShortcuts\)/);
 assert.match(settings,/HOME_SHORTCUTS\.filter\(s=>!selectedHomeShortcutIds\.includes\(s\.id\)\)/);
 assert.match(settings,/homeShortcuts:\[\.\.\.DEFAULT_HOME_SHORTCUT_IDS\]/);
 assert.match(settings,/homeShortcuts:\[\.\.\.ALL_HOME_SHORTCUT_IDS\]/);
 const icons=read('components/homeShortcutIcons.ts');
 for(const id of ALL_HOME_SHORTCUT_IDS)assert.match(icons,new RegExp('\\b'+id+':'));
});

test('receipt and payment shortcuts open approved overlay over the original cashier form',()=>{
 const receipt=HOME_SHORTCUTS.find(s=>s.id==='receipt_voucher')!;
 const payment=HOME_SHORTCUTS.find(s=>s.id==='payment_voucher')!;
 assert.equal(receipt.voucher,'receipt');
 assert.equal(payment.voucher,'payment');
 assert.match(home,/openOfficialVoucherOverlay\(shortcut\.voucher\)/);
 assert.doesNotMatch(home,/setActiveTab\('treasuries'\)/);
 assert.doesNotMatch(home,/setActiveTab\('receipt_vouchers'\)/);
 assert.match(app,/OPEN_OFFICIAL_VOUCHER_OVERLAY_EVENT/);
 assert.match(app,/<ReceiptVoucherModal isOpen=\{true\}/);
 assert.match(app,/<PaymentVoucherModal isOpen=\{true\}/);
});

test('purchase shortcut opens full approved purchase invoice editor without supplier directory detour',()=>{
 const shortcut=HOME_SHORTCUTS.find(s=>s.id==='purchases')!;
 assert.equal(shortcut.route,'purchases_new_invoice');
 assert.match(app,/case 'purchases_new_invoice':\s*return <PurchasesView initialTab="invoices" openNewInvoiceOnMount \/>/);
 assert.match(purchases,/openNewInvoiceOnMount\?:boolean/);
 assert.match(purchases,/handleOpenNewPurchase\(\);/);
 assert.match(purchases,/if\(!openNewInvoiceOnMount\|\|openedHomePurchase\.current\)return/);
 assert.match(purchases,/createPurchaseInvoice\(\{/);
});

test('treasury transfer opens the existing transfer editor and requires transfer funds permission',()=>{
 const shortcut=HOME_SHORTCUTS.find(s=>s.id==='treasury_transfer')!;
 assert.equal(shortcut.route,'treasuries_new_transfer');
 assert.match(app,/case 'treasuries_new_transfer':\s*return hasPermission\('view_accounting'\) && hasPermission\('transfer_funds'\)/);
 assert.match(app,/case 'treasuries_new_transfer':\s*return <TreasuriesView openTransferOnMount \/>/);
 assert.match(treasuries,/openTransferOnMount\?:boolean/);
 assert.match(treasuries,/if\(!openTransferOnMount\|\|openedHomeTransfer\.current\)return/);
 assert.match(treasuries,/handleOpenTransfer\(\)/);
 assert.match(treasuries,/transferBetweenTreasuries\(/);
});

test('added workshop, customer, quotations, returns, payroll, warehouses and finance routes exist in App',()=>{
 for(const [shortcut,route] of [
  ['print_orders','print_orders'],['parties','parties'],['quotations','quotations'],
  ['sales_returns','sales_returns'],['warehouses','warehouses'],['employees_payroll','employees_payroll'],
  ['employees_adjustments','employees_adjustments'],['cheques','cheques'],['debt_clearing','debt_clearing']
 ]){
  assert.equal(HOME_SHORTCUTS.find(s=>s.id===shortcut)?.route,route);
  assert.ok(app.includes("case '"+route+"':"),route);
 }
});
