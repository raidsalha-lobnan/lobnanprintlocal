import test from 'node:test';
import assert from 'node:assert/strict';
import {assessWorkspaceRecords,runWorkspaceReadOnlyAudit} from '../operational-health-audit.mjs';
const item=(id,value)=>({record_id:id,value});
test('detects cross-module defects without changing source financial records',()=>{
 const data={
  parties:[item('p1',{code:'CUST-0010'}),item('p2',{code:'CUST-0010'})],
  inventory:[item('i1',{code:'PRI-00001'})],
  employees:[],accounts:[],treasuries:[],
  invoices:[item('invoice1',{invoiceNumber:'INV-0001',isAccountingPosted:true,
    totalAmount:61,subtotal:60,customerId:'p1',items:[{itemId:'i1',total:60}]}),
    item('invoice2',{invoiceNumber:'INV-0001',isAccountingPosted:true,
     totalAmount:12,subtotal:12,customerId:'missing',items:[{itemId:'i1',total:12}]})],
  journalEntries:[item('j1',{referenceType:'pos_invoice',referenceId:'invoice1',
    lines:[{debit:61,credit:0},{debit:0,credit:60}]})],
  stockMovements:[item('m1',{itemId:'missing',quantity:2,sourceInvoiceId:'nonexistent'})]
 };
 const original=JSON.stringify(data);
 const audit=assessWorkspaceRecords(data);
 assert.equal(JSON.stringify(data),original,'audit is pure');
 for(const kind of ['DUPLICATE_BUSINESS_CODE','DUPLICATE_INVOICE_NUMBER',
  'POSTED_INVOICE_WITHOUT_LINKED_REVENUE','UNBALANCED_JOURNAL',
  'STOCK_ITEM_REFERENCE_MISSING','EXPLICIT_STOCK_INVOICE_REFERENCE_MISSING',
  'INVOICE_PARTY_REFERENCE_NOT_IN_PARTIES_OR_EMPLOYEES']){
  assert.ok(audit.byType[kind]>0,kind);
 }
});
test('well-formed records without legacy exceptions have no detected issues',()=>{
 const data={parties:[item('p1',{code:'CUST-0002'})],
  inventory:[item('i1',{code:'PRI-00001'})],
  employees:[],accounts:[],treasuries:[],
  invoices:[item('inv1',{invoiceNumber:'INV-0001',isAccountingPosted:true,totalAmount:61,
   subtotal:61,customerId:'p1',items:[{itemId:'i1',total:61}]})],
  journalEntries:[item('j1',{referenceType:'pos_invoice',referenceId:'inv1',
   lines:[{debit:61,credit:0},{debit:0,credit:61}]})],
  stockMovements:[item('m1',{itemId:'i1',quantity:1,sourceInvoiceId:'inv1'})]};
 const a=assessWorkspaceRecords(data);
 assert.equal(a.issueCount,0);
});
test('operational scan is restricted to a PostgreSQL read-only transaction',async()=>{
 const queries=[];
 const pool={connect:async()=>({
  query:async(sql)=>{queries.push(sql);
   if(sql.startsWith('SELECT count(*)::int AS committed_commands'))return {rows:[{committed_commands:3,distinct_commands:3}]};
   if(sql.startsWith('SELECT count(*)'))return {rows:[{count:10,max_sequence:10}]};
   return {rows:[]};
  },release:()=>{}
 })};
 const audit=await runWorkspaceReadOnlyAudit(pool,'w1');
 assert.equal(audit.issueCount,0);
 assert.match(queries[0],/READ ONLY/);
 assert.equal(queries.at(-1),'COMMIT');
 assert.ok(queries.every(s=>/^(BEGIN|SELECT|COMMIT)$/.test(s.trim().split(' ')[0])));
});

test('line-level discount is reconciled against gross subtotal and header total',()=>{
 const invoice={invoiceNumber:'INV-00000923',subtotal:1931.25,discountTotal:12.5,taxAmount:0,additionalCharges:0,totalAmount:1918.75,items:[{total:1200,discount:0},{total:500,discount:6.25},{total:225,discount:0}]};
 const inspect=v=>assessWorkspaceRecords({invoices:[item('i',v)]}).byType;
 assert.equal(inspect(invoice).INVOICE_ITEM_SUM_DIFFERS_FROM_SUBTOTAL,undefined);
 assert.equal(inspect({...invoice,totalAmount:1919}).INVOICE_HEADER_TOTAL_MISMATCH,1);
 assert.equal(inspect({...invoice,items:invoice.items.map((l,i)=>i===1?{...l,total:490}:l)}).INVOICE_ITEM_SUM_DIFFERS_FROM_SUBTOTAL,1);
});
test('receipt discount is recognized only when the matching discount journal line exists',async()=>{
 const {assessFinancialChains}=await import('../financial-chain-audit.mjs');
 const voucher={voucherNumber:'RCT-2026-0006',type:'receipt',amount:860,baseAmount:860,baseDiscountAmount:9};
 const j={referenceId:'v',referenceType:'receipt',lines:[{accountCode:'1102',debit:860,credit:0},{accountCode:'5299',debit:9,credit:0},{accountCode:'1201',debit:0,credit:869}]};
 const inspect=journal=>assessFinancialChains({vouchers:[item('v',voucher)],journalEntries:[item('j',journal)]}).byType;
 assert.equal(inspect(j).RECEIPT_AR_MISMATCH,undefined);
 assert.equal(inspect({...j,lines:j.lines.map(l=>l.accountCode==='5299'?{...l,accountCode:'9999'}:l)}).RECEIPT_AR_MISMATCH,1);
 assert.equal(inspect({...j,lines:j.lines.map(l=>l.accountCode==='1201'?{...l,credit:860}:l)}).RECEIPT_AR_MISMATCH,1);
});

test('discount audit separates possible double discounts from valid line-only and ambiguous general discounts',()=>{
 const base={subtotal:100,items:[{quantity:1,unitPrice:100,discount:10,total:90}],taxAmount:0,additionalCharges:0,currency:'ILS',isAccountingPosted:true};
 const invoices=[
  item('1',{...base,invoiceNumber:'INV-1',discountTotal:10,totalAmount:90}),
  item('2',{...base,invoiceNumber:'INV-2',discountTotal:20,totalAmount:80}),
  item('3',{...base,invoiceNumber:'INV-3',discountTotal:25,totalAmount:75}),
  item('4',{...base,invoiceNumber:'INV-4',discountTotal:15,totalAmount:85}),
  item('5',{...base,invoiceNumber:'INV-5',discountTotal:20,totalAmount:90})
 ];
 const before=JSON.stringify(invoices),r=assessWorkspaceRecords({invoices}).salesDiscountReview;
 assert.equal(JSON.stringify(invoices),before);
 assert.equal(r.scanned,5);assert.equal(r.withLineDiscount,5);
 assert.equal(r.noDuplicatePattern,2);assert.equal(r.arithmeticReview,1);
 assert.equal(r.candidateCount,2);
 assert.deepEqual(r.candidates.map(x=>[x.invoiceNumber,x.pattern,x.possibleIntendedGeneralIfBug,x.possibleExcessDiscountBeforeTax]),[['INV-2','exact_double',0,10],['INV-3','possible_double_plus_general',5,10]]);
});
