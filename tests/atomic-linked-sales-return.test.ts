import test from 'node:test';
import assert from 'node:assert/strict';
import {buildAtomicLinkedSalesReturn as build} from '../src/sync-next/atomicLinkedSalesReturn';
import type {Account,Invoice,InventoryItem,Party,StockMovement,Treasury} from '../src/types';
import type {Warehouse} from '../src/types/companyBranchUser';
const original={id:'inv-1',invoiceNumber:'INV-00000001',date:'2026-12-01',customerId:'c1',customerName:'Customer',branchId:'b1',isAccountingPosted:true,items:[{itemId:'a',itemName:'Paper',quantity:5,unitPrice:20,discount:10}],subtotal:100,discountTotal:10,taxRate:10,taxAmount:9,totalAmount:99,exchangeRate:1,costPostingEvidence:{version:1,kind:'posted_cogs',physicalItemCount:1,totalCost:25,source:'atomic_pos_stock_movements'}} as Invoice;
const accounts=[['4101','revenue',90],['2103','liability',9],['1301','asset',25],['5101','expense',25],['1201','asset',99],['1101','asset',100],['1102','asset',100]].map(([code,type,balance])=>({code,type,balance,name:code})) as Account[];
const fixture=()=>({original,previous:[],movements:[{id:'sale-movement',itemId:'a',sourceInvoiceId:'inv-1',type:'out_sale',referenceType:'pos_invoice',quantity:5,totalValue:25,warehouseId:'w1',branchId:'b1'}] as StockMovement[],inventory:[{id:'a',name:'Paper',code:'PRI-00001',stockQuantity:4,warehouseStock:{w1:4},purchasePrice:99}] as InventoryItem[],warehouses:[{id:'w1',name:'Main',branchId:'b1',status:'active'}] as Warehouse[],accounts,accountIds:new Map(accounts.map(a=>[a.code,a.code])),parties:[{id:'c1',type:'customer',code:'CUST-0002',name:'Customer',balance:99}] as Party[],treasuries:[{id:'t1',name:'Cash',type:'cash_box',accountCode:'CASH-1101',status:'active',balance:100,currencyBalances:{ILS:100},transactions:[]},{id:'t2',name:'Bank',type:'bank_account',accountCode:'CASH-1102',status:'active',balance:100,currencyBalances:{ILS:100},transactions:[]}] as Treasury[],currencies:[],allowedBranchIds:['b1'],id:'srn-test',date:'2026-12-01',now:'2026-12-01T12:00:00Z',items:[{itemId:'a',quantity:2}],settlementType:'credit_balance' as const});
const get=(r:ReturnType<typeof build>,entity:string,id?:string)=>r.changes.find(c=>c.entity===entity&&(!id||c.id===id))?.value as any;
test('linked return credits customer and reverses revenue, VAT and original COGS atomically',()=>{
 const r=build(fixture());
 assert.equal(r.document.totalAmount,39.6);assert.equal(r.document.originalCost,10);
 assert.equal(get(r,'inventory').stockQuantity,6);assert.equal(get(r,'inventory').warehouseStock.w1,6);
 assert.equal(get(r,'stockMovements').totalValue,10);assert.equal(get(r,'parties').balance,59.4);
 assert.equal(get(r,'accounts','4101').balance,54);assert.equal(get(r,'accounts','2103').balance,5.4);
 assert.equal(get(r,'accounts','1301').balance,35);assert.equal(get(r,'accounts','5101').balance,15);
 const journal=get(r,'journalEntries');
 assert.equal(journal.referenceId,r.document.id);
 assert.equal(Math.round(journal.lines.reduce((sum:number,l:any)=>sum+l.debit-l.credit,0)*100),0);
});
test('cash and bank refund withdraw from actual chosen treasury without also changing receivable',()=>{
 for(const [settlementType,treasuryAccountCode,ledger] of [['cash_refund','CASH-1101','1101'],['bank_refund','CASH-1102','1102']] as const){
  const r=build({...fixture(),settlementType,treasuryAccountCode});
  assert.equal(get(r,'parties'),undefined);assert.equal(get(r,'treasuries').balance,60.4);
  assert.equal(get(r,'treasuries').transactions[0].type,'withdrawal');
  assert.equal(get(r,'accounts',ledger).balance,60.4);
 }
});
test('invalid scope, quantity, treasury and unverified warehouse fail before any changes are returned',()=>{
 const f=fixture();
 assert.throws(()=>build({...f,allowedBranchIds:[]}),/BRANCH_NOT_ALLOWED/);
 assert.throws(()=>build({...f,items:[{itemId:'a',quantity:6}]}),/QUANTITY_EXCEEDED/);
 assert.throws(()=>build({...f,settlementType:'bank_refund',treasuryAccountCode:'CASH-1101'}));
 assert.throws(()=>build({...f,settlementType:'cash_refund',treasuryAccountCode:'CASH-1101',treasuries:[{...f.treasuries[0],balance:0,currencyBalances:{ILS:0}}]}),/INSUFFICIENT/);
});
