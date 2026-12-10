
import test from 'node:test';
import assert from 'node:assert/strict';
import {planInvoiceTenderRouting,normalizeInvoicePaymentStatus} from '../invoice-revision-tender-routing.mjs';
const credit={paymentMethod:'credit',paidAmount:0,basePaidAmount:0,cashPaidAmount:0,bankPaidAmount:0,
 cashBaseAmount:0,bankBaseAmount:0,cashTreasuryCode:'CASH-1101',bankTreasuryCode:'CASH-1106',totalAmount:100,remainingAmount:100};
const wallet={...credit,paymentMethod:'card',paidAmount:100,basePaidAmount:100,
 bankPaidAmount:100,bankBaseAmount:100,remainingAmount:0,paymentStatus:'credit',status:'paid'};
test('wallet CASH-1106 produces GL 1102 but an exact wallet-specific receipt',()=>{
 const x=planInvoiceTenderRouting(credit,wallet,new Map(),0,10000);
 assert.deepEqual(Object.fromEntries(x.nextLedger),{'1102':10000});
 assert.deepEqual(x.paymentDeltas,{'CASH-1106':10000});
 assert.deepEqual(normalizeInvoicePaymentStatus(wallet).paymentStatus,'paid_bank');
 assert.equal(normalizeInvoicePaymentStatus(wallet).status,'paid');
});
test('cash drawer CASH-1101 produces GL 1101, not a synthetic GL account',()=>{
 const cash={...credit,paymentMethod:'cash',paidAmount:100,basePaidAmount:100,cashPaidAmount:100,cashBaseAmount:100,remainingAmount:0};
 const x=planInvoiceTenderRouting(credit,cash,new Map(),0,10000);
 assert.deepEqual(Object.fromEntries(x.nextLedger),{'1101':10000});
 assert.deepEqual(x.paymentDeltas,{'CASH-1101':10000});
 assert.equal(normalizeInvoicePaymentStatus(cash).paymentStatus,'paid_cash');
});
test('bank paid to unpaid reverses only the verified original treasury',()=>{
 const x=planInvoiceTenderRouting(wallet,credit,new Map([['1102',10000]]),10000,0);
 assert.deepEqual(Object.fromEntries(x.nextLedger),{});
 assert.deepEqual(x.paymentDeltas,{'CASH-1106':-10000});
});
test('switching paid wallet keeps GL 1102 untouched and transfers only treasury balances',()=>{
 const next={...wallet,bankTreasuryCode:'CASH-1105'};
 const x=planInvoiceTenderRouting(wallet,next,new Map([['1102',10000]]),10000,10000);
 assert.deepEqual(Object.fromEntries(x.nextLedger),{'1102':10000});
 assert.deepEqual(x.paymentDeltas,{'CASH-1106':-10000,'CASH-1105':10000});
});
test('unchanged approved payment preserves historical GL without artificial wallet movement',()=>{
 const next={...wallet,customerName:'عميل مختلف'};
 const x=planInvoiceTenderRouting(wallet,next,new Map([['1102',10000]]),10000,10000);
 assert.deepEqual(x.paymentDeltas,{});
 assert.deepEqual(Object.fromEntries(x.nextLedger),{'1102':10000});
});
test('missing or fabricated wallet routing is rejected before a financial command',()=>{
 assert.throws(()=>planInvoiceTenderRouting(credit,{...wallet,bankTreasuryCode:'1102',treasuryAccountCode:undefined},new Map(),0,10000),/REVISION_TREASURY_CODE_REQUIRED/);
 assert.throws(()=>planInvoiceTenderRouting(wallet,credit,new Map([['1101',10000]]),10000,0),/REVISION_POSTED_TREASURY_GL_CONTROL_MISMATCH/);
});
test('partial paid bank invoice is not mislabeled as full or credit',()=>{
 const invoice={...wallet,paidAmount:40,basePaidAmount:40,bankPaidAmount:40,bankBaseAmount:40,remainingAmount:60};
 const value=normalizeInvoicePaymentStatus(invoice);
 assert.equal(value.paymentStatus,'partially_paid_bank');
 assert.equal(value.status,'partial');
});

test('bank wallet to cash changes GL 1102 to 1101 and transfers exact custody',()=>{
 const cash={...wallet,paymentMethod:'cash',cashPaidAmount:100,cashBaseAmount:100,
  bankPaidAmount:0,bankBaseAmount:0,cashTreasuryCode:'CASH-1101'};
 const x=planInvoiceTenderRouting(wallet,cash,new Map([['1102',10000]]),10000,10000);
 assert.deepEqual(Object.fromEntries(x.nextLedger),{'1101':10000});
 assert.deepEqual(x.paymentDeltas,{'CASH-1106':-10000,'CASH-1101':10000});
});
