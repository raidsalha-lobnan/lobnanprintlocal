import test from 'node:test';
import assert from 'node:assert/strict';
import {quoteLinkedSalesReturn} from '../src/sync-next/linkedSalesReturnQuote';
import type {Invoice,SalesReturn,StockMovement} from '../src/types';
const invoice={id:'inv-x',invoiceNumber:'INV-00000001',isAccountingPosted:true,items:[{itemId:'a',itemName:'Paper',quantity:3,unitPrice:10,discount:0},{itemId:'a',itemName:'Paper',quantity:2,unitPrice:15,discount:5},{itemId:'b',itemName:'Ink',quantity:1,unitPrice:40,discount:0}],subtotal:100,discountTotal:10,taxAmount:9,totalAmount:99,exchangeRate:1,costPostingEvidence:{version:1,kind:'posted_cogs',physicalItemCount:2,totalCost:37,source:'atomic_pos_stock_movements'}} as Invoice;
const movements=[{itemId:'a',sourceInvoiceId:invoice.id,type:'out_sale',referenceType:'pos_invoice',quantity:5,totalValue:25},{itemId:'b',sourceInvoiceId:invoice.id,type:'out_sale',referenceType:'pos_invoice',quantity:1,totalValue:12}] as StockMovement[];
const quote=(requested:{itemId:string;quantity:number}[],previous:SalesReturn[]=[])=>quoteLinkedSalesReturn(invoice,previous,movements,requested);
test('repeated SKU returns use original discounts and actual COGS, not the current inventory price',()=>{
 const first=quote([{itemId:'a',quantity:2}]);
 assert.equal(first.originalCost,10);assert.equal(first.subtotal,20.84);assert.equal(first.taxAmount,2.08);
 const prior={invoiceId:invoice.id,items:first.items,subtotal:first.subtotal,taxAmount:first.taxAmount} as SalesReturn;
 const rest=quote([{itemId:'a',quantity:3},{itemId:'b',quantity:1}],[prior]);
 assert.equal(Math.round((first.totalAmount+rest.totalAmount)*100),9900);
 assert.equal(first.originalCost+rest.originalCost,37);
 assert.throws(()=>quote([{itemId:'a',quantity:4}],[prior]),/QUANTITY_EXCEEDED/);
 assert.throws(()=>quote([{itemId:'c',quantity:1}]),/REQUEST_INVALID/);
});
test('cannot silently use unposted documents, legacy cost guesses or mismatched stock history',()=>{
 assert.throws(()=>quoteLinkedSalesReturn({...invoice,workflowStatus:'quotation'},[],movements,[]),/SOURCE_NOT_POSTED/);
 assert.throws(()=>quoteLinkedSalesReturn({...invoice,costPostingEvidence:undefined},[],movements,[]),/COST_EVIDENCE_REQUIRED/);
 assert.throws(()=>quoteLinkedSalesReturn(invoice,[],movements.slice(0,1),[]),/COST_EVIDENCE_MISMATCH/);
});

test('recovered immutable TEMP stock supports return only with exact proof IDs',()=>{
 const old={...invoice,date:'2026-12-02',costPostingEvidence:{...invoice.costPostingEvidence!,source:'verified_legacy_stock_movements' as const,recovery:{proofHash:'a'.repeat(64),costJournalId:'cost',movementIds:['m1','m2'],recoveredAt:'2026-12-02'}}};
 const stock=movements.map((m,n)=>({...m,id:'m'+(n+1),sourceInvoiceId:undefined,referenceNumber:'TEMP-'+old.id,date:old.date}));
 assert.equal(quoteLinkedSalesReturn(old,[],stock,[{itemId:'a',quantity:2}]).originalCost,10);
 assert.throws(()=>quoteLinkedSalesReturn(old,[],stock.map(m=>({...m,referenceNumber:old.invoiceNumber})),[]),/LEGACY_PROOF_INVALID/);
 assert.throws(()=>quoteLinkedSalesReturn(old,[],stock.map(m=>({...m,id:'unverified-'+m.id})),[]),/LEGACY_PROOF_INVALID/);
});
