import test from 'node:test';
import assert from 'node:assert/strict';
import type {Party,DebtClearingRecord} from '../src/types';
import {generateAccountStatement} from '../src/utils/statementGenerator';
import {clearingLegAmounts} from '../src/utils/clearingDiscounts';
import {businessClearings} from '../src/utils/businessDocumentProjection';
import {renderClearingBody} from '../src/utils/clearingPrintDocument';
import {clearingPdfFilename} from '../src/utils/clearingActions';
const customer={id:'customer-a',name:'Customer',type:'customer',openingBalance:1500,balance:450} as Party;
const supplier={id:'supplier-b',name:'Supplier',type:'supplier',openingBalance:-1600,balance:-580} as Party;
const doc={id:'clr-1',clearingNumber:'CLR-00000001',date:'2026-12-27',createdAt:'2026-12-27T00:00:00Z',transferVersion:3,sourceType:'customer',sourceId:customer.id,targetType:'supplier',targetId:supplier.id,balanceSide:'debit',customerId:customer.id,customerName:customer.name,supplierId:supplier.id,supplierName:supplier.name,creditPartyType:'customer',debitPartyType:'supplier',amount:1000,sourceDiscount:50,targetDiscount:20,customerOldBalance:1500,customerNewBalance:450,supplierOldBalance:-1600,supplierNewBalance:-580,reason:'offset',notes:'',createdBy:'admin'} as DebtClearingRecord;
const reversed={...doc,id:'clr-2',reversesId:doc.id,balanceSide:'credit',customerId:supplier.id,customerName:supplier.name,supplierId:customer.id,supplierName:customer.name,creditPartyType:'supplier',debitPartyType:'customer'} as DebtClearingRecord;
test('statement and printed clearing show each actual settlement amount, not one shared principal',()=>{
 assert.deepEqual(clearingLegAmounts(doc),{sourceDiscount:50,targetDiscount:20,sourceTotal:1050,targetTotal:1020,debit:1020,credit:1050,debitDiscount:20,creditDiscount:50,journalTotal:1070});
 const c=generateAccountStatement({party:customer,invoices:[],debtClearings:[doc]});
 const s=generateAccountStatement({party:supplier,invoices:[],debtClearings:[doc]});
 assert.equal(c.closingBalance,450);assert.equal(s.closingBalance,-580);
 assert.equal(c.rows.find(r=>r.type==='clearance')?.credit,1050);
 assert.equal(s.rows.find(r=>r.type==='clearance')?.debit,1020);
 const html=renderClearingBody(doc,'ILS');
 for(const text of ['الخصم المستقل','1050.00','1020.00','1070.00','5299','4299'])assert.ok(html.includes(text));
 assert.match(renderClearingBody(reversed,'ILS'),/عكس خصم مسموح به/);
 assert.match(renderClearingBody(reversed,'ILS'),/عكس خصم مكتسب/);
});
test('reversal must match exact discounted legs before statement projection hides it',()=>{
 assert.deepEqual(businessClearings([doc,reversed]),[]);
 assert.equal(businessClearings([doc,{...reversed,sourceDiscount:49}]).length,2);
 assert.equal(generateAccountStatement({party:customer,invoices:[],debtClearings:[doc,reversed]}).closingBalance,1500);
 assert.equal(generateAccountStatement({party:supplier,invoices:[],debtClearings:[doc,reversed]}).closingBalance,-1600);
});
test('legacy records without discounts retain their two equal legs',()=>{
 const legacy={...doc,transferVersion:2 as const,sourceDiscount:undefined,targetDiscount:undefined};
 assert.equal(clearingLegAmounts(legacy).debit,1000);
 assert.equal(clearingLegAmounts(legacy).credit,1000);
 assert.doesNotMatch(renderClearingBody(legacy,'ILS'),/الخصم المستقل|5299|4299/);
});

test('original and replacement clearing print exactly the same reference and filename, without exposing internal journal identifiers',()=>{
 for(const clearingNumber of ['CLR-00000009','CLR-2026-009']){
  const original={...doc,clearingNumber,journalEntryId:'entry-internal-original',journalEntryNumber:'JV-'+clearingNumber};
  const firstEdit={...original,id:'internal-edit-1',replacesId:original.id,journalEntryId:'entry-internal-edit-1',journalEntryNumber:'JV-'+clearingNumber+'-EDIT-0016055b-8a8b-4975-88c3-2ae584dbc1c2'};
  const secondEdit={...firstEdit,id:'internal-edit-2',replacesId:firstEdit.id,journalEntryId:'entry-internal-edit-2',journalEntryNumber:'JV-'+clearingNumber+'-EDIT-aaabbbcc-1111-2222-3333-444455556666'};
  const html=renderClearingBody(original,'ILS');
  for(const record of [original,firstEdit,secondEdit,{...secondEdit,journalEntryNumber:undefined}]){
   assert.equal(renderClearingBody(record,'ILS'),html);
   assert.equal(clearingPdfFilename(record),clearingPdfFilename(original));
   const statement=generateAccountStatement({party:customer,invoices:[],debtClearings:[record]});
   assert.equal(statement.rows.find(r=>r.type==='clearance')?.referenceNumber,clearingNumber);
  }
  assert.ok(html.includes(`<bdi>JV-${clearingNumber}</bdi>`));
  assert.ok(html.includes(`<span dir="ltr">${clearingNumber}</span>`));
  assert.doesNotMatch(html,/-EDIT-|-REV-|entry-internal|aaabbbcc/);
  const reversal={...reversed,clearingNumber,journalEntryNumber:'JV-'+clearingNumber+'-REV-reversal-internal'};
  const reversalHtml=renderClearingBody(reversal,'ILS','قيد عكسي');
  assert.ok(reversalHtml.includes(`<bdi>JV-${clearingNumber}</bdi>`));
  assert.doesNotMatch(reversalHtml,/-REV-|reversal-internal/);
  assert.match(reversalHtml,/قيد عكسي/);
  assert.match(firstEdit.journalEntryNumber,/-EDIT-/);
 }
});
