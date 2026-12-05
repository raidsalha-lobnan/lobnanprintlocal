import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSupplierPaymentEffects,SUPPLIER_DISCOUNT_NAME} from '../atomic-supplier-payment.mjs';
const row=(id,value)=>({record_id:id,version:1,value});
const fixture=()=>({voucher:{id:'v1',voucherNumber:'PAY-2026-0001',type:'payment',date:'2026-12-02',partyType:'supplier',partyId:'supplier',partyName:'Supplier',accountCode:'2101',treasuryAccountCode:'CASH-1102',paymentMethod:'bank_transfer',amount:950,baseAmount:950,discountAmount:50,baseDiscountAmount:50,currency:'ILS',exchangeRate:1},party:row('supplier',{type:'supplier',name:'Supplier',balance:-1000}),treasury:row('bank',{name:'Bank',accountCode:'CASH-1102',type:'bank_account',status:'active',balance:2000,currencyBalances:{ILS:2000}}),liquid:row('liquid',{code:'1102',type:'asset',balance:2000}),payable:row('ap',{code:'2101',type:'liability',balance:1000}),now:'2026-12-02T12:00:00Z'});
test('supplier settlement credits only the real disbursement and separately recognizes discount',()=>{
 const a=fixture(),c=buildSupplierPaymentEffects(a);
 const get=id=>c.find(x=>x.id===id).value;
 assert.equal(get('supplier').balance,0);assert.equal(get('ap').balance,0);assert.equal(get('bank').balance,1050);assert.equal(get('liquid').balance,1050);
 assert.equal(get('bank').transactions[0].actualAmount,950);
 assert.equal(get('account-supplier-settlement-discount-4299').balance,50);
 assert.deepEqual(c.find(x=>x.entity==='journalEntries').value.lines.map(x=>[x.accountCode,x.debit,x.credit]),[['2101',1000,0],['1102',0,950],['4299',0,50]]);
 assert.equal(a.party.value.balance,-1000);
});
test('zero discount never creates a discount account; existing correct account is reused',()=>{
 const a=fixture();a.voucher.discountAmount=a.voucher.baseDiscountAmount=0;
 assert.equal(buildSupplierPaymentEffects(a).filter(x=>x.entity==='accounts').length,2);
 const b=fixture();b.discountAccount=row('existing',{code:'4299',name:SUPPLIER_DISCOUNT_NAME,type:'revenue',balance:15});
 const c=buildSupplierPaymentEffects(b);assert.equal(c.find(x=>x.id==='existing').value.balance,65);
});
test('rejects exceeding liability, inconsistent rate, conflicting chart account, and wrong party',()=>{
 for(const modify of [a=>a.party.value.balance=-999,a=>a.voucher.baseDiscountAmount=49,a=>a.discountAccount=row('wrong',{code:'4299',name:'Other',type:'revenue',balance:0}),a=>a.voucher.partyType='customer',a=>a.voucher.referenceInvoiceId='purchase',a=>a.treasury.value.status='inactive']){
  const a=fixture();modify(a);assert.throws(()=>buildSupplierPaymentEffects(a));
 }
});
test('permanent cash supplier may pay a PROVEN pre-existing liability only; ordinary child retains own ID',()=>{
 const due=fixture();
 Object.assign(due.party,{record_id:'pt-cash-supplier',value:{id:'pt-cash-supplier',type:'supplier',name:'مورد نقدي',balance:-1000}});
 Object.assign(due.voucher,{partyId:'pt-cash-supplier',partyName:'مورد نقدي',paymentPurpose:'settle_existing_payable',
  amount:200,baseAmount:200,discountAmount:0,baseDiscountAmount:0});
 const changes=buildSupplierPaymentEffects(due);
 assert.equal(changes.find(x=>x.id==='pt-cash-supplier').value.balance,-800);
 assert.equal(changes.find(x=>x.entity==='journalEntries').value.lines[0].counterpartyId,'pt-cash-supplier');
 for(const mutation of [
   x=>delete x.voucher.paymentPurpose,
   x=>x.voucher.paymentPurpose='ordinary_payment',
   x=>x.voucher.amount=x.voucher.baseAmount=1001,
   x=>x.party.value.balance=0,
   x=>x.voucher.discountAmount=x.voucher.baseDiscountAmount=1
 ]){
  const x=fixture();
  Object.assign(x.party,{record_id:'pt-cash-supplier',value:{id:'pt-cash-supplier',type:'supplier',name:'مورد نقدي',balance:-1000}});
  Object.assign(x.voucher,{partyId:'pt-cash-supplier',partyName:'مورد نقدي',paymentPurpose:'settle_existing_payable',
   amount:200,baseAmount:200,discountAmount:0,baseDiscountAmount:0});
  mutation(x);
  assert.throws(()=>buildSupplierPaymentEffects(x),/CASH_SUPPLIER_PAYABLE_NOT_PROVEN/);
 }
 const child=fixture();
 Object.assign(child.party,{record_id:'sub-supplier',value:{id:'sub-supplier',type:'supplier',name:'فرع المورد النقدي',isSubCustomer:true,parentPartyId:'pt-cash-supplier',balance:-1000}});
 Object.assign(child.voucher,{partyId:'sub-supplier',partyName:'فرع المورد النقدي',discountAmount:0,baseDiscountAmount:0});
 assert.equal(buildSupplierPaymentEffects(child).find(x=>x.entity==='journalEntries').value.lines[0].counterpartyId,'sub-supplier');
});
test('foreign currency base amounts and actual treasury balance stay separate',()=>{
 const a=fixture();Object.assign(a.voucher,{currency:'USD',exchangeRate:3.5,amount:270,baseAmount:945,discountAmount:10,baseDiscountAmount:35});a.treasury.value.currencyBalances={USD:500};
 const c=buildSupplierPaymentEffects(a),t=c.find(x=>x.id==='bank').value;
 assert.equal(t.balance,1055);assert.equal(t.currencyBalances.USD,230);assert.equal(c.find(x=>x.id==='supplier').value.balance,-20);
});
