import test from 'node:test';
import assert from 'node:assert/strict';
import {buildVerifiedInvoiceRevisionBundle} from '../invoice-revision-bundle.mjs';
const paper=(quantity,price,total)=>({
 itemId:'paper',quantity,unitPrice:price,total,category:'print_raw'
});
const card={itemId:'card',quantity:12,unitPrice:2,total:24,category:'print_raw'};
const invoice={
 id:'i66',invoiceNumber:'INV-0066',isOfficial:true,isAccountingPosted:true,
 date:'2026-11-04',warehouse:'المستودع الرئيسي',
 statusHistory:[],totalAmount:50.4,subtotal:50.4,baseTotalAmount:50.4,
 paidAmount:0,basePaidAmount:0,remainingAmount:50.4,customerId:'cust',
 items:[paper(132,.2,26.4),card]
};
const plan={
 totalDeltaMinor:60,currentCOGSMinor:14400,expectedNextCOGSMinor:1400,
 stockDeltas:[{itemId:'paper',inventoryChange:130}],
 costByItem:{paper:1,card:1},
 customerBalanceChanges:[{partyId:'cust',amountMinor:60}]
};
const setup=()=>({
 invoice,
 proposed:{...invoice,subtotal:51,totalAmount:51,remainingAmount:51,
  baseTotalAmount:51,items:[paper(2,13.5,27),card]},
 invoiceVersion:2,plan:structuredClone(plan),
 partyRecords:[{id:'cust',version:31,value:{id:'cust',balance:1246.4}}],
 inventoryRecords:[{id:'paper',version:10,value:{
  id:'paper',stockQuantity:400,
  warehouseStocks:{'المستودع الرئيسي':400}
 }}],
 registeredWarehouseCount:1,singleWarehouseId:'wh-1',
 commandId:'amendment0066',now:'2026-11-08T17:40:00Z'
});
test('atomic command balances invoice corrections and keeps one stock source',()=>{
 const cmd=buildVerifiedInvoiceRevisionBundle(setup());
 assert.deepEqual(cmd.changes.map(c=>c.entity),
  ['invoices','journalEntries','journalEntries','stockMovements','inventory','parties']);
 assert.equal(cmd.changes[1].value.lines[0].debit,.6);
 assert.equal(cmd.changes[2].value.lines[0].accountCode,'1301');
 assert.equal(cmd.changes[2].value.lines[0].debit,130);
 assert.equal(cmd.changes[3].value.quantity,130);
 assert.equal(cmd.changes[3].value.internalCorrection,true);
 assert.equal(cmd.changes[4].value.stockQuantity,530);
 assert.equal(cmd.changes[4].value.warehouseStocks['المستودع الرئيسي'],530);
 assert.equal(cmd.changes[4].value.warehouseStock['wh-1'],530);
 assert.equal(cmd.changes[5].value.balance,1247);
 assert.equal(cmd.changes[0].value.invoiceNumber,'INV-0066');
 assert.equal(cmd.changes[0].value.totalAmount,51);
 assert.equal(cmd.changes[0].expectedVersion,2);
});
test('a single registered warehouse does not silently merge multiple cached warehouse keys',()=>{
 const data=setup();
 data.inventoryRecords[0].value.warehouseStocks={
  'المستودع الرئيسي':756,'المخزن الرئيسي':4
 };
 assert.throws(()=>buildVerifiedInvoiceRevisionBundle(data),
  /REVISION_SINGLE_WAREHOUSE_HAS_AMBIGUOUS_LEGACY_KEYS/);
});
test('negative inventory remains a valid sale with no opening stock',()=>{
 const data=setup();
 data.proposed.items[0]=paper(1000,.027,27);
 const cmd=buildVerifiedInvoiceRevisionBundle(data);
 const inv=cmd.changes.find(r=>r.entity==='inventory').value;
 assert.equal(inv.stockQuantity,-468);
 assert.equal(inv.warehouseStock['wh-1'],-468);
 assert.equal(inv.warehouseStocks['المستودع الرئيسي'],-468);
});
test('missing customer record is blocked rather than silently dropping debt delta',()=>{
 const data=setup();data.partyRecords=[];
 assert.throws(()=>buildVerifiedInvoiceRevisionBundle(data),
  /PARTY_AUTHORITATIVE_BALANCE_REQUIRED/);
});
test('legacy single warehouse cache is reconciled and traceable on next real amendment',()=>{
 const data=setup();
 data.inventoryRecords[0].value.warehouseStocks={'المستودع الرئيسي':756};
 const cmd=buildVerifiedInvoiceRevisionBundle(data);
 const value=cmd.changes.find(row=>row.entity==='inventory').value;
 assert.equal(value.stockQuantity,530);
 assert.equal(value.warehouseStocks['المستودع الرئيسي'],530);
 assert.equal(value.warehouseStock['wh-1'],530);
 assert.equal(value.inventoryBalanceReconciliations[0].priorWarehouseCache,756);
 assert.equal(value.inventoryBalanceReconciliations[0].priorAggregate,400);
});

