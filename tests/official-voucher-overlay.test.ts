import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {OPEN_OFFICIAL_VOUCHER_OVERLAY_EVENT,QUERY_POS_VOUCHER_CUSTOMER_EVENT,
 isQuickOfficialVoucherKind,isPosVoucherCustomerSelection,queryPosVoucherCustomer,openOfficialVoucherOverlay} from '../src/utils/officialVoucherOverlay';

const read=(path:string)=>readFileSync(new URL('../src/'+path,import.meta.url),'utf8');

test('navbar voucher buttons open the approved editor overlay instead of leaving the current screen',()=>{
 const navbar=read('components/Navbar.tsx');
 const receipt=navbar.slice(navbar.indexOf('{/* Receipt Voucher Button - STRICTLY'),navbar.indexOf('{/* Payment Voucher Button - STRICTLY'));
 const payment=navbar.slice(navbar.indexOf('{/* Payment Voucher Button - STRICTLY'),navbar.indexOf('{/* Customers Directory */}'));
 assert.match(receipt,/openOfficialVoucherOverlay\('receipt'\)/);
 assert.match(payment,/openOfficialVoucherOverlay\('payment'\)/);
 assert.doesNotMatch(receipt,/setActiveTab\('receipt_vouchers'\)/);
 assert.doesNotMatch(payment,/setActiveTab\('payment_vouchers'\)/);
 assert.match(receipt,/hasPermission\('view_accounting'\) && hasPermission\('create_receipt'\)/);
 assert.match(payment,/hasPermission\('view_accounting'\) && hasPermission\('create_payment'\)/);
});

