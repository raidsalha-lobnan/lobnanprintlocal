import test from 'node:test';
import assert from 'node:assert/strict';
import {miniPurchaseAmounts,miniFinancialChanges} from '../telegram-mini-purchase-posting.mjs';
import {normalizeMiniSaleBody} from '../telegram-mini-pos.mjs';
const id='cad7a026-585e-47d7-a7ad-ed3bce976a8a';
const supplier={id:'pt-supplier',name:'مورد تجريبي',code:'SUPP-0020',
 type:'supplier',balance:-10,openingBalance:0};
const employee={id:'emp-1',name:'موظف تجريبي',status:'active'};
const sku={id:'item-a',name:'ورق مقوى',code:'PRI-00002',category:'printing',
 unit:'م²',stockQuantity:100,purchasePrice:60,sellingPrice:120,warehouseStock:{main:100}};
const acc=(code,type='asset')=>({record_id:'account-'+code,version:1,
 value:{code,name:'حساب '+code,type,balance:0}});
const accounts=[acc('1301'),acc('2101','liability'),acc('2103','asset'),
 acc('1101'),acc('1102'),acc('5105','expense'),acc('1104'),acc('1201')];
const t=(id,code,type)=>({record_id:id,version:2,
 value:{id,name:'صندوق '+code,type,accountCode:code,status:'active',balance:800,
 currencyBalances:{ILS:800},transactions:[]}});
