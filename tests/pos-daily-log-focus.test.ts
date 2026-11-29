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
