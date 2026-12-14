import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {summarizePostedInvoiceFinancialEvidence}
 from '../local-server/invoice-financial-evidence.mjs';

const id='inv-pos-1797198120234-pj9yg';
const invoice={
 id,invoiceNumber:'INV-00001178',date:'2026-12-09',
 totalAmount:210090,baseTotalAmount:210090,
 remainingAmount:210090,baseRemainingAmount:210090,paidAmount:0,
 customerId:'pt-1791153567101',items:[
  {itemId:'inv-1791053010826',quantity:7000,unitPrice:30,total:210000},
  {itemId:'another',quantity:1,unitPrice:90,total:90}
 ]
};
const sale={record_id:'je-pos-1',value:{
 id:'je-pos-1',referenceId:id,referenceType:'pos_invoice',
 lines:[{accountCode:'1201',debit:210090,credit:0},
        {accountCode:'4101',debit:0,credit:210090}]
}};
const cogs={record_id:'je-cogs-1',value:{
 id:'je-cogs-1',referenceId:id,referenceType:'cogs',
 lines:[{accountCode:'5101',debit:14018,credit:0},
        {accountCode:'1301',debit:0,credit:14018}]
}};
const movement=(itemId,quantity,price=2,owner=id)=>({
 record_id:'sm-'+itemId,value:{
  id:'sm-'+itemId,sourceInvoiceId:owner,
  itemId,type:'out_sale',quantity,unitPrice:price,
  totalValue:quantity*price
 }
});
test('original 7000 invoice, 15 physical issue, and overstated cost journal are reported separately',()=>{
 const original=[
  movement('inv-1791053010826',15,2),
  movement('another',1,18)
 ];
 const untouched=structuredClone(original);
 const e=summarizePostedInvoiceFinancialEvidence({
  invoice,journals:[sale,cogs],movements:original,
  partyRecord:{record_id:invoice.customerId,version:12,value:{id:invoice.customerId,balance:210090}}
 });
 assert.equal(e.sourceInvoiceTotal,210090);
 assert.equal(e.sourceInvoiceOutstanding,210090);
 assert.equal(e.linkedAccountEvidence.receivable1201NetDebit,210090);
 assert.equal(e.linkedAccountEvidence.sales4101NetCredit,210090);
 assert.equal(e.linkedAccountEvidence.cost5101NetDebit,14018);
 assert.equal(e.linkedAccountEvidence.inventory1301NetCredit,14018);
 assert.equal(e.exactOwnedStock.totalCostOfPhysicalIssues,48);
 assert.equal(e.differenceBetweenPostedCOGSAndPhysicalIssues,13970);
 assert.deepEqual(e.exactOwnedStock.perItemQuantities,[
  {itemId:'inv-1791053010826',quantity:15},
  {itemId:'another',quantity:1}
 ]);
 assert.equal(e.party.cachedBalance,210090);
 assert.equal(e.party.evidenceForOtherPartyDocuments,'not_assessed');
 assert.equal(e.correctionAuthorized,false);
 assert.equal(e.readOnly,true);
 assert.deepEqual(original,untouched);
});

test('public invoice number from a different immutable owner is not counted',()=>{
 const foreign=movement('inv-1791053010826',7000,2,'another-invoice');
 const result=summarizePostedInvoiceFinancialEvidence({
  invoice,journals:[sale,cogs],movements:[foreign]
 });
 assert.equal(result.exactOwnedStock.movementCount,0);
 assert.equal(result.exactOwnedStock.totalCostOfPhysicalIssues,0);
 assert.equal(result.party.cachedBalance,null);
 assert.equal(result.correctionAuthorized,false);
});

test('malformed journal amounts cannot authorize corrections or produce misleading sums',()=>{
 const bad={...sale,value:{...sale.value,lines:[{accountCode:'1201',debit:'NaN',credit:0}]}};
 const e=summarizePostedInvoiceFinancialEvidence({
  invoice,journals:[bad,cogs],movements:[movement('inv-1791053010826',15)]
 });
 assert.equal(e.invalidJournalLine,true);
 assert.equal(e.linkedAccountEvidence.receivable1201NetDebit,null);
 assert.equal(e.differenceBetweenPostedCOGSAndPhysicalIssues,null);
 assert.equal(e.correctionAuthorized,false);
});

test('reconciliation route remains admin-only read-only and UI shows both accounting ledgers',()=>{
 const audit=readFileSync(new URL('../local-server/invoice-revision-case-audit.mjs',import.meta.url),'utf8');
 const server=readFileSync(new URL('../local-server/server.mjs',import.meta.url),'utf8');
 const ui=readFileSync(new URL('../src/components/InvoiceRevisionAuditQuickCheck.tsx',import.meta.url),'utf8');
 const idx=server.indexOf("url.pathname==='/api/v1/admin/invoices/reconciliation'");
 assert.ok(idx>0);
 assert.match(server.slice(idx,idx+320),/if\(!access\?\.admin\)/);
 assert.match(audit,/BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY/);
 assert.match(audit,/financialEvidence:summarizePostedInvoiceFinancialEvidence/);
 assert.match(ui,/مطابقة القيد المالي وتكلفة المخزون/);
 assert.match(ui,/differenceBetweenPostedCOGSAndPhysicalIssues/);
 assert.doesNotMatch(ui,/method:'POST'/);
});