const stock=[{record_id:'item-a',version:2,value:sku}];
const supplierRow={record_id:supplier.id,version:2,value:supplier};
const body={
 date:'2026-11-14',customerId:supplier.id,documentType:'purchase',
 counterpartyKind:'supplier',overallDiscount:0,
 paymentNotes:'نهاية الشهر',notes:'ملاحظات الوثيقة',
 cashPaidAmount:0,bankPaidAmount:0,cashTreasuryCode:'',bankTreasuryCode:'',
 paymentMethod:'credit',paidAmount:0,
 items:[{itemId:sku.id,quantity:4,unitPrice:120,hasDimensions:true,
 length:1,width:1,count:4,notes:'ملاحظة الصنف'}]
};
const run=(fields,overrides={})=>{
 const b=normalizeMiniSaleBody({...body,...fields});
 return miniFinancialChanges({
  workspace:'lobnan_main',body:b,draftId:id,createdAt:'2026-11-14T14:00:00.000Z',
  documentNumber:(fields.documentType==='expense'?'EXP-2026-0001':'PUR-00000001'),
  supplierRow,stockRows:stock,accountRows:accounts,
  treasuryRows:[t('treasury-cash-main','CASH-1101','cash_box'),t('bank','CASH-1102','bank')],
  warehouseId:'main',warehouseName:'الرئيسي',vatRate:0,
  actor:{id:'user-admin',name:'مسؤول'},...overrides
 });
};
const change=(out,entity)=>out.command.changes.filter(c=>c.entity===entity);
const sums=lines=>({
 debit:Number(lines.reduce((n,l)=>n+l.debit,0).toFixed(2)),
 credit:Number(lines.reduce((n,l)=>n+l.credit,0).toFixed(2))
});
test('purchase is posted to purchases with a balanced journal, actual stock receipt, supplier payable and notes',()=>{
 const out=run({});
 assert.equal(out.id,'pur-mini-'+id);
 assert.equal(change(out,'purchases').length,1);
 assert.equal(change(out,'expenses').length,0);
 assert.equal(change(out,'inventory').length,1);
 assert.equal(change(out,'stockMovements').length,1);
 assert.equal(change(out,'inventory')[0].value.stockQuantity,104);
 assert.equal(change(out,'stockMovements')[0].value.type,'in_purchase');
 assert.equal(change(out,'parties')[0].value.balance,-490);
 const doc=change(out,'purchases')[0].value;
 assert.equal(doc.invoiceNumber,'PUR-00000001');
 assert.equal(doc.supplierId,supplier.id);
 assert.equal(doc.totalAmount,480);
 assert.equal(doc.paidAmount,0);
 assert.equal(doc.status,'unpaid');
 assert.equal(doc.items[0].notes,'ملاحظة الصنف');
 assert.equal(doc.paymentReceiptNote,'نهاية الشهر');
 assert.deepEqual(sums(change(out,'journalEntries')[0].value.lines),{debit:480,credit:480});
});
test('cash and bank settlement decreases both treasuries and creates two payment vouchers atomically',()=>{
 const out=run({cashPaidAmount:100,bankPaidAmount:120,
  cashTreasuryCode:'CASH-1101',bankTreasuryCode:'CASH-1102'});
 assert.equal(change(out,'purchases')[0].value.paidAmount,220);
 assert.equal(change(out,'parties')[0].value.balance,-270);
 assert.equal(change(out,'treasuries').length,2);
 assert.equal(change(out,'vouchers').length,2);
 assert.equal(change(out,'treasuries')[0].value.balance,700);
 assert.equal(change(out,'treasuries')[1].value.balance,680);
 const journal=change(out,'journalEntries')[0].value;
 assert.deepEqual(sums(journal.lines),{debit:480,credit:480});
 assert.equal(journal.lines.find(x=>x.accountCode==='2101').credit,260);
});
test('expense is an itemized purchase invoice in expenses with selected expense account and absolutely NO stock movements',()=>{
 const out=run({documentType:'expense',expenseAccountCode:'5105',
  expenseCategory:'maintenance',cashPaidAmount:480,cashTreasuryCode:'CASH-1101'});
 assert.equal(change(out,'purchases').length,0);
 assert.equal(change(out,'expenses').length,1);
 assert.equal(change(out,'stockMovements').length,0);
 assert.equal(change(out,'inventory').length,0);
 const exp=change(out,'expenses')[0].value;
 assert.equal(exp.expenseAccountCode,'5105');
 assert.equal(exp.documentType,'purchase_invoice');
 assert.equal(exp.invoiceNumber,'EXP-2026-0001');
 assert.equal(exp.items[0].notes,'ملاحظة الصنف');
 assert.equal(exp.amount,480);
 assert.equal(exp.status,'paid');
 assert.equal(exp.paymentReceiptNote,'نهاية الشهر');
 assert.deepEqual(sums(change(out,'journalEntries')[0].value.lines),{debit:480,credit:480});
 assert.equal(change(out,'journalEntries')[0].value.lines[0].accountCode,'5105');
});
test('unpaid supplier expense is a payable and not a cash withdrawal or stock receipt',()=>{
 const out=run({documentType:'expense',expenseAccountCode:'5105',expenseCategory:'utilities'});
 assert.equal(change(out,'treasuries').length,0);
 assert.equal(change(out,'parties').length,1);
 assert.equal(change(out,'parties')[0].value.balance,-490);
 assert.equal(change(out,'expenses')[0].value.status,'unpaid');
 assert.equal(change(out,'journalEntries')[0].value.lines.at(-1).accountCode,'2101');
});
test('employee and customer purchasing/expense credit uses actual counterparty ledger and only real payment legs',()=>{
 const customer={id:'cust-2',name:'Customer',type:'customer',code:'CUST-0002',balance:100};
 for(const type of ['purchase','expense'])for(const kind of ['employee','customer'])for(const paid of [0,100,480]){
  const person=kind==='employee'?employee:customer;
  const record={record_id:person.id,version:1,value:person};
  const out=run({documentType:type,expenseAccountCode:'5105',expenseCategory:'other',counterpartyKind:kind,customerId:person.id,
   cashPaidAmount:paid,cashTreasuryCode:paid?'CASH-1101':''},{
   supplierRow:kind==='customer'?record:null,employeeRow:kind==='employee'?record:null});
  const doc=change(out,type==='purchase'?'purchases':'expenses')[0].value;
  assert.equal(doc.counterpartyId,person.id);
  assert.equal(doc.remainingAmount,480-paid);
  const code=kind==='employee'?'1104':'1201';
  if(paid<480){
   const ledger=change(out,'journalEntries')[0].value.lines.find(x=>x.accountCode===code);
   assert.equal(ledger.credit,480-paid);assert.equal(ledger.counterpartyId,person.id);
   if(kind==='customer')assert.equal(change(out,'parties')[0].value.balance,100-(480-paid));
  }
  assert.equal(change(out,'parties').length,kind==='customer'&&paid<480?1:0);
  assert.equal(change(out,'vouchers').length,paid?1:0);
  assert.equal(change(out,'treasuries').length,paid?1:0);
  assert.deepEqual(sums(change(out,'journalEntries')[0].value.lines),{debit:480,credit:480});
 }
});
test('public cash accounts cannot carry credit while named suppliers may',()=>{
 const general={...supplier,id:'pt-cash-supplier',code:'SUPP-0001'};
 assert.throws(()=>run({customerId:general.id},{supplierRow:{...supplierRow,record_id:general.id,value:general}}),/CASH_SUPPLIER_REQUIRES_FULL_PAYMENT/);
});
test('expense account must be configured and an actual expense account',()=>{
 assert.throws(()=>run({documentType:'expense',expenseAccountCode:'1101'}),
  /MINI_FINANCIAL_EXPENSE_ACCOUNT_INVALID/);
});
test('VAT is an input tax line and the entire journal balances with discount',()=>{
 const out=run({overallDiscount:20},{vatRate:16});
 const doc=change(out,'purchases')[0].value;
 assert.equal(doc.subtotal,460);
 assert.equal(doc.taxAmount,73.6);
 assert.equal(doc.totalAmount,533.6);
 const journal=change(out,'journalEntries')[0].value;
 assert.equal(journal.lines.find(l=>l.accountCode==='2103').debit,73.6);
 assert.deepEqual(sums(journal.lines),{debit:533.6,credit:533.6});
});
test('never allow a nonstock delivery service to fake a warehouse purchase',()=>{
 const fake={...sku,id:'srv-delivery',stockQuantity:0};
 assert.throws(()=>run({items:[{itemId:fake.id,quantity:1,unitPrice:10}]},
  {stockRows:[{record_id:fake.id,value:fake,version:2}]}),
  /MINI_PURCHASE_SERVICE_USE_EXPENSE/);
});