test('quantity correction posts rounded historical cost once, not current catalog price',()=>{
 const data=setup();
 data.plan.preserveHistoricalCOGS=true;
 data.plan.costByItem.paper=.335;
 data.plan.currentCOGSMinor=4422;
 data.plan.expectedNextCOGSMinor=67;
 data.inventoryRecords[0].value.purchasePrice=99;
 data.proposed.items[0]=paper(131,.2,26.2);
 const cmd=buildVerifiedInvoiceRevisionBundle(data);
 const movement=cmd.changes.find(c=>c.entity==='stockMovements').value;
 const cogs=cmd.changes.find(c=>c.value.correctionKind==='cogs').value;
 assert.equal(movement.quantity,1);
 assert.equal(movement.unitPrice,.335);
 assert.equal(movement.totalValue,.34);
 assert.equal(cogs.lines[0].accountCode,'1301');
 assert.equal(cogs.lines[0].debit,.34);
});

test('clearing a registered subcustomer after JSON serialization never resurrects its old identity',()=>{
 const data=setup();
 const old={...invoice,subCustomerId:'child',subCustomerName:'Musa',subCustomerPhone:'123',customCustomerText:'Musa'};
 data.invoice=old;
 data.proposed=JSON.parse(JSON.stringify({...old,subCustomerId:undefined,subCustomerName:undefined,
  subCustomerPhone:undefined,customCustomerText:undefined}));
 data.plan={totalDeltaMinor:0,currentCOGSMinor:14400,expectedNextCOGSMinor:14400,
  stockDeltas:[],costByItem:{paper:1,card:1},customerBalanceChanges:[{partyId:'child',amountMinor:-5040},{partyId:'cust',amountMinor:5040}]};
 data.partyRecords.push({id:'child',version:1,value:{id:'child',balance:110}});
 const cmd=buildVerifiedInvoiceRevisionBundle(data);
 const saved=cmd.changes[0].value;
 for(const key of ['subCustomerId','subCustomerName','subCustomerPhone','customCustomerText'])assert.equal(saved[key],undefined);
 assert.equal(saved.statusHistory.at(-1).revisionChanges.subCustomerId.previous,'child');
 assert.equal(saved.statusHistory.at(-1).revisionChanges.subCustomerId.current,null);
 assert.equal(cmd.changes.find(c=>c.id==='child').value.balance,59.6);
 assert.equal(cmd.changes.find(c=>c.id==='cust').value.balance,1296.8);
 assert.deepEqual(cmd.changes.map(c=>c.entity),['invoices','parties','parties']);
});
test('paid bank invoice owner removal updates invoice only, without money or stock',()=>{
 const data=setup();
 const old={...invoice,paidAmount:50.4,basePaidAmount:50.4,remainingAmount:0,paymentMethod:'bank_transfer',
  bankPaidAmount:50.4,subCustomerId:'child',subCustomerName:'Musa',customCustomerText:'Musa'};
 data.invoice=old;data.proposed={...old,subCustomerId:'',subCustomerName:'',customCustomerText:''};
 data.plan={totalDeltaMinor:0,currentCOGSMinor:14400,expectedNextCOGSMinor:14400,stockDeltas:[],costByItem:{},customerBalanceChanges:[]};
 const cmd=buildVerifiedInvoiceRevisionBundle(data);
 assert.equal(cmd.changes.length,1);
 assert.equal(cmd.changes[0].value.subCustomerId,undefined);
 assert.equal(cmd.changes[0].value.bankPaidAmount,50.4);
});
test('switching the registered child retains only the selected account and its metadata',()=>{
 const data=setup();
 data.invoice={...invoice,subCustomerId:'old-child',subCustomerName:'Old',subCustomerPhone:'111',customCustomerText:'Old'};
 data.proposed={...invoice,subCustomerId:'new-child',subCustomerName:'New',customCustomerText:'New'};
 data.plan={totalDeltaMinor:0,currentCOGSMinor:14400,expectedNextCOGSMinor:14400,stockDeltas:[],costByItem:{},customerBalanceChanges:[
  {partyId:'old-child',amountMinor:-5040},{partyId:'new-child',amountMinor:5040}
 ]};
 data.partyRecords=[{id:'old-child',version:1,value:{id:'old-child',balance:100}},{id:'new-child',version:1,value:{id:'new-child',balance:20}}];
 const cmd=buildVerifiedInvoiceRevisionBundle(data);
 assert.equal(cmd.changes[0].value.subCustomerId,'new-child');
 assert.equal(cmd.changes[0].value.subCustomerName,'New');
 assert.equal(cmd.changes[0].value.subCustomerPhone,undefined);
 assert.equal(cmd.changes[1].value.balance,49.6);
 assert.equal(cmd.changes[2].value.balance,70.4);
 assert.equal(cmd.changes.length,3);
});
