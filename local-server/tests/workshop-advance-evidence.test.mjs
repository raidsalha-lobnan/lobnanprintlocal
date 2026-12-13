import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyWorkshopAdvanceEvidence,verifyWorkshopAdvanceReversalEvidence} from '../workshop-advance-evidence.mjs';

const order={record_id:'job-2026-1',value:{
 id:'job-2026-1',orderNumber:'JOB-2026-0001',
 customerId:'party-1',customerName:'Customer',status:'design',
 unitCost:0,totalPrice:0,depositPaid:0,remainingBalance:0,
 items:[{itemId:'paper-1',itemName:'Poster'}]
}};
const voucher={id:'vch-1',type:'receipt',partyType:'customer',
 partyId:'party-1',partyName:'Customer',accountCode:'1201',
 paymentMethod:'cash',treasuryAccountCode:'CASH-1101',
 currency:'ILS',exchangeRate:1,amount:20,baseAmount:20,
 workshopOrderId:'job-2026-1',workshopAdvanceVersion:1};
const denies=(v,r=order)=>assert.throws(
 ()=>verifyWorkshopAdvanceEvidence(v,r),/WORKSHOP_ADVANCE_/);

test('ordinary existing receipts stay unchanged and tagged workshop advance has verified identity',()=>{
 assert.equal(verifyWorkshopAdvanceEvidence({...voucher,workshopOrderId:undefined,workshopAdvanceVersion:undefined},null),false);
 assert.equal(verifyWorkshopAdvanceEvidence(voucher,order),true);
});
test('reject spoofed client customer, invoice links, FX, discount, bank and omitted provenance',()=>{
 for(const change of [
  {workshopOrderId:'job-other'},{workshopOrderId:undefined},
  {workshopAdvanceVersion:undefined},{workshopAdvanceVersion:2},
  {partyId:'other'},{partyName:'other'},{accountCode:'4102'},
  {currency:'USD'},{exchangeRate:3.5},{baseAmount:70},
  {paymentMethod:'bank_transfer'},{treasuryAccountCode:'CASH-1102'},
  {discountAmount:1},{referenceInvoiceId:'inv1'},
  {relatedDocType:'print_order'},{relatedDocId:'job-2026-1'},
  {subCustomerId:'child1'},{paymentPurpose:'refund_existing_credit'},
 ])denies({...voucher,...change});
});
test('reject unknown, cancelled, linked or historical financially nonzero print tickets',()=>{
 denies(voucher,null);
 for(const change of [
  {associatedInvoiceId:'inv1'},{status:'cancelled'},{status:'delivered'},
  {customerId:'other'},{customerName:'other'},{isOfficial:false},
  {orderNumber:'TEMP-JOB-job-2026-1'},
  {totalPrice:100},{depositPaid:10},{remainingBalance:90},{unitCost:3},
 ])denies(voucher,{...order,value:{...order.value,...change}});
});

test('workshop refund evidence proves unallocated and explicitly allocated originals',()=>{
 const plain={...voucher};
 assert.equal(verifyWorkshopAdvanceReversalEvidence(plain,order),true);
 const allocationId='workshop-allocate-'+('a'.repeat(40));
 const linkedVoucher={...plain,referenceInvoiceId:'inv-linked-1',
  workshopAdvanceAllocationId:allocationId,
  workshopAdvanceAllocationProof:'b'.repeat(64),
  workshopAdvanceAppliedAt:'2026-12-13T20:30:00Z'};
 const linkedOrder={...order,value:{...order.value,
  associatedInvoiceId:'inv-linked-1',
  workshopAdvanceAllocationId:allocationId}};
 const linkedInvoice={record_id:'inv-linked-1',value:{
  id:'inv-linked-1',customerId:'party-1',
  isOfficial:true,isAccountingPosted:true,
  workshopAdvanceVoucherId:voucher.id,
  workshopAdvanceAllocationId:allocationId
 }};
 assert.equal(verifyWorkshopAdvanceReversalEvidence(
  linkedVoucher,linkedOrder,linkedInvoice),true);
 for(const bad of [
  {...linkedVoucher,referenceInvoiceId:'another-invoice'},
  {...linkedVoucher,workshopAdvanceAllocationId:'forged'},
  {...linkedVoucher,workshopAdvanceAllocationProof:'invalid'},
  {...linkedVoucher,workshopAdvanceAppliedAt:'invalid'}
 ])assert.throws(()=>verifyWorkshopAdvanceReversalEvidence(
   bad,linkedOrder,linkedInvoice),/WORKSHOP_ADVANCE_REVERSAL_/);
 assert.throws(()=>verifyWorkshopAdvanceReversalEvidence(
  linkedVoucher,order,linkedInvoice),/WORKSHOP_ADVANCE_REVERSAL_/);
 assert.throws(()=>verifyWorkshopAdvanceReversalEvidence(
  linkedVoucher,linkedOrder,{...linkedInvoice,value:{
   ...linkedInvoice.value,workshopAdvanceVoucherId:'other'
  }}),/WORKSHOP_ADVANCE_REVERSAL_/);
});
