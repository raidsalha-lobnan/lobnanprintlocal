import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const pos=readFileSync(new URL('../src/components/PosView.tsx',import.meta.url),'utf8');
const scanner=readFileSync(new URL('../src/utils/useBarcodeScanner.ts',import.meta.url),'utf8');
const app=readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
test('daily log close and invoice selection restore focus to a mounted cashier field',()=>{
 assert.ok(pos.includes('wasDailyInvoicesOpenRef.current && !isDailyInvoicesOpen'));
 assert.ok(pos.includes('setDailyFocusRequest(value => value + 1)'));
 assert.ok(pos.includes('root.contains(el) && el.isConnected'));
 assert.ok(pos.includes('target.focus({preventScroll:true})'));
 assert.ok(pos.includes('ref={cashierEntryRef}'));
});
test('daily log typing is isolated from cashier shortcuts and barcode scanning',()=>{
 assert.ok(pos.includes("keyTarget?.closest('[data-pos-daily-invoices]')"));
 assert.ok(pos.includes("ignoreWithin: '[data-pos-daily-invoices]'"));
 assert.ok(scanner.includes('e.target.closest(ignoreWithin)'));
 assert.ok(pos.includes('!isBarcodeHandMode || isDailyInvoicesOpen'));
 assert.ok(app.includes('target.isConnected && document.activeElement === target'));
});

test('Ctrl+N after opening a saved invoice uses an in-app confirmation and refocuses a fresh row',()=>{
 const action=pos.slice(pos.indexOf('const handleStartNewInvoice ='),pos.indexOf('// Clear / Void Invoice'));
 assert.ok(action.includes('setNewInvoiceConfirmation(true)'));
 assert.doesNotMatch(action,/window\.confirm/);
 assert.doesNotMatch(action,/setIsDailyInvoicesOpen\(false\)/);
 assert.ok(action.includes('setDailyFocusRequest(value => value + 1)'));
 const reset=pos.slice(pos.indexOf('const handleClearInvoiceDirect ='),pos.indexOf('// The active draft has already'));
 assert.ok(reset.includes('setActiveRowId(newLineId)'));
 assert.ok(reset.includes('currentEditingInvoiceIdRef.current = null'));
 assert.ok(pos.includes('data-pos-new-invoice-confirmation'));
});

test('successful save keeps the daily log and marks the saved row independently of editing',()=>{
 const save=pos.slice(pos.indexOf('const handleSaveInvoice ='),pos.indexOf('// Direct Pay Cash'));
 const sidebar=readFileSync(new URL('../src/components/pos/PosDailyInvoicesSidebar.tsx',import.meta.url),'utf8');
 assert.doesNotMatch(save,/setIsDailyInvoicesOpen\(false\)/);
 assert.match(save,/setDailyMarkedInvoiceId\(savedInvoice\.id\)/);
 assert.match(save,/setEditingPosInvoiceId\(null\)/);
 assert.match(pos,/setDailyMarkedInvoiceId\(inv\.id\)/);
 assert.match(pos,/markedInvoiceId=\{dailyMarkedInvoiceId\}/);
 assert.match(sidebar,/inv\.id===editingInvoiceId\?'مفتوحة':'آخر تحديد'/);
});
test('automatic item focus does not open suggestions, but user typing or clicking does',()=>{
 const input=readFileSync(new URL('../src/components/pos/ItemAutocompleteInput.tsx',import.meta.url),'utf8');
 assert.doesNotMatch(input,/onFocus=\{\(\) => \{[\s\S]*?setIsOpen\(true\)/);
 assert.match(input,/onChange=\{e => \{[\s\S]*?setIsOpen\(true\)/);
 assert.match(input,/onClick=\{\(\) => \{[\s\S]*?setIsOpen\(true\)/);
 assert.match(pos,/target\.dispatchEvent\(new Event\('pos:close-item-suggestions'\)\)/);
});

test('daily log keeps keyboard ownership and native filter selection',()=>{
 assert.match(pos,/sidebarInteractionRef\.current=true/);
 assert.match(pos,/if \(!closed && sidebarInteractionRef\.current\) return/);
 assert.match(pos,/document\.activeElement\?\.closest\('\[data-pos-daily-invoices\]'\)/);
 assert.match(app,/if\(target\.closest\('\[data-pos-daily-invoices\]'\)\)return/);
 assert.match(scanner,/document\.activeElement\?\.closest\(ignoreWithin\)/);
 const sidebar=readFileSync(new URL('../src/components/pos/PosDailyInvoicesSidebar.tsx',import.meta.url),'utf8');
 assert.equal((sidebar.match(/allowEmpty/g)||[]).length,2);
 const nav=readFileSync(new URL('../src/components/pos/DayInvoicesNavigator.tsx',import.meta.url),'utf8');
 assert.doesNotMatch(nav,/onBlur=\{handleCommitJump\}/);
 const native=readFileSync(new URL('../src/utils/desktopKeyboardRecovery.ts',import.meta.url),'utf8');
 assert.match(native,/document\.addEventListener\('pointerdown'/);
});
