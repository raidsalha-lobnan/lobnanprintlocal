import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeMiniVoucher,miniPaymentChanges,commitMiniVoucher} from '../telegram-mini-vouchers.mjs';
import {TELEGRAM_REPORT_COMMANDS,telegramMainInlineMenu,telegramReportsInlineMenu,telegramPersistentMainMenuKeyboard} from '../telegram-bot-menu.mjs';
const body={type:'receipt',date:'2026-11-30',partyId:'customer-1',amount:100,discount:10,method:'cash'};
test('native Telegram command menu includes dashboard and alerts without a reply keyboard',()=>{
 assert.deepEqual(TELEGRAM_REPORT_COMMANDS.map(x=>x.command),
  ['menu','invoice','voucher','reports','dashboard','alerts','drive']);
 const main=telegramMainInlineMenu().inline_keyboard.flat();
 assert.equal(new URL(main[0].web_app.url).searchParams.get('mode'),'invoice');
 assert.match(main[1].web_app.url,/\/telegram-pos\?mode=voucher$/);
 const reports=telegramReportsInlineMenu().inline_keyboard.flat()
  .filter(b=>b.callback_data!=='menu_main');
 assert.ok(main.some(b=>b.callback_data==='menu_reports'));
 assert.ok(reports.some(b=>b.callback_data==='menu_customer_statement'));
 assert.ok(reports.every(b=>b.callback_data&&!b.web_app&&!b.url),
  'report actions stay native Telegram callbacks, never public web links');
 assert.deepEqual(telegramPersistentMainMenuKeyboard(),{remove_keyboard:true});
});
test('voucher amounts, discount, date and treasury route are validated server side',()=>{
 assert.equal(normalizeMiniVoucher(body).treasuryCode,'CASH-1101');
 assert.equal(normalizeMiniVoucher({...body,method:'bank_transfer',treasuryCode:'CASH-1103'}).treasuryCode,'CASH-1103');
 for(const invalid of [{amount:0},{amount:1.001},{date:'2026-11-31'},{type:'payment',partyType:'customer'},{method:'bank_transfer'},{method:'bank_transfer',treasuryCode:'CASH-1101'},{currency:'USD'}])assert.throws(()=>normalizeMiniVoucher({...body,...invalid}));
});
test('payment has balanced journal and consistent supplier and treasury balances',()=>{
 const row=(id,value)=>({record_id:id,version:4,value});
 const voucher={id:'voucher-1',voucherNumber:'PAY-2026-0001',date:body.date,partyName:'Supplier',amount:100,baseAmount:100,treasuryAccountCode:'CASH-1101',paymentMethod:'cash',description:'payment'};
 const changes=miniPaymentChanges({voucher,party:row('supplier',{balance:-300}),treasury:row('treasury',{name:'Cash',balance:500,currencyBalances:{ILS:500}}),liquid:row('cash-gl',{code:'1101',name:'cash',type:'asset',balance:500}),payable:row('payable',{code:'2101',name:'payable',type:'liability',balance:300}),now:'2026-11-30T10:00:00.000Z'});
 assert.equal(changes.length,6);
 assert.equal(changes.find(c=>c.entity==='parties').value.balance,-200);
 assert.equal(changes.find(c=>c.entity==='treasuries').value.balance,400);
 const journal=changes.find(c=>c.entity==='journalEntries').value;
 assert.equal(journal.lines.reduce((n,x)=>n+x.debit-x.credit,0),0);
 assert.equal(changes.find(c=>c.id==='payable').value.balance,200);
});
test('unprivileged voucher requests never start a transaction',async()=>{
 await assert.rejects(commitMiniVoucher({}, {access:{can:()=>false}},'1a36c2f0-e744-4fe1-8114-0a7dd204cc0b',body),/MINI_VOUCHER_PERMISSION_DENIED/);
});

test('voucher description and payment notes remain independent for cash and bank',()=>{
 const note='دفعة على الحساب',payment='رقم الإيصال 25';
 for(const method of ['cash','bank_transfer']){
  const result=normalizeMiniVoucher({...body,method,treasuryCode:'CASH-1103',description:note,paymentNotes:payment});
  assert.equal(result.description,note);
  assert.equal(result.paymentNotes,payment);
 }
 assert.equal(normalizeMiniVoucher({...body,reference:'legacy bank reference'}).paymentNotes,'legacy bank reference');
});

test('payment to customer or employee posts debit to actual ledger, not supplier payable',()=>{
 const row=(id,value)=>({record_id:id,version:4,value});
 for(const partyType of ['customer','employee']){
  const accountCode=partyType==='customer'?'1201':'1104';
  const voucher={id:'voucher-2',voucherNumber:'PAY-2026-0002',date:body.date,partyName:'Party',partyType,amount:100,baseAmount:100,treasuryAccountCode:'CASH-1101',paymentMethod:'cash',description:'payment'};
  const changes=miniPaymentChanges({voucher,party:row('party',{balance:300}),treasury:row('treasury',{name:'Cash',balance:500,currencyBalances:{ILS:500}}),liquid:row('cash-gl',{code:'1101',name:'cash',type:'asset',balance:500}),payable:row('party-gl',{code:accountCode,name:'account',type:'asset',balance:300}),now:'2026-11-30T10:00:00.000Z'});
  assert.equal(changes.find(c=>c.id==='party-gl').value.balance,400);
  assert.equal(changes.find(c=>c.entity==='journalEntries').value.lines[0].accountCode,accountCode);
  assert.equal(changes.find(c=>c.entity==='treasuries').value.balance,400);
  if(partyType==='customer')assert.equal(changes.find(c=>c.entity==='parties').value.balance,400);else assert.ok(!changes.some(c=>c.entity==='parties'||c.entity==='employees'));
 }
});
test('customer payment accepts exact subcustomer, unsupported receipt types fail closed',()=>{
 assert.equal(normalizeMiniVoucher({...body,type:'payment',discount:0,partyType:'customer',subCustomerId:'sub-1'}).subCustomerId,'sub-1');
 assert.throws(()=>normalizeMiniVoucher({...body,partyType:'employee'}),/MINI_VOUCHER_PARTY_TYPE_NOT_SUPPORTED/);
 assert.throws(()=>normalizeMiniVoucher({...body,partyType:'supplier'}),/MINI_VOUCHER_PARTY_TYPE_NOT_SUPPORTED/);
});

test('supplier voucher allows settlement discount, other payment parties cannot claim it',()=>{assert.equal(normalizeMiniVoucher({...body,type:'payment',partyType:'supplier'}).discount,10);assert.throws(()=>normalizeMiniVoucher({...body,type:'payment',partyType:'employee'}),/MINI_VOUCHER_DISCOUNT_SUPPLIER_ONLY/);});

test('v2 voucher validates currency/rate without changing legacy request shape',()=>{
 const b={type:'receipt',partyId:'cust-2',date:'2026-11-14',amount:20,discount:5,method:'cash'};
 const legacy=normalizeMiniVoucher(b);
 assert.equal(legacy.financialContract,undefined);
 const foreign=normalizeMiniVoucher({...b,financialContract:2,currency:'USD',exchangeRate:3.5});
 assert.equal(foreign.currency,'USD');assert.equal(foreign.exchangeRate,3.5);
 assert.throws(()=>normalizeMiniVoucher({...b,financialContract:2,currency:'ILS',exchangeRate:3.5}),/CURRENCY_RATE_INVALID/);
 assert.throws(()=>normalizeMiniVoucher({...b,financialContract:2,currency:'USD',exchangeRate:0}),/CURRENCY_RATE_INVALID/);
});
