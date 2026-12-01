import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {calculateCashierPurchase,cashierReturnSettlement,cashierHistoryRows} from '../src/utils/cashierSharedPosting';
import type {PurchaseInvoice,PurchaseReturn} from '../src/types';
test('cashier purchase uses cost, discounts, tax, and additional charges without sale math',()=>{
 const calc=calculateCashierPurchase([{itemId:'1',itemName:'A',quantity:2,unitPrice:50,discount:10},{itemId:'2',itemName:'B',quantity:1,unitPrice:100,discount:0}],10,19,'amount',5);
 assert.equal(calc.gross,200);assert.equal(calc.discountTotal,29);assert.equal(calc.subtotal,176);assert.equal(calc.taxAmount,17.1);assert.equal(calc.totalAmount,193.1);
 assert.equal(calc.items.reduce((n,r)=>n+r.discount,0),29);
 assert.throws(()=>calculateCashierPurchase([{itemId:'1',itemName:'A',quantity:1,unitPrice:5,discount:6}],0,0,'amount',0));
});
test('return settlements distinguish credit from actual refunds and reject unsupported mixtures',()=>{
 assert.equal(cashierReturnSettlement(0,0,100,'ILS','ILS','ILS','').settlementType,'credit_balance');
 assert.equal(cashierReturnSettlement(100,0,100,'ILS','ILS','ILS','').treasuryAccountCode,'CASH-1101');
 assert.equal(cashierReturnSettlement(0,100,100,'ILS','ILS','ILS','BANK-1').settlementType,'bank_refund');
 assert.throws(()=>cashierReturnSettlement(25,0,100,'ILS','ILS','ILS',''));
 assert.throws(()=>cashierReturnSettlement(25,75,100,'ILS','ILS','ILS','BANK-1'));
});
test('operation history projects correct document number without mutating posting record',()=>{
 const p={id:'p',invoiceNumber:'PUR-1',supplierId:'s',supplierName:'Supplier',items:[],totalAmount:100,paidAmount:20,paymentMethod:'cash'} as unknown as PurchaseInvoice;
 const r={id:'r',returnNumber:'PR-1',supplierId:'s',supplierName:'Supplier',items:[],totalAmount:100,settlementType:'bank_refund'} as unknown as PurchaseReturn;
 assert.equal(cashierHistoryRows('purchase',[p],[],[r])[0].remainingAmount,80);
 assert.equal(cashierHistoryRows('purchaseReturn',[p],[],[r])[0].invoiceNumber,'PR-1');
 assert.equal(cashierHistoryRows('purchaseReturn',[p],[],[r])[0].paidAmount,100);
 assert.equal(cashierHistoryRows('sale',[p],[],[r]).length,0);
 assert.equal(p.invoiceNumber,'PUR-1');
});
test('desktop, mobile and Telegram use existing cashier components, not alternate screens',()=>{
 const desk=readFileSync('src/components/PosView.tsx','utf8');
 const mob=readFileSync('src/components/pos/MobilePosView.tsx','utf8');
 const html=readFileSync('public/telegram-pos.html','utf8');
 const js=readFileSync('public/telegram-pos.js','utf8');
 assert.doesNotMatch(desk,/<(?:PurchasesView|CashierLinkedReturnPanel|CashierModeSession)\b/);
 for(const src of [desk,mob]){assert.match(src,/operation,returnSourceId/);assert.match(src,/createPurchaseInvoice\(\{requestId:/);assert.match(src,/createLinkedSalesReturnAtomic\(/);assert.match(src,/createPurchaseReturn\(/);}
 assert.doesNotMatch(html,/id="returnPanel"/);assert.match(html,/id="returnSourceField"/);assert.match(html,/id="items"/);
 assert.match(js,/saveMiniReturn/);
});
