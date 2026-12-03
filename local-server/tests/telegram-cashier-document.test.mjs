import test from 'node:test';import assert from 'node:assert/strict';
import {cashierDocumentChanges,cashierDocumentTelegramReceipt} from '../telegram-cashier-document.mjs';
import {telegramRelevantChanges} from '../telegram-delivery.mjs';
const purchase={entity:'purchases',id:'p',version:1,value:{invoiceNumber:'PUR-1',supplierName:'Vendor',counterpartyType:'supplier',date:'2026-12-03',currency:'ILS',totalAmount:370,paidAmount:370,bankPaidAmount:100,bankPaymentCurrency:'USD',bankTreasuryAccountCode:'CASH-1102',paymentMethod:'bank_transfer',items:[{itemName:'Paper',quantity:2,unitPrice:185,total:370}],paymentReceiptNote:'payment memo'}};
test('purchase Telegram has sales-template details, actual FX tender and one business document',()=>{
 const changes=[purchase,{entity:'vouchers',id:'v',version:1,value:{type:'payment',relatedDocId:'p'}},{entity:'treasuries',id:'t',value:{accountCode:'CASH-1102',name:'Current bank',transactions:[{referenceType:'purchase',referenceId:'p',treasuryName:'Original bank'}]}}];
 assert.deepEqual(telegramRelevantChanges(changes),[purchase]);
 const text=cashierDocumentTelegramReceipt(purchase,changes);
 for(const part of ['فاتورة شراء معتمدة','PUR-1','Vendor','Paper','Original bank','100 USD','payment memo'])assert.ok(text.includes(part),part);
});
test('returns preserve original number and distinguish refunds from account adjustments',()=>{
 const sale={entity:'salesReturns',id:'r',version:1,value:{returnNumber:'SR-1',invoiceNumber:'INV-3',customerName:'Buyer',totalAmount:40,settlementType:'cash_refund',treasuryAccountCode:'CASH-1101',items:[]}};
 const buy={entity:'purchaseReturns',id:'r2',version:1,value:{returnNumber:'PR-1',purchaseInvoiceNumber:'PUR-1',supplierName:'Vendor',totalAmount:25,settlementType:'credit_balance',items:[]}};
 for(const part of ['مرتجع مبيعات معتمد','INV-3','تم رد المبلغ','Cash'])assert.ok(cashierDocumentTelegramReceipt(sale,[sale],{'CASH-1101':'Cash'}).includes(part),part);
 for(const part of ['مرتجع مشتريات معتمد','PUR-1','تسوية على الحساب'])assert.ok(cashierDocumentTelegramReceipt(buy,[buy]).includes(part),part);
});
test('a purchase balance update from a separate supplier payment does not impersonate a new or amended purchase',()=>{
 const edit={...purchase,version:2};
 assert.deepEqual(cashierDocumentChanges([edit]),[]);
 assert.deepEqual(cashierDocumentChanges([edit,{entity:'journalEntries',value:{referenceId:'p',referenceType:'purchase_correction'}}]),[edit]);
});
