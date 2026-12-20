import test from 'node:test';
import assert from 'node:assert/strict';
import {revisePostedInvoice} from '../invoice-revision-service.mjs';
const quote={id:'q1',invoiceNumber:'INV-0867',isOfficial:true,isAccountingPosted:false,workflowStatus:'quotation',date:'2026-11-29',currency:'ILS',exchangeRate:1,customerId:'c1',subtotal:60,totalAmount:60,baseTotalAmount:60,paidAmount:0,remainingAmount:60,items:[{itemId:'i1',quantity:1,unitPrice:60,total:60}]};
const req={commandId:'quote-edit-1',invoiceId:'q1',expectedVersion:1,proposed:{...quote,isAccountingPosted:true,subtotal:65,totalAmount:65,baseTotalAmount:65,remainingAmount:65,items:[{itemId:'i1',quantity:1,unitPrice:65,total:65}]}};
function fixture(invoice=quote,evidence=[]){
 let writes=0;const history=new Map();
 const client={async query(sql,args){
  if(sql.startsWith('SELECT request_fingerprint'))return {rows:history.has(args[1])?[history.get(args[1])]:[]};
  if(sql.includes("entity='invoices'"))return {rows:[{version:1,value:invoice}]};
  if(sql.includes("entity IN ('journalEntries'"))return {rows:evidence};
  if(sql.startsWith('INSERT INTO sync_invoice_revision_requests')){history.set(args[1],{request_fingerprint:args[3],actor_id:args[4],receipt:JSON.parse(args[5])});return {rows:[]};}
  if(sql.startsWith('INSERT INTO sync_workspaces')||sql.startsWith('SELECT next_sequence'))return {rows:[]};
  throw Error('Unexpected query '+sql);
 }};
 return {get writes(){return writes},service:{withTx:fn=>fn(client),pushInTx:async(_w,cmd,_a,_c,id)=>{writes++;assert.equal(id,'q1');assert.equal(cmd.changes.length,1);return {commandId:cmd.id,changes:cmd.changes};}}};
}
const access={canReviseInvoice:()=>true};
test('editing a proved unposted quote only saves the quote and retains its identity',async()=>{
 const f=fixture();const result=await revisePostedInvoice(f.service,'lobnan_main',req,'u1',access);
 assert.equal(result.changes[0].value.totalAmount,65);
 assert.equal(result.changes[0].value.isAccountingPosted,false);
 assert.equal(result.changes[0].value.invoiceNumber,'INV-0867');
 assert.equal(result.changes[0].value.paidAmount,0);
 await revisePostedInvoice(f.service,'lobnan_main',req,'u1',access);assert.equal(f.writes,1);
});
test('quoted record with financial evidence or paid amount still fails closed',async()=>{
 for(const f of [fixture({...quote,isAccountingPosted:true}),fixture({...quote,paidAmount:1}),fixture(quote,[{entity:'journalEntries'}])]){
  await assert.rejects(revisePostedInvoice(f.service,'lobnan_main',req,'u1',access),/QUOTATION_FINANCIAL_HISTORY_NEEDS_REVIEW/);assert.equal(f.writes,0);
 }
});
test('ordinary posted sale is not allowed through quotation edit path',async()=>{
 const f=fixture({...quote,workflowStatus:'new',isAccountingPosted:true});
 await assert.rejects(revisePostedInvoice(f.service,'lobnan_main',req,'u1',access),/QUOTATION_REQUIRES_SEPARATE_POSTING_WORKFLOW/);assert.equal(f.writes,0);
});
test('quotation clears omitted subcustomer ownership after JSON transport',async()=>{
 const old={...quote,subCustomerId:'child',subCustomerName:'Musa',subCustomerPhone:'123',customCustomerText:'Musa'};
 const f=fixture(old);
 const result=await revisePostedInvoice(f.service,'lobnan_main',req,'u1',access);
 assert.equal(result.changes.length,1);
 for(const field of ['subCustomerId','subCustomerName','subCustomerPhone','customCustomerText'])
  assert.equal(result.changes[0].value[field],undefined);
});
