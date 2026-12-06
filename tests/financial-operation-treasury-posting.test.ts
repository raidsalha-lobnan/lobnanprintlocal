import test from 'node:test';
import assert from 'node:assert/strict';
import {assessFinancialChains} from '../local-server/financial-chain-audit.mjs';

const row=(record_id:string,value:any)=>({record_id,value:{id:record_id,...value}});
const lines=(code:string,amount:number,debit=true,party?:string)=>({
 accountCode:code,debit:debit?amount:0,credit:debit?0:amount,
 ...(party?{counterpartyId:party}:{}),
});
const original=()=>{
 const vid='payment-after-purchase',pid='purchase-1';
 const v=row(vid,{voucherNumber:'PAY-00000019',type:'payment',
  postingVersion:2,relatedDocType:'purchase_settlement',relatedDocId:pid,
  partyType:'supplier',partyId:'supplier-1',treasuryAccountCode:'CASH-1102',
  paymentMethod:'bank_transfer',currency:'ILS',exchangeRate:1,
  amount:120,baseAmount:120});
 const j=row('journal-payment',{referenceType:'payment',referenceId:vid,
  lines:[lines('2101',120,true,'supplier-1'),lines('1102',120,false)]});
 const m={referenceId:vid,referenceType:'payment',voucherNumber:'PAY-00000019',
  type:'withdrawal',currency:'ILS',exchangeRate:1,amount:120,
  actualAmount:120,baseAmount:-120};
 const t=row('bank',{accountCode:'CASH-1102',type:'bank_account',transactions:[m]});
 return {v,j,t,m};
};
const audit=(v:any,j:any,t:any)=>assessFinancialChains({
 vouchers:[v],journalEntries:[j],treasuries:t?[t]:[],
 parties:[row('supplier-1',{type:'supplier',code:'SUPP-0001'})]
});

test('later linked supplier payment needs its own treasury movement',()=>{
 const {v,j,t}=original();
 const correct=audit(v,j,t);
 assert.equal(correct.byType.VOUCHER_TREASURY_CARDINALITY,undefined);
 assert.equal(correct.byType.VOUCHER_TREASURY_POSTING_MISMATCH,undefined);
 assert.equal(correct.byType.VOUCHER_PARTY_ALLOCATION_MISMATCH,undefined);
 const missing=audit(v,j,{...t,value:{...t.value,transactions:[]}});
 assert.equal(missing.byType.VOUCHER_TREASURY_CARDINALITY,1);
 const none=audit(v,j,null);
 assert.equal(none.byType.VOUCHER_TREASURY_CARDINALITY,1);
 const duplicate=audit(v,j,{...t,value:{...t.value,transactions:[t.value.transactions[0],t.value.transactions[0]]}});
 assert.equal(duplicate.byType.VOUCHER_TREASURY_CARDINALITY,1);
});

test('independent bank posting must match native and book amounts and GL leg',()=>{
 const {v,j,t,m}=original();
 for(const changed of [
  {baseAmount:-110},{actualAmount:110},{currency:'USD'},
  {referenceType:'purchase'},{type:'deposit'},
  {exchangeRate:1.05}
 ]){
  const modified={...t,value:{...t.value,transactions:[{...m,...changed}]}};
  assert.equal(audit(v,j,modified).byType.VOUCHER_TREASURY_POSTING_MISMATCH,1,
   'altered treasury field '+Object.keys(changed)[0]);
 }
 const alteredJournal={...j,value:{...j.value,lines:[
  lines('2101',120,true,'supplier-1'),lines('1102',110,false),
  lines('5298',10,false)]}};
 assert.equal(audit(v,alteredJournal,t).byType.VOUCHER_TREASURY_POSTING_MISMATCH,1);
 const wrongTreasury={...t,value:{...t.value,accountCode:'CASH-9999'}};
 assert.equal(audit(v,j,wrongTreasury).byType.VOUCHER_TREASURY_POSTING_MISMATCH,1);
});

test('balanced journal with another supplier is still a wrong posting',()=>{
 const {v,j,t}=original();
 const wrong={...j,value:{...j.value,lines:[
  lines('2101',120,true,'different-supplier'),lines('1102',120,false)]}};
 assert.equal(audit(v,wrong,t).byType.VOUCHER_PARTY_ALLOCATION_MISMATCH,1);
 assert.equal(audit(v,j,t).byType.VOUCHER_PARTY_ALLOCATION_MISMATCH,undefined);
});

test('independent customer receipt discount matches cash movement not the AR discount',()=>{
 const rid='receipt-1';
 const v=row(rid,{voucherNumber:'RCT-00000001',type:'receipt',
  partyId:'customer-1',partyType:'customer',accountCode:'1201',
  treasuryAccountCode:'CASH-1101',amount:860,baseAmount:860,
  baseDiscountAmount:9,discountAmount:9,currency:'ILS',exchangeRate:1});
 const j=row('j-receipt',{referenceType:'receipt',referenceId:rid,lines:[
  lines('1101',860,true),lines('5299',9,true),
  lines('1201',869,false,'customer-1')
 ]});
 const m={referenceId:rid,referenceType:'receipt',type:'deposit',
  amount:860,baseAmount:860,currency:'ILS',exchangeRate:1};
 const t=row('cash',{accountCode:'CASH-1101',type:'cash_box',transactions:[m]});
 const data={vouchers:[v],journalEntries:[j],treasuries:[t],
  parties:[row('customer-1',{type:'customer',code:'CUST-0002'})]};
 const originalCheck=assessFinancialChains(data);
 assert.equal(originalCheck.byType.VOUCHER_TREASURY_POSTING_MISMATCH,undefined);
 assert.equal(originalCheck.byType.RECEIPT_AR_MISMATCH,undefined);
 const bad={...t,value:{...t.value,transactions:[{...m,amount:869}]}};
 assert.equal(assessFinancialChains({...data,treasuries:[bad]}).byType.VOUCHER_TREASURY_POSTING_MISMATCH,1);
});

test('verified internal purchase payment still has no extra voucher treasury leg',()=>{
 const pid='pur-test-fixture',vid='vch-'+pid+'-bank';
 const p=row(pid,{supplierId:'supplier-1',counterpartyId:'supplier-1',basePaidAmount:3219,paidAmount:3219});
 const v=row(vid,{type:'payment',partyId:'supplier-1',paymentMethod:'bank_transfer',
  currency:'ILS',exchangeRate:1,amount:3219,baseAmount:3219,
  relatedDocType:'purchase',relatedDocId:pid,voucherNumber:'PAY-PUR-TEST-B',
  treasuryAccountCode:'CASH-1102'});
 const t=row('bank',{accountCode:'CASH-1102',type:'bank_account',transactions:[{
  referenceId:pid,referenceType:'purchase',type:'withdrawal',
  baseAmount:-3219,amount:3219,actualAmount:3219,currency:'ILS',
  exchangeRate:1,voucherNumber:'PAY-PUR-TEST-B'
 }]});
 const j=row('j-purchase',{referenceType:'purchase',referenceId:pid,
  lines:[lines('1301',3219,true),lines('1102',3219,false)]});
 const result=assessFinancialChains({purchases:[p],vouchers:[v],
  journalEntries:[j],treasuries:[t]});
 assert.equal(result.byType.VOUCHER_TREASURY_CARDINALITY,undefined);
 assert.equal(result.byType.VOUCHER_TREASURY_POSTING_MISMATCH,undefined);
 assert.equal(result.verifiedEmbeddedPurchaseVouchers.length,1);
});
