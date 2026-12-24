import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

/**
 * Regression for the application-wide unclickable overlay introduced when the
 * payment voucher modal lost its isOpen render guard.
 * PaymentVouchersView, PurchasesView and Telegram entry can mount the component
 * while it is closed, so returning a full-screen backdrop in that state
 * intercepts all mouse and keyboard interactions, including Close itself.
 */
const modal=readFileSync(new URL('../src/components/purchases/PaymentVoucherModal.tsx',import.meta.url),'utf8').replace(/\r\n/g,'\n');
test('closed payment vouchers never render a full-screen overlay in normal or Telegram layouts',()=>{
 const normal=modal.indexOf('return (\n  <div data-payment-voucher-modal="true"');
 const compact=modal.indexOf('if(quickTelegram&&!voucherToEdit)return <QuickVoucherFrame');
 const guard=modal.indexOf('if(!isOpen)return null;');
 assert.ok(guard>0,'A closed modal must short-circuit to null');
 assert.ok(compact>guard,'The modal guard must precede Telegram layout');
 assert.ok(normal>compact,'The modal guard must precede standard overlay');
});

test('close remains connected and beneficiary selector remains interactive',()=>{
 assert.match(modal,/onClick=\{onClose\}/);
 assert.match(modal,/onSelect=\{item=>handleRecipientChange\(item.id\)\}/);
 assert.match(modal,/onChange=\{e=>changePaymentTarget\(e.target.value as PaymentTarget\)\}/);
 assert.match(modal,/disabled=\{!!voucherToEdit\|\|saving\}/);
});
