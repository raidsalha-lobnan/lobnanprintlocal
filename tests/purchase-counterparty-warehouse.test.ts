
import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPurchasePostingChanges,type PurchasePostingInput} from '../src/sync-next/atomicPurchaseBuilder';
import {purchaseWarehouseReceipt} from '../src/sync-next/purchaseWarehouseReceipt';
import {generateAccountStatement,generateEmployeeStatement} from '../src/utils/statementGenerator';
import type {InventoryItem,PurchaseInvoice,Party,Employee,PaymentVoucher} from '../src/types';
import type {Warehouse} from '../src/types/companyBranchUser';

const warehouses=[{id:'w1',name:'Warehouse 1',branchId:'b1',status:'active',companyId:'c'},
 {id:'w2',name:'Warehouse 2',branchId:'b2',status:'active',companyId:'c'}] as Warehouse[];
const sku={id:'sku',name:'Paper',code:'PRI-1',stockQuantity:10,purchasePrice:40,category:'paper',
 warehouseStock:{w1:7,w2:3}} as InventoryItem;
const party={id:'party1',code:'CUST-0100',name:'Same Name',type:'customer',phone:'',balance:120} as Party;
const employee={id:'emp1',code:'EMP-0001',name:'Same Name',status:'active',phone:'',salaryAmount:0} as Employee;
const doc=(type:'supplier'|'customer'|'employee'):PurchaseInvoice=>({
 id:'pur-test',invoiceNumber:'PUR-2026-0001',supplierId:type==='supplier'?'party1':'',supplierName:'Same Name',
 counterpartyType:type,counterpartyId:type==='employee'?'emp1':'party1',counterpartyName:'Same Name',
 ...(type==='employee'?{employeeId:'emp1'}:type==='customer'?{customerId:'party1'}:{}),
 branchId:'b2',branchName:'Branch 2',warehouseId:'w2',warehouseName:'Warehouse 2',
 date:'2026-12-01',totalAmount:100,baseTotalAmount:100,subtotal:100,taxRate:0,taxAmount:0,
 paidAmount:40,basePaidAmount:40,paymentMethod:'cash',items:[{itemId:'sku',itemName:'Paper',quantity:2,unitPrice:50,total:100}]
});
const fixture=(type:'supplier'|'customer'|'employee')=>({
 newPur:doc(type), groupedItems:new Map([['sku',{quantity:2,netCost:100}]]),
 stockValuesBase:new Map([['sku',100]]),inventory:[sku],parties:[party],
 accounts:[{code:'1301',name:'Inventory',type:'asset',balance:120},{code:'2101',name:'Suppliers',type:'liability',balance:20},
 {code:'1201',name:'Customers',type:'asset',balance:120},{code:'1104',name:'Employee current account',type:'asset',balance:80},{code:'1101',name:'Cash',type:'asset',balance:300}],
 accountIds:new Map([['1301','1301'],['2101','2101'],['1201','1201'],['1104','1104'],['1101','1101']]),
 currencies:[{code:'ILS',symbol:'₪',rateAgainstBase:1}],warehouses,
 verifiedPayments:[{kind:'cash',amount:40,rate:1,currency:'ILS',treasuryCode:'CASH-1101',base:40,treasury:{id:'cash',name:'Cash',balance:300,currencyBalances:{ILS:300},transactions:[]}}],
 baseTotalAmount:100,baseSubtotal:100,baseTaxAmount:0,unpaidBase:60,now:'2026-12-01T10:00:00Z'
} as unknown as PurchasePostingInput);
const get=(rows:ReturnType<typeof buildPurchasePostingChanges>,entity:string,id?:string)=>rows.find(r=>r.entity===entity&&(!id||r.id===id))?.value as any;
test('purchase receives stock only into the selected warehouse and records branch and warehouse on the movement',()=>{
 const rows=buildPurchasePostingChanges(fixture('customer'));
 assert.equal(get(rows,'inventory').stockQuantity,12);
 assert.deepEqual(get(rows,'inventory').warehouseStock,{w1:7,w2:5});
 assert.deepEqual(sku.warehouseStock,{w1:7,w2:3});
 const movement=get(rows,'stockMovements');
 assert.equal(movement.branchId,'b2');assert.equal(movement.warehouseId,'w2');
 assert.equal(movement.warehouseBalanceBefore,3);assert.equal(movement.warehouseBalanceAfter,5);
});
test('stock with unknown historic allocation across multiple warehouses requires reconciliation first',()=>{
 assert.throws(()=>purchaseWarehouseReceipt({...sku,warehouseStock:undefined},'w2',2,warehouses),/رصيد الصنف غير موزع/);
 assert.throws(()=>purchaseWarehouseReceipt({...sku,warehouseStock:{w1:6,w2:3}},'w2',2,warehouses),/لا يطابق/);
 assert.deepEqual(purchaseWarehouseReceipt({...sku,warehouseStock:undefined,stockQuantity:0},'w2',2,warehouses).patch.warehouseStock,{w2:2});
});
test('customer purchase credits customer ledger and reduces the original customer balance',()=>{
 const rows=buildPurchasePostingChanges(fixture('customer'));
 assert.equal(get(rows,'accounts','1201').balance,60);
 assert.equal(get(rows,'parties').balance,60);
 assert.equal(get(rows,'vouchers').partyType,'customer');
 assert.equal(get(rows,'vouchers').partyId,'party1');
 assert.equal(get(rows,'journalEntries').branchId,'b2');
 assert.equal(get(rows,'accounts','2101'),undefined);
});
test('employee purchase credits employee current account without creating or changing a party record',()=>{
 const rows=buildPurchasePostingChanges(fixture('employee'));
 assert.equal(get(rows,'accounts','1104').balance,20);
 assert.equal(get(rows,'parties'),undefined);
 assert.equal(get(rows,'vouchers').partyType,'employee');
 assert.equal(get(rows,'vouchers').employeeId,'emp1');
 assert.equal(get(rows,'vouchers').branchId,'b2');
});
test('purchase appears only on the explicitly selected counterparty statement; immediate payment counted once',()=>{
 const customerDoc=doc('customer'),employeeDoc={...doc('employee'),id:'pur-emp',invoiceNumber:'PUR-2026-0002'};
 const employeeVoucher={id:'vch-pur-emp-cash',voucherNumber:'PAY-PUR-2026-0002-C',type:'payment',date:employeeDoc.date,
 partyId:employee.id,partyName:employee.name,partyType:'employee',employeeId:employee.id,amount:40,paymentMethod:'cash',
 relatedDocType:'purchase',relatedDocId:employeeDoc.id,accountCode:'1104',description:'Purchase payment'} as PaymentVoucher;
 const customerResult=generateAccountStatement({party,invoices:[],purchases:[customerDoc,employeeDoc],vouchers:[employeeVoucher]});
 assert.equal(customerResult.rows.length,2);
 assert.equal(customerResult.rows.at(-1)?.runningBalance,-60);
 const empResult=generateEmployeeStatement({employee,purchases:[customerDoc,employeeDoc],vouchers:[employeeVoucher]});
 assert.equal(empResult.rows.length,2);assert.equal(empResult.closingBalance,60);
});
