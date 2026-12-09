import test from 'node:test';
import assert from 'node:assert/strict';
import {buildVerifiedInvoiceDeletionPayments} from '../invoice-deletion-payments.mjs';

const iso='2026-12-09T12:00:00.000Z';
function fixture({id='sale-proof-1',paid=20,code='CASH-1101',kind='cash'}={}){
 const bank=kind==='bank';
 const invoice={
  id,invoiceNumber:'INV-2026-0001',customerId:'customer',
  customerName:'Customer',currency:'ILS',exchangeRate:1,
  totalAmount:paid,baseTotalAmount:paid,paidAmount:paid,basePaidAmount:paid,
  paymentMethod:bank?'bank_transfer':'cash',
  ...(bank?{bankTreasuryCode:code,bankPaidAmount:paid}:{cashTreasuryCode:code,cashPaidAmount:paid}),
  items:[]
 };
 const wallet={
  id:'wallet-'+id,version:3,
  value:{
   id:'wallet-'+id,name:'Verified drawer',accountCode:code,
   type:bank?'bank_account':'cash_box',status:'active',
   currency:'ILS',balance:paid+10,currencyBalances:{ILS:paid+10},
   transactions:[{
    id:'tx-pos-'+id+'-'+kind,treasuryId:'wallet-'+id,
    type:'deposit',referenceType:'pos_sale',referenceId:id,
    voucherNumber:invoice.invoiceNumber,
    currency:'ILS',amount:paid,actualAmount:paid,baseAmount:paid,
    exchangeRate:1,date:'2026-12-09'
   }]
  }
 };
 return {
  invoice,paymentDeltas:{[code]:-paid*100},treasuryRows:[wallet],
  vouchers:[],commandId:'delete-'+id,now:iso
 };
}
const run=input=>buildVerifiedInvoiceDeletionPayments(input);

test('confirmed invoice deletion reverses exactly one proven POS cash deposit',()=>{
 const data=fixture();
 const result=run(data);
 assert.equal(result.changes.length,1);
 assert.deepEqual(result.voucherIds,[]);
 const reversal=result.changes[0];
 assert.equal(reversal.entity,'treasuries');
 assert.equal(reversal.id,data.treasuryRows[0].id);
 assert.equal(reversal.expectedVersion,3);
 assert.equal(reversal.value.balance,10);
 assert.deepEqual(reversal.value.currencyBalances,{ILS:10});
 assert.equal(reversal.value.transactions.length,2);
 assert.equal(reversal.value.transactions[0].type,'withdrawal');
 assert.equal(reversal.value.transactions[0].baseAmount,-20);
 assert.equal(reversal.value.transactions[0].originalTransactionId,'tx-pos-sale-proof-1-cash');
 assert.equal(reversal.value.transactions[1].type,'deposit');
});

test('bank tender must match its actual CASH-#### account, not abstract GL 1102',()=>{
 const data=fixture({id:'sale-bank-1',paid:8,code:'CASH-1103',kind:'bank'});
 const result=run(data);
 assert.equal(result.changes[0].value.balance,10);
 assert.equal(result.changes[0].value.transactions[0].originalTransactionId,'tx-pos-sale-bank-1-bank');
 assert.throws(()=>run({...data,paymentDeltas:{'1102':-800}}),
  /INVOICE_DELETE_PAYMENT_REVIEW_REQUIRED/);
});

test('unrecorded, foreign, altered or underfunded tender refuses deletion',()=>{
 const data=fixture();
 assert.throws(()=>run({...data,treasuryRows:[]}),
  /INVOICE_DELETE_PAYMENT_REVIEW_REQUIRED/);
 for(const mutate of [
  row=>{row.value.accountCode='CASH-1103';},
  row=>{row.value.transactions[0].id='tx-unverified';},
  row=>{row.value.transactions[0].referenceId='another-sale';},
  row=>{row.value.transactions[0].baseAmount=19;},
  row=>{row.value.transactions[0].type='withdrawal';},
  row=>{row.value.balance=5;row.value.currencyBalances.ILS=5;},
  row=>{row.value.status='inactive';}
 ]){
  const changed=structuredClone(data);
  mutate(changed.treasuryRows[0]);
  assert.throws(()=>run(changed),/INVOICE_DELETE_PAYMENT_REVIEW_REQUIRED/);
 }
});
