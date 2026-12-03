
import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateLinkedPurchaseReturn,buildLinkedPurchaseReturn} from '../src/sync-next/linkedPurchaseReturn';
import {generateAccountStatement,generateEmployeeStatement} from '../src/utils/statementGenerator';
import type {PurchaseInvoice,PurchaseReturn,InventoryItem,Account,Party,Employee,Treasury} from '../src/types';
import type {Warehouse} from '../src/types/companyBranchUser';
const original:PurchaseInvoice={id:'pur-x',invoiceNumber:'PUR-2026-000001',supplierId:'',supplierName:'Person',counterpartyType:'customer',counterpartyId:'customer-x',customerId:'customer-x',branchId:'b2',warehouseId:'w2',warehouseName:'Second',date:'2026-12-01',items:[{itemId:'a',itemName:'Paper',quantity:3,unitPrice:10,total:30,tax:3},{itemId:'a',itemName:'Paper',quantity:2,unitPrice:15,total:30,tax:3},{itemId:'b',itemName:'Ink',quantity:1,unitPrice:40,total:40,tax:4}],subtotal:100,taxRate:10,taxAmount:10,totalAmount:110,paidAmount:0,paymentMethod:'credit',exchangeRate:1};
const party={id:'customer-x',type:'customer',name:'Person',code:'CUST-2',phone:'',balance:0} as Party;
const employee={id:'employee-x',name:'Person',code:'EMP-2',status:'active'} as Employee;
const warehouses=[{id:'w1',name:'First',status:'active',branchId:'b1'},{id:'w2',name:'Second',status:'active',branchId:'b2'}] as Warehouse[];
const inventory=[{id:'a',name:'Paper',stockQuantity:9,warehouseStock:{w1:4,w2:5}},{id:'b',name:'Ink',stockQuantity:1,warehouseStock:{w1:0,w2:1}}] as InventoryItem[];
const accounts=[{code:'1302',type:'asset',balance:100},{code:'1201',type:'asset',balance:-110},{code:'2101',type:'liability',balance:110},{code:'1104',type:'asset',balance:-110},{code:'2103',type:'liability',balance:-10},{code:'1101',type:'asset',balance:20}].map(a=>({...a,name:a.code})) as Account[];
const treasury={id:'cash',name:'Cash',accountCode:'CASH-1101',type:'cash_box',status:'active',balance:20,currencyBalances:{ILS:20},transactions:[]} as Treasury;
const get=(rows:ReturnType<typeof buildLinkedPurchaseReturn>,entity:string,id?:string)=>rows.find(r=>r.entity===entity&&(!id||r.id===id))?.value as any;
function fixture(doc=original,settlement:'credit_balance'|'cash_refund'='credit_balance',quantity=2){
 const calc=calculateLinkedPurchaseReturn(doc,[],[{itemId:'a',quantity}]);
 const r:PurchaseReturn={id:'prn-x',returnNumber:'PRN-2026-0001',date:doc.date,createdAt:'2026-12-01T12:00:00Z',purchaseInvoiceId:doc.id,supplierId:doc.supplierId,supplierName:doc.supplierName,counterpartyType:doc.counterpartyType,counterpartyId:doc.counterpartyId,employeeId:doc.employeeId,branchId:'b2',warehouseId:'w2',warehouseName:'Second',exchangeRate:1,currency:'ILS',settlementType:settlement,items:calc.items,subtotal:calc.subtotal,taxRate:10,taxAmount:calc.taxAmount,totalAmount:calc.totalAmount,baseTotalAmount:calc.baseTotalAmount};
 return {original:doc,newReturn:r,previous:[],inventory,warehouses,accounts,accountIds:new Map(accounts.map(a=>[a.code,a.code])),parties:[party],treasury,currencies:[],now:r.createdAt};
}
test('return uses original grouped net price and VAT rather than current catalog',()=>{
 const first=calculateLinkedPurchaseReturn(original,[],[{itemId:'a',quantity:2}]);
 assert.equal(first.subtotal,24);assert.equal(first.taxAmount,2.4);assert.equal(first.totalAmount,26.4);
 const prior=fixture().newReturn;
 const second=calculateLinkedPurchaseReturn(original,[prior],[{itemId:'a',quantity:3},{itemId:'b',quantity:1}]);
 assert.equal(second.totalAmount,83.6);
 assert.throws(()=>calculateLinkedPurchaseReturn(original,[prior],[{itemId:'a',quantity:4}]),/تتجاوز/);
 assert.throws(()=>calculateLinkedPurchaseReturn(original,[],[{itemId:'other',quantity:1}]));
});
test('return on customer account reduces only original receiving warehouse and reverses customer ledger',()=>{
 const rows=buildLinkedPurchaseReturn(fixture());
 assert.deepEqual(get(rows,'inventory','a').warehouseStock,{w1:4,w2:3});
 assert.equal(get(rows,'inventory','a').stockQuantity,7);
 assert.equal(get(rows,'stockMovements').warehouseId,'w2');
 assert.equal(get(rows,'parties').balance,26.4);
 assert.equal(get(rows,'accounts','1201').balance,-83.6);
 assert.equal(get(rows,'accounts','2101'),undefined);
 assert.equal(get(rows,'purchaseReturns').baseTotalAmount,26.4);
 assert.equal(Math.round(get(rows,'journalEntries').lines.reduce((n:number,l:any)=>n+l.debit,0)*100),Math.round(get(rows,'journalEntries').lines.reduce((n:number,l:any)=>n+l.credit,0)*100));
});
test('return cannot deduct more than the actual receiving warehouse stock',()=>{
 const f=fixture();
 f.inventory=[{...inventory[0],warehouseStock:{w1:8,w2:1}},inventory[1]];
 assert.throws(()=>buildLinkedPurchaseReturn(f),/المستودع الأصلي/);
});
test('employee return is linked by exact employee identity and never creates a party',()=>{
 const doc={...original,counterpartyType:'employee' as const,counterpartyId:employee.id,employeeId:employee.id,customerId:undefined};
 const f=fixture(doc),rows=buildLinkedPurchaseReturn(f);
 assert.equal(get(rows,'parties'),undefined);assert.equal(get(rows,'accounts','1104').balance,-83.6);
 const result=generateEmployeeStatement({employee,purchases:[doc],purchaseReturns:[f.newReturn]});
 assert.equal(result.closingBalance,83.6);
});
test('immediate refund deposits actual cash and leaves net party balance unchanged',()=>{
 const f=fixture(original,'cash_refund'),rows=buildLinkedPurchaseReturn(f);
 assert.equal(get(rows,'treasuries').balance,46.4);assert.equal(get(rows,'parties'),undefined);
 const result=generateAccountStatement({party,invoices:[],purchases:[original],purchaseReturns:[f.newReturn],vouchers:[]});
 assert.equal(result.rows.at(-1)?.runningBalance,-110);
});

test('new purchase returns credit unified inventory, historical receipts credit their original legacy ledger',()=>{
 const f=fixture();
 const old=buildLinkedPurchaseReturn(f);
 assert.equal(get(old,'journalEntries').lines.find((l:any)=>l.accountCode==='1302').credit,24);
 const modern={...f,original:{...f.original,inventoryLedgerAccountCode:'1301' as const},accounts:[...f.accounts,{...f.accounts[0],code:'1301',name:'Unified inventory',balance:100}],accountIds:new Map([...f.accountIds,['1301','1301']])};
 const rows=buildLinkedPurchaseReturn(modern);
 const lines=get(rows,'journalEntries').lines;
 assert.equal(lines.find((l:any)=>l.accountCode==='1301').credit,24);
 assert.ok(!lines.some((l:any)=>l.accountCode==='1302'));
 assert.equal(get(rows,'accounts','1301').balance,76);
});
