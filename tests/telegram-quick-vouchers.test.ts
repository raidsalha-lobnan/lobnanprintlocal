import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
const read=(p:string)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('Telegram voucher entry reuses permission-checked original forms with compact mode',()=>{
 const entry=read('src/components/TelegramVoucherEntry.tsx');
 assert.match(entry,/hasPermission\('create_receipt'\)/);
 assert.match(entry,/hasPermission\('create_payment'\)/);
 assert.match(entry,/<ReceiptVoucherModal quickTelegram/);
 assert.match(entry,/<PaymentVoucherModal quickTelegram/);
 const layout=read('src/components/TelegramVoucherFields.tsx');
 assert.match(layout,/qv-label/);assert.match(layout,/qv-input/);assert.match(layout,/qv-tabs/);
 assert.match(read('src/index.css'),/\.qv-body\{display:grid;grid-template-columns:minmax\(0,1fr\) minmax\(0,1fr\)/);
});
test('compact receipt uses atomic posting and noncash selection while payment retains original posting',()=>{
 const receipt=read('src/components/pos/ReceiptVoucherModal.tsx');
 const payment=read('src/components/purchases/PaymentVoucherModal.tsx');
 assert.match(receipt,/if\(quickTelegram\)return <QuickVoucherFrame/);
 assert.match(receipt,/paymentRoute!=='cash'&&<>/);
 assert.match(receipt,/action==='save'\)await queueSettlementVoucher\(newVoucher,'receipt'\);\s*else confirmed=await createReceiptVoucherAtomic\(newVoucher\)/);
 assert.match(payment,/if\(quickTelegram&&!voucherToEdit\)return <QuickVoucherFrame/);
 assert.match(payment,/action==='save'&&!draft\.relatedDocId&&!draft\.paymentPurpose\)[\s\S]*?await queueSettlementVoucher\(draft,'payment'\);\s*else postedVoucher=await createSupplierPaymentAtomic\(draft\)/);
 assert.match(payment,/amount,baseAmount:Number\(\(amount\*exchangeRate\)\.toFixed\(2\)\)/);
 assert.match(payment,/queuePostedVoucherOutput\(postedVoucher.id/);
});
