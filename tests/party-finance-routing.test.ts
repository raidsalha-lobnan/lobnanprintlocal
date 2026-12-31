import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {partyFinanceRoute,validPartyFinanceIntent,PARTY_FINANCE_OPEN_EVENT} from '../src/utils/partyFinanceNavigation';

const read=(path:string)=>readFileSync(new URL('../src/'+path,import.meta.url),'utf8');

test('customer finance route is account-scoped and selects only the established financial register',()=>{
 assert.equal(partyFinanceRoute('receipt'),'receipt_vouchers');
 assert.equal(partyFinanceRoute('payment'),'payment_vouchers');
 assert.equal(partyFinanceRoute('clearing'),'debt_clearing');
 const valid={kind:'receipt',ownerId:'owner-1',partyId:'customer-2',suggestedAmount:150.5};
 assert.equal(validPartyFinanceIntent(valid,'owner-1'),true);
 assert.equal(validPartyFinanceIntent(valid,'owner-2'),false);
 assert.equal(validPartyFinanceIntent({...valid,partyId:''},'owner-1'),false);
 assert.equal(validPartyFinanceIntent({...valid,kind:'delete'},'owner-1'),false);
 assert.equal(validPartyFinanceIntent({...valid,suggestedAmount:-1},'owner-1'),false);
 assert.equal(validPartyFinanceIntent({...valid,suggestedAmount:Infinity},'owner-1'),false);
 assert.equal(validPartyFinanceIntent({...valid,subCustomerId:42},'owner-1'),false);
 assert.equal(validPartyFinanceIntent({...valid,subCustomerId:'sub-1'},'owner-1'),true);
});

test('customer directory opens approved receipt, payment and clearing instead of a parallel posting form',()=>{
 const customers=read('components/PartiesView.tsx');
 assert.match(customers,/openOfficialPartyFinance\(\{/);
 for(const kind of ['receipt','payment','clearing']){
  assert.ok(customers.includes("openCustomerFinance(party,'"+kind+"',currentBalance)"));
 }
 assert.doesNotMatch(customers,/createReceiptVoucherAtomic\(|createCounterpartyPaymentAtomic\(/);
 assert.doesNotMatch(customers,/handleSaveVoucher\(|voucherModalParty/);
 assert.ok(customers.includes("hasPermission('view_accounting')"));
 assert.ok(customers.includes("hasPermission('create_receipt')"));
 assert.ok(customers.includes("hasPermission('create_payment')"));
 assert.ok(customers.includes("if(kind==='payment'&&party.isSubCustomer)"));
 assert.ok(customers.includes("if(kind==='clearing'&&isCashCustomerParty(parent))"));
});

test('navigation preserves exact customer identity and never auto-approves or posts',()=>{
 const app=read('App.tsx');
 const navigation=read('utils/partyFinanceNavigation.ts');
 assert.ok(navigation.includes("window.dispatchEvent(new CustomEvent(PARTY_FINANCE_OPEN_EVENT"));
 assert.ok(app.includes('window.addEventListener(PARTY_FINANCE_OPEN_EVENT,handleFinanceOpen)'));
 assert.ok(app.includes("validPartyFinanceIntent(value,currentUser?.id||'')"));
 assert.ok(app.includes('subCustomerParentId(p)===main.id'));
 assert.ok(app.includes("setActiveTab(partyFinanceRoute(value.kind))"));
 assert.ok(app.includes("case 'receipt_vouchers':"));
 assert.ok(app.includes("case 'payment_vouchers':"));
 assert.ok(app.includes("case 'debt_clearing':"));
 assert.ok(app.includes("onContextModalClose={()=>setPartyFinanceIntent(null)}"));
 assert.ok(PARTY_FINANCE_OPEN_EVENT.startsWith('lobnan:'));
 assert.doesNotMatch(navigation,/localStorage|sessionStorage|createReceiptVoucherAtomic|createCounterpartyPaymentAtomic|fetch\(/);
});

test('receipt and customer disbursement reuse authoritative vouchers and selected customer',()=>{
 const receipt=read('components/ReceiptVouchersView.tsx');
 const payment=read('components/PaymentVouchersView.tsx');
 const receiptModal=read('components/pos/ReceiptVoucherModal.tsx');
 const paymentModal=read('components/purchases/PaymentVoucherModal.tsx');
 assert.match(receipt,/defaultParty=\{contextualParty\}/);
 assert.match(receipt,/defaultSubCustomerName=\{contextualSubName\}/);
 assert.match(payment,/defaultRecipient=\{contextualCustomer\}/);
 assert.match(payment,/defaultTargetType=\{contextualCustomer\?'customer':undefined\}/);
 assert.match(paymentModal,/setPaymentTarget\(desiredTarget\)/);
 assert.match(paymentModal,/desiredTarget==='customer'\?'صرف للعميل '/);
 assert.match(paymentModal,/paymentTarget==='customer'&&selectedCustomer/);
 assert.match(paymentModal,/paymentTarget==='customer'&&selectedCustomer[\s\S]*?queueSettlementVoucher\(draft,'payment'\)[\s\S]*?else postedVoucher=await createCounterpartyPaymentAtomic\(draft\)/);
 assert.match(paymentModal,/accountCode:'1201'/);
 assert.match(receiptModal,/createReceiptVoucherAtomic/);
});

test('official clearing preselects the customer independently of pending recovery',()=>{
 const clearing=read('components/DebtClearingView.tsx');
 const form=read('components/AccountTransferModal.tsx');
 assert.match(clearing,/initialSourcePartyId\?'new':null/);
 assert.match(clearing,/defaultSource=\{mode==='new'&&initialSourcePartyId\?\{type:'customer',id:initialSourcePartyId,subCustomerId:initialSourceSubCustomerId\}:undefined\}/);
 assert.match(form,/defaultSource\|\|\{type:'customer',id:''\}/);
 assert.doesNotMatch(form,/pending&&'source' in pending/);
 assert.match(form,/await enqueueAccountTransfer\(actor,request,action\)/);
 assert.match(clearing,/job.state!=='confirmed'\|\|!job.record/);
 assert.match(clearing,/outputRequest\.current=\{id:r\.id,action:job\.action\}/);
});
