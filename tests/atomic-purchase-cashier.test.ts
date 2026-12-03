
import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPurchasePostingChanges,type PurchasePostingInput} from '../src/sync-next/atomicPurchaseBuilder';
import {LocalSyncDb} from '../src/sync-next/localDb';
import {recordKey} from '../src/sync-next/types';
const fixture=()=>({
 newPur:{id:'pur-test',invoiceNumber:'PUR-2026-0001',supplierId:'supplier',supplierName:'Supplier',date:'2026-12-01',totalAmount:100,paidAmount:0,items:[]},
 groupedItems:new Map([['sku',{quantity:2,netCost:100}]]),
 stockValuesBase:new Map([['sku',100]]),
 inventory:[{id:'sku',name:'Paper',code:'PRI-1',stockQuantity:3,purchasePrice:40,category:'paper'}],
 parties:[{id:'supplier',name:'Supplier',balance:-20}],
 accounts:[{code:'1301',name:'Inventory',type:'asset',balance:120},{code:'2101',name:'Suppliers',type:'liability',balance:20},{code:'2103',name:'VAT',type:'liability',balance:0},{code:'1101',name:'Cash',type:'asset',balance:300},{code:'1102',name:'Bank',type:'asset',balance:500}],
 accountIds:new Map([['1301','1301'],['2101','2101'],['2103','2103'],['1101','1101'],['1102','1102']]),
 currencies:[{code:'ILS',symbol:'₪',rateAgainstBase:1},{code:'USD',symbol:'$',rateAgainstBase:4}],
 verifiedPayments:[],baseTotalAmount:100,baseSubtotal:100,baseTaxAmount:0,unpaidBase:100,now:'2026-12-01T10:00:00Z'
} as unknown as PurchasePostingInput);
const get=(rows:ReturnType<typeof buildPurchasePostingChanges>,entity:string,id?:string)=>rows.find(row=>row.entity===entity&&(!id||row.id===id))?.value as any;
test('zero-tax credit purchase increases stock, credits supplier, omits zero VAT, leaves original records unchanged',()=>{
 const input=fixture(),rows=buildPurchasePostingChanges(input);
 assert.equal(get(rows,'inventory').stockQuantity,5);
 assert.equal(get(rows,'inventory').purchasePrice,50);
 assert.equal(get(rows,'stockMovements').type,'in_purchase');
 assert.equal(get(rows,'parties').balance,-120);
 assert.equal(get(rows,'accounts','1301').balance,220);
 assert.equal(get(rows,'accounts','2101').balance,120);
 assert.equal(get(rows,'journalEntries').lines.length,2);
 assert.equal(input.inventory[0].stockQuantity,3);
 assert.equal(rows.some(row=>row.entity==='vouchers'),false);
});
test('mixed cash and bank purchase posts tax, separate withdrawals, vouchers and only the unpaid balance',()=>{
 const input=fixture();
 input.baseTaxAmount=16;input.baseTotalAmount=116;input.unpaidBase=26;
 input.verifiedPayments=[{kind:'cash',amount:40,rate:1,currency:'ILS',treasuryCode:'CASH-1101',base:40,treasury:{id:'cash',name:'Cash',balance:300,currencyBalances:{ILS:300},transactions:[]}},{kind:'bank',amount:12.5,rate:4,currency:'USD',treasuryCode:'CASH-1102',base:50,treasury:{id:'bank',name:'Bank',balance:500,currencyBalances:{USD:125},transactions:[]}}] as any;
 const rows=buildPurchasePostingChanges(input);
 assert.equal(get(rows,'treasuries','cash').balance,260);
 assert.equal(get(rows,'treasuries','bank').currencyBalances.USD,112.5);
 assert.equal(get(rows,'treasuries','bank').transactions[0].baseAmount,-50);
 assert.equal(get(rows,'parties').balance,-46);
 assert.equal(rows.filter(r=>r.entity==='vouchers').length,2);
 const lines=get(rows,'journalEntries').lines;
 assert.equal(lines.reduce((sum:number,l:any)=>sum+l.debit,0),116);
 assert.equal(lines.reduce((sum:number,l:any)=>sum+l.credit,0),116);
});
test('invalid totals produce no posting bundle',()=>{
 const input=fixture();input.unpaidBase=99;
 assert.throws(()=>buildPurchasePostingChanges(input));
});
test('stale local snapshot rejects the entire purchase command',async()=>{
 const db=new LocalSyncDb('purchase-stale-'+crypto.randomUUID(),'purchase-test');
 try{
  const input=fixture(),changes=buildPurchasePostingChanges(input);
  const stock={id:'sku',stockQuantity:3};
  await db.initializeAuthoritativeSnapshot([{key:recordKey('inventory','sku'),entity:'inventory',id:'sku',version:1,value:stock}],{seconds:1,nanoseconds:0,sequence:1,eventId:'base'});
  await db.enqueue([{entity:'inventory',id:'sku',value:{...stock,stockQuantity:4}}],'prior-change');
  const baseline=new Map([[recordKey('inventory','sku'),stock]]);
  await assert.rejects(db.enqueue(changes,'purchase-stale-command',undefined,undefined,baseline),/PURCHASE_CONCURRENT_MODIFICATION/);
  assert.equal((await db.pending()).length,1);
  assert.equal((await db.listVisibleGrouped(['purchases'])).purchases.length,0);
 }finally{await db.close();}
});

test('new purchase posts inventory to the same control account used by sales',()=>{
 const rows=buildPurchasePostingChanges(fixture());
 assert.equal(get(rows,'purchases').inventoryLedgerAccountCode,'1301');
 const lines=get(rows,'journalEntries').lines;
 assert.equal(lines.find((l:any)=>l.accountCode==='1301').debit,100);
 assert.ok(!lines.some((l:any)=>l.accountCode==='1302'));
});
