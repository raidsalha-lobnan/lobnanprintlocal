import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {verifyOneCaseCustomerCardCacheEvidence,CASE,COMMAND_ID} from '../one-case-customer-card-repair.mjs';

const pid='private-customer',iid='historical-invoice';
const money=(v)=>({accountCode:'1201',counterpartyId:pid,debit:v,credit:0});
const sale=(id,v)=>({
 record_id:'j-'+id,value:{referenceId:id,referenceType:'pos_invoice',
 lines:[money(v),{accountCode:'4101',debit:0,credit:v}]}
});
const invoice=(id,amount)=>({
 record_id:id,version:2,value:{
  id,invoiceNumber:id===iid?CASE.invoiceNumber:'INV-SYNTHETIC',
  customerId:pid,isAccountingPosted:true,
  currency:'ILS',paymentMethod:'credit',
  totalAmount:amount,baseTotalAmount:amount,
  paidAmount:0,basePaidAmount:0,remainingAmount:amount,
  exchangeRate:1,counterpartyType:'customer'
 }});
const target=invoice(iid,540);
const others=Array.from({length:37},(_,i)=>
 invoice('other-invoice-'+i,i===36?514:280));
const all=[target,...others];
const ar=all.map(x=>sale(x.record_id,x.value.totalAmount));
const opening={record_id:'opening-event-journal',value:{
 referenceType:'party_opening',partyOpeningVersion:1,
 openingSources:[{partyId:pid,type:'customer',signedMinor:-34200}],
 lines:[{accountCode:'1201',counterpartyId:pid,debit:0,credit:342},
 {accountCode:'3190',debit:342,credit:0}]
}};
const clearing={record_id:'clearing-event-journal',value:{
 referenceType:'clearance',referenceId:'clearing-document',
 lines:[{accountCode:'1201',counterpartyId:pid,debit:0,credit:5534},
 {accountCode:'2190',debit:5534,credit:0}]
}};
const party={record_id:pid,version:62,value:{
 id:pid,type:'customer',code:'CUST-0007',balance:4718,
 openingBalance:342,openingBalanceType:'credit',name:'Synthetic party'
}};
const invoiceEvents=[
 {sequence:2,changes:[{entity:'invoices',id:iid,version:1,value:{totalAmount:999}}]},
 {sequence:3,changes:[{entity:'invoices',id:iid,version:2,value:target.value}]}
];
const events=[
 {sequence:1,changes:[{entity:'parties',id:pid,version:1,value:{balance:-342}}]},
 ...invoiceEvents,
 {sequence:4,changes:[
 {entity:'journalEntries',id:clearing.record_id,value:clearing.value},
 {entity:'parties',id:pid,version:20,value:{balance:-5876}}
 ]},
 {sequence:5,changes:[{entity:'parties',id:pid,version:62,value:{balance:4718}}]}
];
const doc={entity:'debtClearings',record_id:'clearing-document',value:{
 id:'clearing-document',partyId:pid,amount:5534
}};
const fixture={
 invoiceRow:target,partyRow:party,ownedInvoices:all,
 invoiceJournals:ar,otherDocuments:[doc],extraJournals:[opening,clearing],
 allVouchers:[],events,arAccounts:[{
 record_id:'account-1201',value:{type:'asset',code:'1201',balance:5258}}],
 allParties:[party]
};
test('strict verified one-case candidate equals one missing invoice amount',()=>{
 const original=JSON.stringify(fixture);
 const result=verifyOneCaseCustomerCardCacheEvidence(fixture);
 assert.equal(result.approved,true);
 assert.equal(result.adjustmentCents,54000);
 assert.equal(result.afterCents,525800);
 assert.equal(result.beforeCents,471800);
 assert.equal(result.invoiceCount,38);
 assert.equal(JSON.stringify(fixture),original);
});
test('rejects any financial change to invoice, clearing, opening or card',()=>{
 const tweak=(name,data)=>{
  assert.throws(()=>verifyOneCaseCustomerCardCacheEvidence(data),
    /CARD_RECONCILE_/,name);
 };
 tweak('card changed',{...fixture,partyRow:{...party,value:{...party.value,balance:4720}}});
 tweak('invoice incomplete',{...fixture,ownedInvoices:all.slice(0,-1)});
 tweak('paid invoice',{...fixture,ownedInvoices:[
  {...target,value:{...target.value,paidAmount:1}},...others]});
 tweak('repeated voucher',{...fixture,allVouchers:[{
  record_id:'voucher-1',value:{type:'receipt',partyId:pid,amount:40}}]});
 tweak('invalid ledger',{...fixture,invoiceJournals:[
  {...ar[0],value:{...ar[0].value,lines:[
   {accountCode:'1201',debit:539,credit:0},
   {accountCode:'4101',debit:0,credit:539}]}},...ar.slice(1)]});
 tweak('clearing already changed',{...fixture,otherDocuments:[{
  ...doc,value:{...doc.value,amount:5533}}]});
 tweak('unproven card event',{...fixture,events:events.map(e=>
  e.sequence!==4?e:{...e,changes:e.changes.filter(c=>c.entity!=='parties')})});
 tweak('control mismatch',{...fixture,arAccounts:[{
  record_id:'account-1201',value:{type:'asset',code:'1201',balance:4718}}]});
 tweak('already corrected',{...fixture,partyRow:{...party,
  value:{...party.value,balanceReconciliations:[{id:COMMAND_ID}]}}});
});
test('local PowerShell launcher requires two explicit confirmations and erases the password',()=>{
 const src=readFileSync(new URL('../../scripts/one-case-customer-card-repair.ps1',import.meta.url),'utf8');
 assert.match(src,/ALL-DEVICES-SYNCED/);
 assert.match(src,/APPROVE-INV-00001178-540/);
 assert.match(src,/Remove-Item Env:PGPASSWORD/);
 assert.doesNotMatch(src,/UPDATE sync_records|DELETE FROM|Invoke-RestMethod/);
});
