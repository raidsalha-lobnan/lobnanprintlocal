import test from 'node:test';
import assert from 'node:assert/strict';
import {officialInvoiceAmendment} from '../invoice-amendments.mjs';
test('posted invoice cannot be hidden by changing its workflow to quotation',()=>{
 const inv={id:'i',invoiceNumber:'INV-1',isOfficial:true,isAccountingPosted:true,workflowStatus:'new',items:[]};
 assert.equal(officialInvoiceAmendment(inv,{...inv,workflowStatus:'quotation'}).allowed,false);
 assert.equal(officialInvoiceAmendment(inv,{...inv,workflowStatus:'ready'}).allowed,true);
 const quote={...inv,workflowStatus:'quotation',isAccountingPosted:false};
 assert.equal(officialInvoiceAmendment(quote,{...quote,workflowStatus:'new'}).allowed,false);
 assert.equal(officialInvoiceAmendment(quote,{...quote,notes:'review'}).allowed,true);
});