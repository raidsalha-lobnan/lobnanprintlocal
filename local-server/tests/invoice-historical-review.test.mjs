import test from 'node:test';
import assert from 'node:assert/strict';
import {verifiedEmployeeReclassification,verifiedZeroCostSnapshot} from '../invoice-historical-review.mjs';
const line=(accountCode,debit,credit)=>({accountCode,debit,credit});
const invoice={id:'inv',invoiceNumber:'INV-1',customerId:'emp-1',totalAmount:45,paidAmount:0,items:[{itemId:'sku',category:'print_raw',quantity:2}]};
const sales={value:{referenceId:'inv',referenceType:'pos_invoice',lines:[line('1201',45,0),line('4101',0,45)]}};
const reclass={value:{referenceId:'inv',sourceInvoiceNumber:'INV-1',employeeId:'emp-1',referenceType:'counterparty_reclassification',lines:[line('1104',45,0),line('1201',0,45)]}};
test('exact prior employee reclassification is verified; wrong identity or amount reopens',()=>{
 assert.equal(verifiedEmployeeReclassification(invoice,[sales,reclass]),true);
 const bad=structuredClone(reclass);bad.value.employeeId='other';assert.equal(verifiedEmployeeReclassification(invoice,[sales,bad]),false);
 bad.value.employeeId='emp-1';bad.value.lines[0].debit=44;bad.value.lines[1].credit=44;assert.equal(verifiedEmployeeReclassification(invoice,[sales,bad]),false);
});
test('historical zero is not missing cost when explicit evidence still matches all stock quantities and values',()=>{
 const i={...invoice,costPostingEvidence:{version:1,kind:'verified_zero_cost',source:'atomic_pos_stock_movements',totalCost:0,historicalVerified:true,noCOGSJournalNeeded:true,physicalItemCount:1,sourceMovementIds:['sm']}};
 const m={record_id:'sm',value:{id:'sm',sourceInvoiceId:'inv',referenceType:'pos_invoice',type:'out_sale',itemId:'sku',quantity:2,unitPrice:0,totalValue:0,balanceBefore:2,balanceAfter:0}};
 assert.equal(verifiedZeroCostSnapshot(i,[m],[]),true);
 assert.equal(verifiedZeroCostSnapshot(i,[m],[{value:{}}]),false);
 m.value.totalValue=10;assert.equal(verifiedZeroCostSnapshot(i,[m],[]),false);
});
