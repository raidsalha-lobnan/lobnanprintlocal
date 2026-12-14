import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {isEntityPickerTextInput} from '../src/utils/entityPickerFocus';

const src=(relative:string)=>readFileSync(new URL('../'+relative,import.meta.url),'utf8');

test('all marked entity text pickers and legacy customer employee item lookups select their text',()=>{
  assert.equal(isEntityPickerTextInput({type:'text',dataset:{entitySearch:'true'}}),true);
  for (const placeholder of [
    'ابحث عن عميل بالاسم أو الكود', 'اختر المورد...', 'ابحث عن الموظف',
    'اكتب اسم الصنف أو الباركود', 'ابحث باسم الزبون الفرعي',
    'Search customer name'
  ])assert.equal(isEntityPickerTextInput({type:'text',placeholder}),true,placeholder);
  for(const type of ['date','number','password','hidden','checkbox'])
    assert.equal(isEntityPickerTextInput({type,placeholder:'ابحث عن عميل'}),false,type);
  assert.equal(isEntityPickerTextInput({type:'text',placeholder:'ملاحظة دفع'}),false);
  assert.equal(isEntityPickerTextInput({type:'text',dataset:{entitySearch:'true'},readOnly:true}),false);
  assert.equal(isEntityPickerTextInput({type:'text',dataset:{entitySearch:'true'},disabled:true}),false);
  const app=src('src/App.tsx');
  assert.match(app,/isEntityPickerTextInput\(target\)/);
  assert.match(app,/target\.select\(\)/);
  const focusHandler=app.slice(app.indexOf('const handleFocusIn ='));
  assert.ok(focusHandler.indexOf('isEntityPickerTextInput(target)')<focusHandler.indexOf("target.closest('[data-native-field-editing]')"));
});

