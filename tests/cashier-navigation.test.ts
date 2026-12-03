import test from 'node:test';import assert from 'node:assert/strict';
import {requestCashier,consumeCashierRequest} from '../src/utils/cashierNavigation';
import {readFileSync} from 'node:fs';
test('cashier navigation preserves operation and exact original document ID and consumes once',()=>{
 let tab='';requestCashier({operation:'purchaseReturn',sourceId:'p-1'},value=>tab=value,true);
 assert.equal(tab,'pos');assert.deepEqual(consumeCashierRequest(),{operation:'purchaseReturn',sourceId:'p-1'});assert.equal(consumeCashierRequest(),undefined);
});
test('purchase and return registers route to existing cashier rather than opening alternate forms',()=>{
 const p=readFileSync('src/components/PurchasesView.tsx','utf8'),r=readFileSync('src/components/SalesReturnsView.tsx','utf8');
 assert.match(p,/requestCashier\(\{operation:"purchase"\}/);assert.match(p,/requestCashier\(\{operation:"purchaseReturn",sourceId:p.id\}/);assert.match(r,/requestCashier\(\{operation:'saleReturn'\}/);
 for(const file of ['src/components/PosView.tsx','src/components/pos/MobilePosView.tsx']){const source=readFileSync(file,'utf8');assert.match(source,/consumeCashierRequest\(\)/);assert.match(source,/if\(dirty\|\|/);}
});
