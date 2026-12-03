import test from 'node:test';
import assert from 'node:assert/strict';
import {purchaseTreasuryLabels} from '../src/utils/purchaseTreasuryLabels';
import type {PurchaseInvoice,Treasury,PaymentVoucher} from '../src/types';
const bank={id:'bank',accountCode:'CASH-1103',name:'Bank A',transactions:[]} as unknown as Treasury;
const cash={id:'cash',accountCode:'CASH-1101',name:'Cash box',transactions:[]} as unknown as Treasury;
const base={id:'p',paidAmount:100,basePaidAmount:100,paymentMethod:'bank_transfer'} as PurchaseInvoice;
test('bank only ignores configured but unused cash source',()=>{
 assert.deepEqual(purchaseTreasuryLabels({...base,cashPaidAmount:0,cashTreasuryAccountCode:cash.accountCode,bankPaidAmount:100,bankTreasuryAccountCode:bank.accountCode},[cash,bank]),['Bank A']);
});
test('mixed settlement lists both actual sources',()=>{
 assert.deepEqual(purchaseTreasuryLabels({...base,cashPaidAmount:25,bankPaidAmount:75,cashTreasuryAccountCode:cash.accountCode,bankTreasuryAccountCode:bank.accountCode},[cash,bank]),['Cash box','Bank A']);
});
test('credit and missing payment data never invent a treasury',()=>{
 assert.deepEqual(purchaseTreasuryLabels({...base,basePaidAmount:0,treasuryAccountCode:cash.accountCode},[cash,bank]),[]);
 assert.deepEqual(purchaseTreasuryLabels(base,[cash,bank]),['غير محدد في السجل']);
});
test('original treasury history and exact linked voucher resolve legacy purchases',()=>{
 const old={...bank,transactions:[{referenceType:'purchase',referenceId:'p',type:'withdrawal',amount:100,treasuryName:'Historical bank'}]} as unknown as Treasury;
 assert.deepEqual(purchaseTreasuryLabels(base,[cash,old]),['Historical bank']);
 const voucher={type:'payment',relatedDocType:'purchase',relatedDocId:'p',amount:100,treasuryAccountCode:bank.accountCode} as PaymentVoucher;
 assert.deepEqual(purchaseTreasuryLabels(base,[cash,bank],[voucher]),['Bank A']);
 assert.deepEqual(purchaseTreasuryLabels({...base,treasuryAccountCode:bank.accountCode},[cash,bank]),['Bank A']);
});
