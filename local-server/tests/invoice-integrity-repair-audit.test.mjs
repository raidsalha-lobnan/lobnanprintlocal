import test from 'node:test';
import assert from 'node:assert/strict';
import {assessInvoiceCostEvidence} from '../invoice-integrity-repair-audit.mjs';
const row=(record_id,value)=>({record_id,version:1,value:{id:record_id,...value}});
function fixture(){
 const invoice=row('i',{invoiceNumber:'INV-1',isAccountingPosted:true,isOfficial:true,date:'2026-12-02',items:[{itemId:'paper',category:'print_raw',quantity:2}],totalAmount:100,baseTotalAmount:100});
 return {invoices:[invoice],journalEntries:[row('sale',{referenceId:'i',referenceType:'pos_invoice',lines:[{accountCode:'1201',debit:100,credit:0},{accountCode:'4101',debit:0,credit:100}]}),row('cost',{referenceId:'i',referenceType:'cogs',lines:[{accountCode:'5101',debit:30,credit:0},{accountCode:'1301',debit:0,credit:30}]})],stockMovements:[row('sm',{sourceInvoiceId:'i',referenceNumber:'INV-1',referenceType:'pos_invoice',type:'out_sale',date:'2026-12-02',itemId:'paper',quantity:2,balanceBefore:7,balanceAfter:5,totalValue:30})]};
}
test('strict repair proposal derives cost only from owned movement and COGS journal',()=>{
 const a=fixture(),r=assessInvoiceCostEvidence(a).cases[0];
 assert.equal(r.category,'metadata_candidate');assert.equal(r.proposal.costPostingEvidence.totalCost,30);assert.equal(r.proposal.costJournalId,'cost');assert.deepEqual(r.proposal.movementIds,['sm']);
 assert.equal(a.invoices[0].value.costPostingEvidence,undefined);
 a.invoices[0].value.costPostingEvidence={...r.proposal.costPostingEvidence,source:'verified_legacy_stock_movements',recovery:{proofHash:r.proposal.proofHash,costJournalId:'cost',movementIds:['sm'],recoveredAt:'2026-12-02'}};
 assert.equal(assessInvoiceCostEvidence(a).cases[0].category,'verified');
});
test('wrong ownership, quantity, COGS, revisions and returns never become repair candidates',()=>{
 for(const change of [
  x=>delete x.stockMovements[0].value.sourceInvoiceId,
  x=>x.stockMovements[0].value.quantity=1,
  x=>x.journalEntries[1].value.lines[0].debit=29,
  x=>x.journalEntries.push(row('revision',{referenceId:'i',referenceType:'invoice_correction'})),
  x=>x.salesReturns=[row('return',{invoiceId:'i'})],
  x=>x.stockMovements[0].value.date='2026-12-01'
 ]){const a=fixture();change(a);assert.notEqual(assessInvoiceCostEvidence(a).cases[0].category,'metadata_candidate');}
});

test('legacy TEMP-id matches only immutable owner and original date, never public invoice number',()=>{
 const a=fixture(),m=a.stockMovements[0].value;delete m.sourceInvoiceId;m.referenceNumber='TEMP-i';
 assert.equal(assessInvoiceCostEvidence(a).cases[0].category,'metadata_candidate');
 m.referenceId='other';assert.notEqual(assessInvoiceCostEvidence(a).cases[0].category,'metadata_candidate');
 delete m.referenceId;m.referenceNumber='INV-1';assert.notEqual(assessInvoiceCostEvidence(a).cases[0].category,'metadata_candidate');
 m.referenceNumber='TEMP-i';m.date='2026-12-01';assert.notEqual(assessInvoiceCostEvidence(a).cases[0].category,'metadata_candidate');
});

test('date-only historical revision closes only with exact original date, journal and quantity',()=>{
 const a=fixture(),i=a.invoices[0].value,m=a.stockMovements[0].value;
 i.tempInvoiceNumber='TEMP-i';i.postedAt='2026-12-01T10:00:00Z';i.paidAmount=0;i.basePaidAmount=0;
 i.statusHistory=[{id:'revision-1',revisionChanges:{date:{previous:'2026-12-01',current:'2026-12-02'}}}];
 delete m.sourceInvoiceId;m.referenceNumber='TEMP-i';m.date='2026-12-01';
 for(const j of a.journalEntries)j.value.date='2026-12-01';
 let r=assessInvoiceCostEvidence(a);assert.equal(r.cases[0].reason,'VERIFIED_HISTORICAL_DATE_CHANGE');assert.equal(r.unresolvedMissing,0);
 m.quantity=1;r=assessInvoiceCostEvidence(a);assert.equal(r.cases[0].category,'review');assert.equal(r.unresolvedMissing,1);
});
