import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {summarizeInvoiceStockQuantityEvidence}
 from '../local-server/invoice-stock-quantity-evidence.mjs';

const invoice={
 id:'inv-pos-1797198120234-pj9yg',invoiceNumber:'INV-00001178',
 date:'2026-12-09',items:[
  {itemId:'inv-1791053010826',category:'print_raw',quantity:15},
  {itemId:'inv-1790637265942',category:'print_raw',quantity:4},
  {itemId:'inv-1791059489235',category:'print_raw',quantity:2}
 ]
};
const owned=(itemId,quantity,type='out_sale')=>({
 record_id:'mov-'+itemId,value:{
  id:'mov-'+itemId,itemId,quantity,type,
  sourceInvoiceId:invoice.id,date:invoice.date,
  referenceNumber:invoice.invoiceNumber
 }
});
test('read-only quantity evidence isolates the exact mismatched item instead of assuming 3 movements are duplicates',()=>{
 const moves=[
  owned('inv-1791053010826',7000),
  owned('inv-1790637265942',4),
  owned('inv-1791059489235',2)
 ];
 const snapshot=structuredClone(moves);
 const result=summarizeInvoiceStockQuantityEvidence(invoice,moves);
 assert.equal(result.mode,'READ_ONLY_QUANTITY_EVIDENCE_UNVERIFIED');
 assert.equal(result.accountingRepairAuthorized,false);
 assert.equal(result.items.length,3);
 const item=result.items.find(r=>r.itemId==='inv-1791053010826');
 assert.equal(item.expectedInvoiceQuantity,15);
 assert.equal(item.explicitQuantity,7000);
 assert.equal(item.rawCandidateQuantity,7000);
 assert.equal(item.matchesRawCandidates,false);
 assert.equal(result.items.find(r=>r.itemId==='inv-1790637265942').matchesRawCandidates,true);
 assert.deepEqual(moves,snapshot,'diagnosis must not mutate movements');
});

test('foreign invoice ID never becomes evidence through a reused public invoice number',()=>{
 const report=summarizeInvoiceStockQuantityEvidence(invoice,[{
  record_id:'foreign',value:{
    itemId:'inv-1791053010826',quantity:7000,type:'out_sale',
    sourceInvoiceId:'another-invoice-id',
    referenceNumber:invoice.invoiceNumber,date:invoice.date
  }}]);
 const row=report.items.find(x=>x.itemId==='inv-1791053010826');
 assert.equal(row.unverifiedMovementCount,1);
 assert.equal(row.explicitQuantity,0);
 assert.equal(report.candidateMovements[0].ownership,'different-invoice-id');
 assert.equal(report.candidateMovements[0].candidate,false);
});

test('legacy number-and-date candidates remain separate and warn on possible duplicate representation',()=>{
 const m=(number,id)=>({record_id:id,value:{
  id,itemId:'inv-1791053010826',quantity:15,
  type:'out_sale',date:invoice.date,referenceNumber:number,
  unitPrice:1,totalValue:15
 }});
 const report=summarizeInvoiceStockQuantityEvidence(invoice,[
  m('TEMP-'+invoice.id,'first'),
  m(invoice.invoiceNumber,'second')
 ]);
 const row=report.items.find(x=>x.itemId==='inv-1791053010826');
 assert.equal(row.legacyCandidateQuantity,30);
 assert.equal(row.possibleDuplicateCount,1);
 assert.equal(row.matchesRawCandidates,false);
 assert.ok(report.warning.includes('legacy duplicates'));
});

test('exclude services and unverified reference-only movement and preserve bounded report',()=>{
 const inv={...invoice,items:[...invoice.items,{itemId:'service',category:'services',quantity:300}]};
 const report=summarizeInvoiceStockQuantityEvidence(inv,[
  {record_id:'unverified',value:{itemId:'inv-1791053010826',
   type:'out_sale',quantity:13,referenceNumber:invoice.invoiceNumber,date:'2010-02-01'}},
  {record_id:'srv',value:{itemId:'service',
   type:'out_sale',quantity:300,sourceInvoiceId:invoice.id}}
 ],{maxItems:2,maxMovements:1});
 assert.equal(report.items.some(i=>i.itemId==='service'),false,'service is not expected as physical inventory, but foreign movements remain in diagnostic totals when truncated');
 assert.equal(report.totalCandidateMovements,2);
 assert.equal(report.candidateMovements.length,1);
 assert.equal(report.truncated,true);
});

test('UI and admin-only audit endpoint expose evidence without altering rejected command',()=>{
 const server=readFileSync(new URL('../local-server/invoice-revision-case-audit.mjs',import.meta.url),'utf8');
 const ui=readFileSync(new URL('../src/components/InvoiceRevisionAuditQuickCheck.tsx',import.meta.url),'utf8');
 assert.match(server,/stockQuantityEvidence:summarizeInvoiceStockQuantityEvidence/);
 assert.match(server,/REPEATABLE READ READ ONLY/);
 assert.doesNotMatch(server,/UPDATE sync_records|DELETE FROM sync_records/);
 assert.match(ui,/مطابقة كميات الأصناف/);
 assert.match(ui,/expectedInvoiceQuantity/);
 assert.match(ui,/candidateMovements/);
 assert.doesNotMatch(ui,/method:'POST'/);
});