test('main entity autocomplete, cashier customer, item and sub-customer fields use the shared focus policy',()=>{
  const main=src('src/components/common/AutocompleteCombobox.tsx');
  const cust=src('src/components/pos/PosCustomerSearchInput.tsx');
  const item=src('src/components/pos/ItemAutocompleteInput.tsx');
  const child=src('src/components/pos/SubCustomerField.tsx');
  for(const s of [main,cust,item,child])assert.match(s,/data-entity-search="true"/);
  assert.match(main,/e\.currentTarget\.select\(\)/);
  assert.doesNotMatch(main,/onFocus=\{\(e\) => \{[\s\S]*?setInputText\(''\)/);
  assert.match(cust,/e\.currentTarget\.select\(\)/);
  assert.doesNotMatch(cust,/onMouseDown=\{\(\) => \{[\s\S]*?setInputText\(''\)/);
  assert.match(item,/onClick=\{\(\) => \{[\s\S]*?setIsOpen\(true\)/);
});

test('cashier customer name remains editable while directory and selected ID change',()=>{
  const combo=src('src/components/common/AutocompleteCombobox.tsx');
  const pos=src('src/components/PosView.tsx');
  const controlled=combo.slice(combo.indexOf('  // The cashier supplies a controlled text value.'),
    combo.indexOf('  // Labels and icons based on entityType'));
  assert.match(controlled,/useEffect\(\(\) => \{\s*if \(value !== undefined\) setInputText\(value\);\s*\}, \[value\]\);/);
  assert.match(controlled,/if \(value !== undefined \|\| !selectedId\) return;/);
  assert.doesNotMatch(controlled,/\}, \[value, selectedId, items\]\);\s*\n\s*\/\/ Labels/);
  assert.match(pos,/clearOnFocus=\{false\}/);
  assert.match(pos,/onChangeText=\{name => \{[\s\S]*?setCustomerName\(name\)/);
  assert.match(pos,/if\(!selected\|\|name!==selected.name\)\{\s*setSelectedCustomerId\(''\)/);
});

test('select all on cashier customer focus never erases characters already typed',()=>{
  const app=src('src/App.tsx');
  const combo=src('src/components/common/AutocompleteCombobox.tsx');
  assert.match(combo,/onFocus=\{\(e\) => \{[\s\S]*?e\.currentTarget\.select\(\)/);
  const focus=app.slice(app.indexOf('const handleFocusIn ='),app.indexOf('const handleMouseUp ='));
  const mouse=app.slice(app.indexOf('const handleMouseUp ='),app.indexOf('const handleBeforeUnload ='));
  assert.match(focus,/const originalName = target.value;/);
  assert.match(focus,/target\.value === originalName\) target\.select\(\)/);
  assert.match(mouse,/const originalName = target.value;/);
  assert.match(mouse,/target\.value === originalName\) target\.select\(\)/);
});

test('each detailed account statement opens from today to today in numeric local ISO format',()=>{
  const s=src('src/components/AccountStatementModal.tsx');
  assert.match(s,/const \[fromDate, setFromDate\] = useState<string>\(todayForStatement\)/);
  assert.match(s,/const \[toDate, setToDate\] = useState<string>\(todayForStatement\)/);
  assert.match(s,/now\.getFullYear\(\)/);
  assert.match(s,/now\.getMonth\(\)\+1/);
  assert.match(s,/now\.getDate\(\)/);
  assert.match(s,/if \(!isOpen\) return;\s*const today = todayForStatement\(\);\s*setFromDate\(today\);\s*setToDate\(today\);/);
  assert.match(s,/value=\{fromDate\}/);
  assert.match(s,/value=\{toDate\}/);
  assert.match(s,/setDatePreset/);
});

test('sales invoice parts and purchase copies retain independent signatures and stamped footer',()=>{
  const css=src('src/index.css');
  const sales=src('src/components/SalesInvoicePrintPage.tsx');
  const invoice=src('src/components/InvoicePrintModal.tsx');
  const purchase=src('src/components/PurchasePrintModal.tsx');
  const signatures=src('src/components/common/ReportSignatures.tsx');
  assert.match(css,/\.sales-invoice-page \.sales-invoice-signature \{\s*margin-top: auto/);
  assert.match(css,/\.sales-invoice-page \.sales-invoice-signature ~ \.sales-invoice-page-number \{\s*margin-top: 0/);
  // Each independently printed invoice part now receives its own totals,
  // signatures, QR and stamp; only the page counter varies by sheet.
  assert.match(sales,/sales-invoice-signature sales-signatures-with-center/);
  assert.match(sales,/pageCount > 1 && <div className="sales-invoice-page-number"/);
  assert.match(invoice,/invoice-a4-sheet space-y-6/);
  assert.match(invoice,/invoice-a4-end space-y-6/);
  assert.match(invoice,/invoice-a5-signatures" data-invoice-footer/);
  assert.match(purchase,/purchase-invoice-paper/);
  assert.match(purchase,/purchase-invoice-signatures/);
  assert.match(css,/\.purchase-invoice-paper > \.purchase-invoice-signatures \{\s*margin-top: auto !important/);
  assert.match(css,/\.invoice-a4-end > \[data-report-signatures\] \{\s*margin-top: auto !important/);
  assert.match(css,/\.invoice-a5-signatures \{\s*margin-top: auto !important/);
  assert.match(signatures,/data-report-signatures/);
});

test('official ink seal is centered on the printed stamp word in invoice and purchase copies',()=>{
 const css=src('src/index.css');
 const shared=src('src/components/common/ReportSignatures.tsx');
 const sales=src('src/components/SalesInvoicePrintPage.tsx');
 const purchase=src('src/components/PurchasePrintModal.tsx');
 assert.match(shared,/const overlapsStampWord = leftLabel\.includes\('الختم'\)/);
 assert.match(shared,/report-stamp-column/);
 assert.match(shared,/report-stamp-label/);
 assert.match(shared,/report-stamp-art/);
 assert.match(css,/\.report-stamp-column > \.report-stamp-label \{[\s\S]*?top: 50%;[\s\S]*?z-index: 2/);
 assert.match(css,/\.report-stamp-column > \.report-stamp-art \{[\s\S]*?z-index: 1/);
 assert.match(sales,/sales-invoice-stamp-image/);
 assert.match(css,/\.sales-invoice-page \.sales-invoice-stamp > span \{[\s\S]*?top: 50%;[\s\S]*?z-index: 2/);
 assert.match(css,/\.sales-invoice-page \.sales-invoice-stamp-image \{[\s\S]*?z-index: 1/);
 assert.match(purchase,/report-stamp-column/);
});