test('mounted POS remains in place under both official voucher forms and resumes unchanged on close',()=>{
 const app=read('App.tsx');
 const pos=read('components/PosView.tsx');
 const section=app.slice(app.indexOf('const [officialVoucherOverlay'),app.indexOf('// Explicitly reopen the cashier editor'));
 assert.match(section,/window\.addEventListener\(OPEN_OFFICIAL_VOUCHER_OVERLAY_EVENT,open\)/);
 assert.match(section,/queryPosVoucherCustomer\(currentUser\.id\)/);
 assert.doesNotMatch(section,/setActiveTab\(|window\.location\.reload|navigate\(/);
 assert.match(app,/case 'pos':\s*return <PosView key=\{posDraftRestoreRevision\} \/>/);
 assert.match(app,/<ReceiptVoucherModal isOpen=\{true\} onClose=\{closeOfficialVoucherOverlay\}/);
 assert.match(app,/<PaymentVoucherModal isOpen=\{true\} onClose=\{closeOfficialVoucherOverlay\}/);
 assert.match(app,/defaultParty=\{officialVoucherParty\}/);
 assert.match(app,/defaultRecipient=\{officialVoucherParty\}/);
 assert.match(app,/defaultSubCustomerName=\{officialVoucherSub\?\.name\|\|''\}/);
 assert.match(app,/defaultAmount=\{0\}/);
 assert.match(app,/const closeOfficialVoucherOverlay=\(\)=>\{\s*setOfficialVoucherOverlay\(null\)/);
 assert.match(pos,/window\.addEventListener\(QUERY_POS_VOUCHER_CUSTOMER_EVENT,provideSelectedCustomer\)/);
 assert.match(pos,/request\.respond\(\{\s*ownerId,\s*targetType:posTargetType,\s*partyId:selectedCustomerId/);
 assert.match(pos,/\[data-receipt-voucher-modal="true"\], \[data-payment-voucher-modal="true"\]/);
});

test('cashier customer identity is checked against a registered party and owner before prefilling',()=>{
 const app=read('App.tsx');
 const handler=app.slice(app.indexOf('const [officialVoucherOverlay'),app.indexOf('// Explicitly reopen the cashier editor'));
 assert.match(handler,/queryPosVoucherCustomer\(currentUser\.id\)/);
 assert.match(handler,/snapshot\?\.targetType==='customer'/);
 assert.match(handler,/p\.id===snapshot\.partyId&&!p\.isSubCustomer/);
 assert.match(handler,/subCustomerParentId\(p\)===main\.id/);
 assert.match(handler,/!p\.id\.startsWith\('invoice-sub:'\)/);
 assert.match(handler,/else if\(kind==='payment'\)initialNotice=/);
 assert.match(handler,/safeOfficialVoucher=officialVoucherOverlay\?\.ownerId===currentUser\?\.id/);
 assert.match(handler,/hasPermission\(kind==='receipt'\?'create_receipt':'create_payment'\)/);
 assert.match(app,/safeOfficialVoucher\?\.kind==='receipt' && hasPermission\('view_accounting'\) && hasPermission\('create_receipt'\)/);
 assert.match(app,/safeOfficialVoucher\?\.kind==='payment' && hasPermission\('view_accounting'\) && hasPermission\('create_payment'\)/);
 assert.doesNotMatch(handler,/createReceiptVoucherAtomic|createCounterpartyPaymentAtomic/);
});

test('official payment modal opens in customer mode even if no verified customer can be preselected',()=>{
 const payment=read('components/purchases/PaymentVoucherModal.tsx');
 assert.match(payment,/const desiredTarget=defaultTargetType\|\|\(defaultRecipient\?'customer':'supplier'\)/);
 assert.match(payment,/setQuickError\(initialNotice\|\|''\)/);
 assert.match(payment,/setAmount\(defaultAmount!==undefined\?defaultAmount:/);
 assert.match(payment,/paymentTarget==='customer'&&selectedCustomer[\s\S]*?queueSettlementVoucher\(draft,'payment'\)[\s\S]*?else postedVoucher=await createCounterpartyPaymentAtomic\(draft\)/);
 assert.match(payment,/accountCode:'1201'/);
 const receipt=read('components/pos/ReceiptVoucherModal.tsx');
 assert.match(receipt,/createReceiptVoucherAtomic/);
});

test('in-memory selection rejects wrong owner and unsupported values',()=>{
 assert.equal(isQuickOfficialVoucherKind('receipt'),true);
 assert.equal(isQuickOfficialVoucherKind('payment'),true);
 assert.equal(isQuickOfficialVoucherKind('clearing'),false);
 const value={ownerId:'usr-1',targetType:'customer',partyId:'registered-13',subCustomerId:'sub-2'};
 assert.equal(isPosVoucherCustomerSelection(value,'usr-1'),true);
 assert.equal(isPosVoucherCustomerSelection(value,'usr-2'),false);
 assert.equal(isPosVoucherCustomerSelection({...value,targetType:'accounting'},'usr-1'),false);
 assert.equal(isPosVoucherCustomerSelection({...value,subCustomerId:20},'usr-1'),false);
});

test('live cashier selection uses a synchronous query and never persisted stale draft data',()=>{
 const previousWindow=(globalThis as {window?:unknown}).window;
 const previousCustomEvent=(globalThis as {CustomEvent?:unknown}).CustomEvent;
 class TestCustomEvent extends Event {
  detail:unknown;
  constructor(type:string,init?:{detail?:unknown}){super(type);this.detail=init?.detail;}
 }
 const target=new EventTarget();
 (globalThis as {window?:unknown}).window=target;
 (globalThis as {CustomEvent?:unknown}).CustomEvent=TestCustomEvent;
 try{
  const opened:string[]=[];
  target.addEventListener(OPEN_OFFICIAL_VOUCHER_OVERLAY_EVENT,(event:Event)=>{
   opened.push((event as TestCustomEvent).detail && ((event as TestCustomEvent).detail as {kind:string}).kind);
  });
  target.addEventListener(QUERY_POS_VOUCHER_CUSTOMER_EVENT,(event:Event)=>{
   const request=(event as TestCustomEvent).detail as {ownerId:string;respond:(value:unknown)=>void};
   request.respond({ownerId:request.ownerId,targetType:'customer',partyId:'current-23'});
  });
  openOfficialVoucherOverlay('receipt');
  assert.deepEqual(opened,['receipt']);
  assert.deepEqual(queryPosVoucherCustomer('usr-1'),{ownerId:'usr-1',targetType:'customer',partyId:'current-23'});
  assert.equal(queryPosVoucherCustomer(''),null);
 }finally{
  (globalThis as {window?:unknown}).window=previousWindow;
  (globalThis as {CustomEvent?:unknown}).CustomEvent=previousCustomEvent;
 }
});
