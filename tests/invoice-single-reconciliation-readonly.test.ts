import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {auditInvoiceRevisionCaseReadOnly} from '../local-server/invoice-revision-case-audit.mjs';

const invoiceId='inv-pos-revision-test-001';
const invoice={
 id:invoiceId,invoiceNumber:'INV-00001178',date:'2026-12-09',
 isAccountingPosted:true,warehouse:'main',customerId:'p-1',
 totalAmount:60,baseTotalAmount:60,paidAmount:0,paymentMethod:'credit',
 items:[{itemId:'paper',quantity:2,unitPrice:30,total:60,category:'stationery'}]
};
function fakePool(opts:{missing?:boolean;queryFailure?:boolean}={}){
 const commands:{sql:string;values?:unknown[]}[]=[];
 let releases=0;
 const client={query:async (sql:string,values?:unknown[])=>{
  commands.push({sql,values});
  if(opts.queryFailure && sql.includes("entity='journalEntries'"))throw Error('SIMULATED_READ_ERROR');
  if(sql.includes("entity='invoices'"))return {rows:opts.missing?[]:[{record_id:invoiceId,version:3,value:invoice}]};
  if(sql.includes("entity='journalEntries'"))return {rows:[
    {record_id:'sales-journal-1',version:1,value:{
      referenceId:invoiceId,referenceType:'pos_invoice',
      lines:[{accountCode:'1201',debit:60,credit:0},{accountCode:'4101',debit:0,credit:60}]
    }},
    {record_id:'cost-journal-1',version:1,value:{
      referenceId:invoiceId,referenceType:'cogs',
      lines:[{accountCode:'5101',debit:7,credit:0},{accountCode:'1301',debit:0,credit:7}]
    }}
  ]};
  if(sql.includes("entity='stockMovements'"))return {rows:[]};
  return {rows:[]};
 },release:()=>releases++};
 return {pool:{connect:async()=>client},commands,get releases(){return releases}};
}

test('on-demand invoice audit uses a single read-only transaction, no financial writes',async()=>{
 const f=fakePool();
 const report=await auditInvoiceRevisionCaseReadOnly(f.pool,'lobnan_main',invoiceId);
 assert.equal(report?.invoiceId,invoiceId);
 assert.equal(report?.invoiceNumber,'INV-00001178');
 assert.equal(report?.readOnly,true);
 assert.equal(report?.automaticFinancialRepair,false);
 assert.equal(report?.proposedEditVerified,false);
 assert.equal(report?.evidence?.salesJournalCount,1);
 assert.equal(report?.evidence?.cogsJournalCount,1);
 assert.equal(report?.evidence?.stockMovementCandidateCount,0);
 assert.equal(report?.status,'historical_baseline_needs_review');
 assert.ok(report?.reason);
 assert.deepEqual(f.commands.map(cmd=>cmd.sql.trim().split(/\s+/)[0]),
   ['BEGIN','SELECT','SELECT','SELECT','SELECT','COMMIT']);
 assert.equal(f.commands[4].values?.[1],invoice.customerId);
 assert.equal(f.commands[1].values?.[1],invoiceId);
 assert.equal(f.commands[2].values?.[1],invoiceId);
 assert.equal(f.commands[3].values?.[3],invoiceId);
 assert.equal(f.releases,1);
});

test('read-only invoice audit returns null for absent ID and closes without changes',async()=>{
 const f=fakePool({missing:true});
 assert.equal(await auditInvoiceRevisionCaseReadOnly(f.pool,'lobnan_main',invoiceId),null);
 assert.deepEqual(f.commands.map(c=>c.sql.split(' ')[0]),['BEGIN','SELECT','COMMIT']);
 assert.equal(f.releases,1);
});

test('invalid invoice ID is rejected before acquiring a PostgreSQL client',async()=>{
 let used=false;
 await assert.rejects(auditInvoiceRevisionCaseReadOnly({connect:()=>{used=true;}} as any,
   'lobnan_main','INV-123; DROP TABLE'),/INVOICE_AUDIT_INVALID_ID/);
 assert.equal(used,false);
});

test('query failure rolls back a read-only transaction and releases the connection',async()=>{
 const f=fakePool({queryFailure:true});
 await assert.rejects(auditInvoiceRevisionCaseReadOnly(f.pool,'lobnan_main',invoiceId),
   /SIMULATED_READ_ERROR/);
 assert.equal(f.commands.at(-1)?.sql,'ROLLBACK');
 assert.equal(f.releases,1);
});

test('admin route rejects nonadmins and preserves pre-existing full reconciliation endpoint',()=>{
 const server=readFileSync(new URL('../local-server/server.mjs',import.meta.url),'utf8');
 const start=server.indexOf("url.pathname==='/api/v1/admin/invoices/reconciliation'");
 const snippet=server.slice(start,start+920);
 assert.ok(start>0);
 assert.match(snippet,/if\(!access\?\.admin\)/);
 assert.match(snippet,/auditInvoiceRevisionCaseReadOnly/);
 assert.match(snippet,/auditLegacyInvoicesReadOnly/);
});

test('rejected revision has an explicit on-demand read-only diagnostic, not a retry',()=>{
 const ui=readFileSync(new URL('../src/components/InvoicesView.tsx',import.meta.url),'utf8');
 const dialog=readFileSync(new URL('../src/components/InvoiceRevisionReviewModal.tsx',import.meta.url),'utf8');
 const widget=readFileSync(new URL('../src/components/InvoiceRevisionAuditQuickCheck.tsx',import.meta.url),'utf8');
 assert.match(ui,/InvoiceRevisionReviewModal/);
 assert.match(dialog,/InvoiceRevisionAuditQuickCheck invoiceId=\{change\.id\}/);
 assert.match(dialog,/role="dialog" aria-modal="true"/);
 assert.match(widget,/method:'GET'/);
 assert.match(widget,/!report\.readOnly!==true|report\.readOnly!==true/);
 assert.doesNotMatch(widget,/method:'POST'/);
 assert.doesNotMatch(widget,/requestSync\(/);
});

test('rejected posted invoice offers the exact-ID audit directly in sync queue, never an unsafe retry',()=>{
 const modal=readFileSync(new URL('../src/components/SyncConflictModal.tsx',import.meta.url),'utf8');
 assert.match(modal,/InvoiceRevisionAuditQuickCheck/);
 assert.match(modal,/cmd\.status==='rejected'/);
 assert.match(modal,/change\.entity==='invoices'/);
 assert.match(modal,/change\.value\?\.isAccountingPosted===true/);
 assert.match(modal,/invoiceId=\{change\.id\}/);
 assert.doesNotMatch(modal,/archiveBlockedWithPrivateBackup\(change\.id\)/);
 const widget=readFileSync(new URL('../src/components/InvoiceRevisionAuditQuickCheck.tsx',import.meta.url),'utf8');
 assert.match(widget,/method:'GET'/);
 assert.doesNotMatch(widget,/method:'POST'/);
});
