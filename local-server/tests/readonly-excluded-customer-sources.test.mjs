import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyExcludedCustomerSources} from '../readonly-excluded-customer-sources.mjs';

const pid='customer-private-synthetic';
const iid='invoice-private-synthetic';
const makeJ=(record_id,value)=>({record_id,value});
const opening=makeJ('opening-secret',{
 referenceType:'party_opening',partyOpeningVersion:1,
 openingSources:[{partyId:pid,type:'customer',signedMinor:-34200}],
 lines:[
  {accountCode:'1201',counterpartyId:pid,debit:0,credit:342},
  {accountCode:'3190',debit:342,credit:0}
 ]});
const manual=makeJ('manual-secret',{
 referenceType:'manual_journal',referenceId:pid,
 lines:[
  {accountCode:'1201',counterpartyId:pid,debit:540,credit:0},
  {accountCode:'4101',debit:0,credit:540}
 ]});
const doc={entity:'printOrders',record_id:'job-secret',value:{
 associatedInvoiceId:iid,totalPrice:120
}};
const input={partyId:pid,ownedInvoiceIds:[iid],targetInvoiceAmount:540,
 signedOpening:-342,otherDocuments:[doc],
 directPartyJournals:[opening,manual]};

test('classifies opening and other party journal without exposing identifiers or money',()=>{
 const r=classifyExcludedCustomerSources(input);
 assert.equal(r.otherDocumentCount,1);
 assert.equal(r.directPartyJournalCount,2);
 assert.equal(r.otherDocumentKinds[0].kind,'printOrders');
 assert.equal(r.otherDocumentKinds[0].linkedToOneOfCustomersInvoices,true);
 assert.equal(r.otherDocumentKinds[0].standaloneJournalCount,0);
 assert.equal(r.directPartyJournalKinds[0].kind,'party_opening');
 assert.equal(r.directPartyJournalKinds[0].partyOpeningVersion,1);
 assert.equal(r.directPartyJournalKinds[0].isBalanced,true);
 assert.equal(r.directPartyJournalKinds[0].party1201EqualsSignedOpening,true);
 assert.equal(r.directPartyJournalKinds[0].openingSourceMatchesPartyAllocated1201,true);
 assert.equal(r.directPartyJournalKinds[1].kind,'manual_journal');
 assert.equal(r.directPartyJournalKinds[1].party1201EqualsCurrentInvoice,true);
 assert.equal(r.directPartyJournalKinds[1].isBalanced,true);
 assert.equal(r.readyForAutomaticCorrection,false);
 assert.equal(r.isProofForAccountingMutation,false);
 const json=JSON.stringify(r);
 for(const secret of [pid,iid,'job-secret','opening-secret','manual-secret','540','342','120']){
  assert.equal(json.includes(secret),false);
 }
});

test('another document journal cannot be mistaken for proof of an unposted receipt',()=>{
 const journal=makeJ('j-document',{referenceType:'payment',
  referenceId:'job-secret',lines:[
   {accountCode:'1201',debit:8,credit:0},
   {accountCode:'4101',debit:0,credit:8}
  ]});
 const r=classifyExcludedCustomerSources({...input,documentJournals:[journal]});
 assert.equal(r.otherDocumentKinds[0].standaloneJournalCount,1);
 assert.equal(r.otherDocumentKinds[0].standaloneJournalWith1201Count,1);
 assert.equal(r.readyForAutomaticCorrection,false);
});

test('unbalanced manual journal or unidentified receivable attribution is never accepted',()=>{
 const bad=makeJ('bad',{referenceType:'manual_journal',referenceId:pid,
  lines:[{accountCode:'1201',debit:540,credit:0}]});
 const r=classifyExcludedCustomerSources({...input,directPartyJournals:[bad]});
 assert.equal(r.directPartyJournalKinds[0].isBalanced,false);
 assert.equal(r.directPartyJournalKinds[0].partyAllocated1201LineCount,0);
 assert.equal(r.directPartyJournalKinds[0].unattributed1201LineCount,1);
 assert.equal(r.directPartyJournalKinds[0].party1201EqualsCurrentInvoice,false);
 assert.equal(r.readyForAutomaticCorrection,false);
});
