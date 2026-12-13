import test from 'node:test';
import assert from 'node:assert/strict';
import {planWorkshopAdvanceInvoiceAllocation} from '../workshop-advance-allocation.mjs';

const amount=30,invoiceTotal=100;
const row=(record_id,value,version=1)=>({record_id,version,value});
const order=row('job-1',{
 id:'job-1',orderNumber:'JOB-2026-0001',customerId:'customer-1',
 customerName:'Client',status:'ready',createdAt:'2026-12-13',
 associatedInvoiceId:undefined,
 totalPrice:0,depositPaid:0,remainingBalance:0,unitCost:0
},3);
const voucher=row('vch-1',{
 id:'vch-1',voucherNumber:'RCT-00000001',type:'receipt',
 partyType:'customer',partyId:'customer-1',partyName:'Client',
 accountCode:'1201',treasuryAccountCode:'CASH-1101',paymentMethod:'cash',
 amount,baseAmount:amount,currency:'ILS',exchangeRate:1,
 workshopOrderId:'job-1',workshopAdvanceVersion:1
},2);
const invoice=row('inv-1',{
 id:'inv-1',invoiceNumber:'INV-00000001',type:'pos',isOfficial:true,
 isAccountingPosted:true,postedAt:'2026-12-13T18:00:00Z',
 workflowStatus:'ready',customerId:'customer-1',currency:'ILS',exchangeRate:1,
 totalAmount:invoiceTotal,baseTotalAmount:invoiceTotal,
 paidAmount:0,basePaidAmount:0,remainingAmount:invoiceTotal,
 baseRemainingAmount:invoiceTotal,cashPaidAmount:0,bankPaidAmount:0,
 receiptVoucherTotalBase:0,status:'unpaid',paymentStatus:'credit'
},4);
const receiptJournal=row('je-receipt-vch-1',{
 id:'je-receipt-vch-1',referenceId:'vch-1',referenceType:'receipt',
 lines:[{accountCode:'1101',debit:30,credit:0},
  {accountCode:'1201',debit:0,credit:30}]
});
const saleJournal=row('je-pos-sale-inv-1',{
 id:'je-pos-sale-inv-1',referenceId:'inv-1',referenceType:'pos_invoice',
 lines:[{accountCode:'1201',debit:100,credit:0},
  {accountCode:'4101',debit:0,credit:100}]
});
const treasury=row('treasury-cash-main',{
 accountCode:'CASH-1101',type:'cash_box',transactions:[{
 id:'tx-receipt-vch-1',referenceId:'vch-1',referenceType:'receipt',
 type:'deposit',currency:'ILS',amount:30,baseAmount:30
 }]
});
const make=()=>({
 orderRow:structuredClone(order),voucherRow:structuredClone(voucher),
 invoiceRow:structuredClone(invoice),receiptJournalRows:[structuredClone(receiptJournal)],
 saleJournalRows:[structuredClone(saleJournal)],treasuryRows:[structuredClone(treasury)],
 otherInvoiceReceiptRows:[],correctionRows:[],expectedOrderVersion:3,
 expectedVoucherVersion:2,expectedInvoiceVersion:4,
 commandId:'workshop-allocate-vch-1',
 proof:'a'.repeat(64),now:'2026-12-13T20:30:00Z'
});
const denied=fixture=>assert.throws(
 ()=>planWorkshopAdvanceInvoiceAllocation(fixture),
 /WORKSHOP_ALLOCATION_|WORKSHOP_ADVANCE_|UNBALANCED_JOURNAL/);

test('a verified advance links to the SAME already-posted invoice, without new cash, journal or revenue',()=>{
 const fixture=make(),saved=structuredClone(fixture);
 const plan=planWorkshopAdvanceInvoiceAllocation(fixture);
 assert.deepEqual(fixture,saved,'pure planner cannot mutate source');
 assert.deepEqual(plan.changes.map(c=>c.entity),['vouchers','printOrders','invoices']);
 assert.deepEqual(plan.changes.map(c=>c.expectedVersion),[2,3,4]);
 const v=plan.changes[0].value,j=plan.changes[1].value,i=plan.changes[2].value;
 assert.equal(v.referenceInvoiceId,'inv-1');
 assert.equal(v.id,'vch-1');assert.equal(v.amount,30);
 assert.equal(j.id,'job-1');assert.equal(j.associatedInvoiceId,'inv-1');
 assert.equal(j.depositPaid,0);
 assert.equal(i.id,'inv-1');assert.equal(i.invoiceNumber,'INV-00000001');
 assert.equal(i.paidAmount,30);assert.equal(i.basePaidAmount,30);
 assert.equal(i.remainingAmount,70);assert.equal(i.baseRemainingAmount,70);
 assert.equal(i.receiptVoucherTotalBase,30);
 assert.equal(i.paymentStatus,'partially_paid_cash');
 assert.ok(!plan.changes.some(c=>['journalEntries','treasuries','parties','accounts','inventory'].includes(c.entity)));
});

test('full amount allocation reports paid without additional receipt or cash transaction',()=>{
 const f=make();f.voucherRow.value.amount=100;f.voucherRow.value.baseAmount=100;
 f.receiptJournalRows[0].value.lines[0].debit=100;
 f.receiptJournalRows[0].value.lines[1].credit=100;
 f.treasuryRows[0].value.transactions[0].amount=100;
 f.treasuryRows[0].value.transactions[0].baseAmount=100;
 const plan=planWorkshopAdvanceInvoiceAllocation(f);
 assert.equal(plan.changes[2].value.remainingAmount,0);
 assert.equal(plan.changes[2].value.status,'paid');
 assert.equal(plan.changes[2].value.paymentStatus,'paid_cash');
});
test('never allocate overpayments, mixed currency, stale versions or invoice previously paid',()=>{
 for(const edit of [
  f=>{f.expectedInvoiceVersion=3},
  f=>{f.orderRow.version=4},
  f=>{f.voucherRow.value.amount=101},
  f=>{f.invoiceRow.value.paidAmount=10;f.invoiceRow.value.remainingAmount=90},
  f=>{f.invoiceRow.value.receiptVoucherTotalBase=10},
  f=>{f.invoiceRow.value.currency='USD'},
  f=>{f.invoiceRow.value.isAccountingPosted=false},
  f=>{f.invoiceRow.value.customerId='different'},
  f=>{f.invoiceRow.value.printJobId='other-job'},
  f=>{f.voucherRow.value.referenceInvoiceId='other-invoice'},
  f=>{f.orderRow.value.associatedInvoiceId='another-invoice'},
  f=>{f.orderRow.value.totalPrice=100},
  f=>{f.orderRow.value.status='cancelled'},
  f=>{f.otherInvoiceReceiptRows=[{value:{id:'old'}}]},
  f=>{f.correctionRows=[{value:{id:'correction'}}]},
  f=>{f.receiptJournalRows=[]},
  f=>{f.saleJournalRows=[]},
  f=>{f.treasuryRows=[]},
  f=>{f.receiptJournalRows[0].value.lines[0].debit=20},
  f=>{f.saleJournalRows[0].value.lines[0].debit=90},
  f=>{f.treasuryRows[0].value.transactions[0].baseAmount=20}
 ]){
  const f=make();edit(f);denied(f);
 }
});
