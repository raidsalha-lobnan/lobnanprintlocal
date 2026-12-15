import test from 'node:test';
import assert from 'node:assert/strict';
import {assessInvoiceCardProjection} from '../invoice-card-projection-readonly.mjs';

const owner='private-synthetic-party';
const inv=(id,total)=>({record_id:id,value:{
 id,customerId:owner,isAccountingPosted:true,baseTotalAmount:total,
 totalAmount:total,paidAmount:0,currency:'ILS',exchangeRate:1,
 counterpartyType:'customer'
}});
const j=(id,total)=>({record_id:'j-'+id,value:{
 referenceId:id,referenceType:'pos_invoice',
 lines:[{accountCode:'1201',debit:total,credit:0},
 {accountCode:'4101',debit:0,credit:total}]
}});
const a=inv('invoice-a',500),b=inv('invoice-b',540);
const input={
 invoiceRow:b,
 partyRow:{record_id:owner,value:{
   type:'customer',balance:158,openingBalance:342,openingBalanceType:'credit'
 }},
 ownedInvoices:[a,b],ownedJournals:[j('invoice-a',500),j('invoice-b',540)]
};

test('credit opening plus two posted invoices demonstrates an invoice-sized candidate, never write authority',()=>{
 const before=JSON.stringify(input);
 const r=assessInvoiceCardProjection(input);
 assert.equal(r.storedOpeningIsCredit,true);
 assert.equal(r.postedCustomerInvoiceCount,2);
 assert.equal(r.comparisonPossible,true);
 assert.equal(r.projectedCardMinusStoredEqualsCurrentInvoice,true);
 assert.equal(r.projectedCardMatchesStoredCard,false);
 assert.equal(r.isProofForAccountingMutation,false);
 assert.equal(r.readyForAutomaticCorrection,false);
 assert.equal(JSON.stringify(input),before);
 const result=JSON.stringify(r);
 for(const secret of [owner,'invoice-a','invoice-b','342','500','540','158']){
   assert.equal(result.includes(secret),false);
 }
});
test('negative historical signed opening is never inverted or counted twice',()=>{
 const neg={...input,partyRow:{record_id:owner,value:{
   type:'customer',balance:158,openingBalance:-342,openingBalanceType:'credit'
 }}};
 const r=assessInvoiceCardProjection(neg);
 assert.equal(r.projectedCardMinusStoredEqualsCurrentInvoice,true);
});
test('standalone voucher, child, external document or unattributed ledger blocks comparison',()=>{
 for(const patch of [
  {vouchers:[{record_id:'v1',value:{type:'receipt'}}]},
  {childPartyCount:1},
  {otherDocumentCount:1},
  {directPartyJournalCount:1}
 ]){
  const r=assessInvoiceCardProjection({...input,...patch});
  assert.equal(r.comparisonPossible,false);
  assert.equal(r.projectedCardMinusStoredEqualsCurrentInvoice,null);
  assert.equal(r.readyForAutomaticCorrection,false);
 }
});
test('invoice paid amount or unapproved correction blocks comparison',()=>{
 const paid={...a,value:{...a.value,paidAmount:5}};
 const r=assessInvoiceCardProjection({...input,ownedInvoices:[paid,b]});
 assert.equal(r.invoicesWithRecordedPaymentCount,1);
 assert.equal(r.comparisonPossible,false);
 const correction={record_id:'bad-correction',value:{
  referenceId:'invoice-b',referenceType:'invoice_correction',
  approvedRevision:false,internalCorrection:false,
  lines:[{accountCode:'1201',debit:0,credit:5},
   {accountCode:'4101',debit:5,credit:0}]
 }};
 const bad=assessInvoiceCardProjection({...input,ownedJournals:[
   j('invoice-a',500),j('invoice-b',540),correction]});
 assert.equal(bad.invalidInvoiceLedgerCount,1);
 assert.equal(bad.comparisonPossible,false);
});
test('unposted invoice with no ledger is excluded, but financed draft is blocked',()=>{
 const draft={record_id:'draft',value:{
  id:'draft',customerId:owner,isAccountingPosted:false,
  workflowStatus:'quotation',paidAmount:0
 }};
 const clean=assessInvoiceCardProjection({...input,ownedInvoices:[a,b,draft]});
 assert.equal(clean.comparisonPossible,true);
 assert.equal(clean.excludedUnpostedInvoiceCount,1);
 const financed=assessInvoiceCardProjection({...input,ownedInvoices:[
  a,b,{...draft,value:{...draft.value,paidAmount:7}}]});
 assert.equal(financed.invalidInvoiceLedgerCount,1);
 assert.equal(financed.comparisonPossible,false);
});