test('v2 foreign purchase uses the desktop purchase builder with selected stock and native tender',()=>{
 const options={financialContract:2,currency:'USD',exchangeRate:4,cashCurrency:'USD',cashExchangeRate:4,bankCurrency:'ILS',bankExchangeRate:1,warehouseId:'second',cashPaidAmount:10,cashTreasuryCode:'CASH-1101',bankPaidAmount:20,bankTreasuryCode:'CASH-1102'};
 const cash=t('treasury-cash-main','CASH-1101','cash_box');cash.value.currencyBalances={ILS:400,USD:100};
 const row={...stock[0],value:{...sku,warehouseStock:{main:60,second:40},warehouseStocks:{main:60,second:40}}};
 const result=run(options,{warehouseId:'second',warehouseName:'second',warehouses:[{id:'main',name:'main',status:'active'},{id:'second',name:'second',status:'active'}],stockRows:[row],treasuryRows:[cash,t('bank','CASH-1102','bank')],currencies:[{code:'USD',symbol:'$'},{code:'ILS',symbol:'₪'}]});
 const find=(e,id)=>result.command.changes.find(c=>c.entity===e&&(!id||c.id===id)).value;
 assert.equal(find('purchases').baseTotalAmount,1920);assert.equal(find('purchases').basePaidAmount,60);assert.equal(find('purchases').paidAmount,15);
 assert.deepEqual(find('inventory').warehouseStock,{main:60,second:44});
 assert.equal(find('stockMovements').warehouseBalanceBefore,40);assert.equal(find('stockMovements').warehouseBalanceAfter,44);
 assert.equal(find('treasuries','treasury-cash-main').currencyBalances.USD,90);
 assert.equal(find('treasuries','treasury-cash-main').balance,760);
 assert.equal(find('parties').balance,-1870);
 assert.equal(find('journalEntries').lines.reduce((n,l)=>n+l.debit-l.credit,0),0);
});
test('v2 foreign expense uses base ledger with no inventory, and rejects unavailable native cash',()=>{
 const fields={documentType:'expense',expenseAccountCode:'5105',financialContract:2,currency:'USD',exchangeRate:4,cashCurrency:'USD',cashExchangeRate:4,bankCurrency:'ILS',bankExchangeRate:1,cashPaidAmount:10,cashTreasuryCode:'CASH-1101'};
 const cash=t('treasury-cash-main','CASH-1101','cash_box');cash.value.currencyBalances={ILS:400,USD:100};
 const result=run(fields,{treasuryRows:[cash],currencies:[{code:'USD',symbol:'$'}]});
 const find=e=>result.command.changes.find(c=>c.entity===e)?.value;
 assert.equal(find('expenses').baseTotalAmount,1920);assert.equal(find('expenses').basePaidAmount,40);
 assert.equal(find('inventory'),undefined);assert.equal(find('treasuries').currencyBalances.USD,90);
 assert.equal(find('parties').balance,-1890);
 assert.equal(find('journalEntries').lines.reduce((n,l)=>n+l.debit-l.credit,0),0);
 assert.throws(()=>run(fields),/FX_INSUFFICIENT_NATIVE_BALANCE/);
});

test('first receipt into one of multiple warehouses persists explicit zero partitions for later sales',()=>{
 const fresh={...stock[0],value:{...sku,stockQuantity:0,warehouseStock:{}}};
 const result=run({financialContract:2,currency:'ILS',exchangeRate:1,warehouseId:'second'},{warehouseId:'second',warehouseName:'second',warehouses:[{id:'main',name:'main',status:'active'},{id:'second',name:'second',status:'active'}],stockRows:[fresh]});
 const item=result.command.changes.find(c=>c.entity==='inventory').value;
 assert.deepEqual(item.warehouseStock,{main:0,second:4});
 assert.deepEqual(item.warehouseStocks,{main:0,second:4});
});


test('custom Telegram expense type is not silently converted to other and is bound to its configured operating account',()=>{
 const type={id:'expense-type-delivery',label:'مواصلات ونقل',code:'5206',active:true};
 const fields={documentType:'expense',expenseCategory:type.id,expenseAccountCode:'5206'};
 const opts={expenseCategoryRegistry:[type],accountRows:[...accounts,acc('5206','expense')]};
 const out=run(fields,opts),exp=change(out,'expenses')[0].value;
 assert.equal(exp.category,type.id);assert.equal(exp.categoryName,type.label);assert.equal(exp.expenseAccountCode,'5206');
 assert.equal(change(out,'journalEntries')[0].value.lines[0].accountCode,'5206');
 assert.throws(()=>run({...fields,expenseAccountCode:'5105'},opts),/MINI_FINANCIAL_EXPENSE_CATEGORY_ACCOUNT_MISMATCH/);
 assert.throws(()=>run(fields,{...opts,expenseCategoryRegistry:[{...type,active:false}]}),/MINI_FINANCIAL_EXPENSE_CATEGORY_INVALID/);
 assert.throws(()=>run(fields,{...opts,expenseCategoryRegistry:[]}),/MINI_FINANCIAL_EXPENSE_CATEGORY_INVALID/);
});
