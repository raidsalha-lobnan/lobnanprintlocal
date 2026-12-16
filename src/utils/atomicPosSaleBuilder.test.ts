import test from 'node:test';
import assert from 'node:assert/strict';
import {buildNewAtomicPosSale} from '../sync-next/atomicPosSaleBuilder';
import {buildAtomicInvoicePosting} from '../sync-next/accountingBundle';
import {validateAtomicInvoicePosting} from '../../local-server/atomic-invoice-posting.mjs';

import {generateAccountStatement} from './statementGenerator';
import {invoiceReceiptDetails} from './statementPrintLayout';
import {authoritativeAtomicSaleEffect} from '../../local-server/atomic-pos-ledger-scope.mjs';
import {invoiceAmounts} from '../../local-server/invoice-revision-ledger.mjs';
import {validateProposedInvoice} from '../../local-server/invoice-revision-arithmetic.mjs';

const item=(id:string,price:number,cost:number,stockQuantity=20,category='print_raw')=>({
  id,code:id,name:id,category,purchasePrice:cost,sellingPrice:price,
  stockQuantity,barcode:id
}) as any;
const snapshot=(entity:string,thing:any,version=1)=>({
  id:thing.id,version,pending:false,value:thing
});
const parent={id:'parent-a',code:'CUST-0002',type:'customer',name:'Main A',
  phone:'',balance:40,openingBalance:0};
const builder=(overrides:Record<string,any>={})=>{
  const sheet=item('stock-A',20,5);
  const delivery=item('srv-delivery',15,0,0,'services');
  return buildNewAtomicPosSale({
    invoiceId:'inv-pos-unique-123',commandId:'command-atomic-123',
    createdAt:'2026-11-13T10:00:00.000Z',
    items:[{item:sheet,quantity:2},{item:delivery,quantity:1}],
    customerId:parent.id,customerName:parent.name,paymentMethod:'credit',
    options:{paidAmount:0,subCustomerName:'Transient Debtor',...(overrides.options||{})},
    vatRate:0,inventory:[snapshot('inventory',sheet)],parties:[snapshot('parties',parent)],
    ...Object.fromEntries(Object.entries(overrides).filter(([k])=>k!=='options'))
  });
};
const command=posting=>({
 id:posting.commandId,workspaceId:'lobnan_main',atomicInvoiceId:posting.invoiceId,
 changes:buildAtomicInvoicePosting(posting).map(change=>({
   ...change,expectedVersion:change.entity==='inventory'?1:0
 }))
});

test('credit sale with delivery, inventory, journals and transient customer is one atomic command',()=>{
  const {posting,invoice}=builder();
  assert.equal(invoice.totalAmount,55);
  assert.equal(invoice.remainingAmount,55);
  assert.equal(posting.journals.length,2);
  assert.equal(posting.stockMovements.length,1);
  assert.equal(posting.inventoryChanges.length,1);
  assert.equal(posting.partyChanges.length,1);
  assert.equal(posting.partyChanges[0].value?.balance,55);
  assert.equal(invoice.subCustomerId,posting.partyChanges[0].id);
  assert.equal(posting.partyChanges.filter(p=>p.id===invoice.subCustomerId).length,1);
  assert.equal(posting.partyChanges[0].value?.code,'SUB-0001');
  assert.equal((posting.stockMovements[0].value as any).sourceInvoiceId,invoice.id);
  assert.equal((posting.inventoryChanges[0].value as any).stockQuantity,18);
  const revenue=posting.journals.find(j=>(j.value as any).referenceType==='pos_invoice')!;
  assert.equal((revenue.value as any).lines.find((l:any)=>l.accountCode==='2104').credit,15);
  assert.equal((revenue.value as any).lines.find((l:any)=>l.accountCode==='4101').credit,40);
  assert.equal(validateAtomicInvoicePosting(command(posting)),true);
});

test('a NEW POS invoice accepts an already negative stock balance and posts all evidence atomically',()=>{
  const stock=item('PRI-00001',150,90,-1);
  const {posting,invoice}=builder({
    items:[{item:stock,quantity:1}],
    inventory:[snapshot('inventory',stock)],
    options:{subCustomerName:'',paidAmount:0}
  });
  assert.equal(invoice.invoiceNumber,'TEMP-inv-pos-unique-123');
  assert.equal(invoice.isAccountingPosted,true);
  assert.equal(posting.stockMovements.length,1);
  const movement=posting.stockMovements[0].value as any;
  assert.equal(movement.balanceBefore,-1);
  assert.equal(movement.balanceAfter,-2);
  assert.equal((posting.inventoryChanges[0].value as any).stockQuantity,-2);
  assert.equal(validateAtomicInvoicePosting(command(posting)),true);
});

test('a non-numeric prior stock still fails safely before a financial command is queued',()=>{
  const stock=item('invalid-stock',150,90,20);
  stock.stockQuantity='not-a-balance';
  assert.throws(()=>builder({
    items:[{item:stock,quantity:1}],
    inventory:[snapshot('inventory',stock)],
    options:{subCustomerName:'',paidAmount:0}
  }),/POS_INVALID_PREVIOUS_STOCK/);
});

test('retry keeps exact financial command bytes and official number stays temporary until receipt',()=>{
  const a=builder(),b=builder();
  assert.deepEqual(a,b);
  assert.equal(a.invoice.invoiceNumber,'TEMP-inv-pos-unique-123');
  assert.equal(command(a.posting).changes.length,6);
});

test('unpriced physical goods cannot be posted; quotation can remain unposted',()=>{
  const goods=item('free-stock',12,0,3);
  const input={items:[{item:goods,quantity:1}],inventory:[snapshot('inventory',goods)]};
  assert.throws(()=>builder({...input,options:{subCustomerName:'',paidAmount:12}}),/POS_PURCHASE_COST_REQUIRED/);
  const {posting,invoice}=builder({...input,options:{subCustomerName:'',paidAmount:0,workflowStatus:'quotation'}});
  assert.equal(invoice.isAccountingPosted,false);
  assert.equal(posting.stockMovements.length,0);
  assert.equal(posting.journals.length,0);
});

test('different parent with identical transient customer name never reuses another debtor record',()=>{
  const a=parent,b={...parent,id:'parent-b',code:'CUST-0003',name:'Main B'};
  const other={...parent,id:'sub-a',parentPartyId:a.id,isSubCustomer:true,name:'Transient Debtor',balance:10};
  const {posting,invoice}=builder({customerId:b.id,customerName:b.name,
    parties:[snapshot('parties',a),snapshot('parties',b),snapshot('parties',other)]});
  assert.notEqual(invoice.subCustomerId,other.id);
  assert.equal(invoice.subCustomerId,'pt-sub-inv-pos-unique-123');
  assert.equal((posting.partyChanges[0].value as any).parentPartyId,b.id);
});

test('existing legitimate debtor gets updated balance instead of new party',()=>{
  const existing={...parent,id:'sub-b',parentPartyId:parent.id,isSubCustomer:true,
    name:'Transient Debtor',balance:13};
  const {posting}=builder({parties:[snapshot('parties',parent),snapshot('parties',existing)]});
  assert.equal(posting.partyChanges[0].id,'sub-b');
  assert.equal((posting.partyChanges[0].value as any).balance,68);
});

test('invalid cost, missing stock and overpayment without tender fail before any persistent operation',()=>{
  assert.throws(()=>builder({items:[{item:item('missing',15,4),quantity:1}]}),
    /POS_STOCK_ITEM_MISSING/);
  assert.throws(()=>builder({options:{paidAmount:60}}),/POS_OVERPAYMENT/);
  assert.throws(()=>builder({items:[{item:item('bad',15,-1),quantity:1}],
    inventory:[snapshot('inventory',item('bad',15,-1))]}),/POS_INVALID_COST/);
});

test('non-posted quotation cannot create journals or deduct stock',()=>{
  const {posting,invoice}=builder({options:{workflowStatus:'quotation',paidAmount:0}});
  assert.equal(invoice.isAccountingPosted,false);
  assert.equal(posting.journals.length,0);
  assert.equal(posting.stockMovements.length,0);
  assert.equal(posting.inventoryChanges.length,0);
  assert.equal(validateAtomicInvoicePosting(command(posting)),true);
});

test('reject incomplete and tampered bundles before writing to database',()=>{
  const {posting}=builder();
  const c=command(posting);
  c.changes=c.changes.filter(c=>c.entity!=='stockMovements');
  assert.throws(()=>validateAtomicInvoicePosting(c),/ATOMIC_POSTING_INVENTORY_UPDATE_EXTRA|ATOMIC_POSTING_STOCK_MOVEMENT_REQUIRED/);
  const d=command(posting);
  const revenue=d.changes.find(x=>x.entity==='journalEntries'&&(x.value as any).referenceType==='pos_invoice')!;
  (revenue.value as any).lines.find((x:any)=>x.accountCode==='2104').credit=0;
  assert.throws(()=>validateAtomicInvoicePosting(d));
});

test('invoice USD 80 x 2 and USD 50 tender preserve original values and exact ILS accounting',()=>{
 const stock=item('stock-A',80,5);
 const {posting,invoice}=builder({
  items:[{item:stock,quantity:2,unitPrice:80}],
  inventory:[snapshot('inventory',stock)],
  paymentMethod:'cash',
  options:{currency:'USD',currencySymbol:'$',exchangeRate:3.209,paidAmount:50,
   cashPaidAmount:50,cashCurrency:'USD',cashExchangeRate:3.209,cashTreasuryCode:'CASH-1101'}
 });
 assert.equal(invoice.totalAmount,160);
 assert.equal(invoice.baseTotalAmount,513.44);
 assert.equal(invoice.cashPaidAmount,50);
 assert.equal(invoice.cashCurrency,'USD');
 assert.equal(invoice.cashExchangeRate,3.209);
 assert.equal(invoice.basePaidAmount,160.45);
 assert.equal(invoice.remainingAmount,110);
 assert.equal(invoice.baseRemainingAmount,352.99);
 assert.equal(posting.partyChanges[0].value?.balance,352.99);
 assert.equal(validateAtomicInvoicePosting(command(posting)),true);
});
test('mixed tender currencies remain separate from invoice currency and exact receivable is preserved',()=>{
 const stock=item('stock-A',80,5);
 const {posting,invoice}=builder({
  items:[{item:stock,quantity:2,unitPrice:80}],inventory:[snapshot('inventory',stock)],
  paymentMethod:'cash',
  options:{currency:'USD',currencySymbol:'$',exchangeRate:3.209,paidAmount:56.23,
   cashPaidAmount:50,cashCurrency:'USD',cashExchangeRate:3.209,cashTreasuryCode:'CASH-1101',
   bankPaidAmount:20,bankCurrency:'ILS',bankExchangeRate:1,bankTreasuryCode:'CASH-1103'}
 });
 assert.equal(invoice.totalAmount,160);
 assert.equal(invoice.basePaidAmount,180.45);
 assert.equal(invoice.baseRemainingAmount,332.99);
 assert.equal(invoice.bankPaidAmount,20);
 assert.equal(invoice.bankCurrency,'ILS');
 assert.equal(invoice.cashPaidAmount,50);
 assert.equal(invoice.remainingAmount,103.77);
 assert.equal(validateAtomicInvoicePosting(command(posting)),true);
});

import {saleDiscountAmounts,invoiceLevelDiscount} from './salesDiscount';
test('cashier, actual atomic sale and server validation agree for line and invoice discounts',()=>{
 const stock=item('discount-stock',100,20);
 for(const [line,manual,type,expected] of [[0,0,'amount',100],[10,0,'amount',90],[0,5,'amount',95],[10,5,'amount',85],[10,5,'percent',85]] as const){
  const lines=[{item:stock,quantity:1,unitPrice:100,discount:line}];
  const calc=saleDiscountAmounts(lines,100,manual,type);
  for(const cash of [false,true]){
   const {posting,invoice}=builder({items:lines,inventory:[snapshot('inventory',stock)],paymentMethod:cash?'cash':'credit',options:{subCustomerName:'',overallDiscount:calc.overallDiscount,paidAmount:cash?expected:0,...(cash?{cashPaidAmount:expected,cashTreasuryCode:'CASH-1101'}:{})}});
   assert.equal(invoice.discountTotal,100-expected);
   assert.equal(invoice.discountTotal,calc.discountTotal);
   assert.equal(invoice.items[0].total,100-line);
   assert.equal(invoice.totalAmount,expected);
   assert.equal(invoice.remainingAmount,cash?0:expected);
   assert.equal(invoiceLevelDiscount(invoice.discountTotal,invoice.items),calc.overallDiscount);
   const journal=posting.journals.find(j=>(j.value as any).referenceType==='pos_invoice')!;
   assert.equal((journal.value as any).lines.find(l=>l.accountCode==='4101').credit,expected);
   assert.equal(validateAtomicInvoicePosting(command(posting)),true);
  }
 }
});
test('multi-line discount, VAT and foreign currency remain consistent on the actual builder',()=>{
 const stock=item('discount-stock',100,20);
 const lines=[{item:stock,quantity:1,unitPrice:100,discount:10},{item:stock,quantity:2,unitPrice:100,discount:20}];
 const calc=saleDiscountAmounts(lines,300,5,'percent');
 const {posting,invoice}=builder({items:lines,inventory:[snapshot('inventory',stock)],options:{subCustomerName:'',overallDiscount:calc.overallDiscount,paidAmount:0,taxRate:10,currency:'USD',exchangeRate:3}});
 assert.equal(invoice.discountTotal,45);assert.equal(invoice.taxAmount,25.5);assert.equal(invoice.totalAmount,280.5);assert.equal(invoice.baseTotalAmount,841.5);
 assert.equal(validateAtomicInvoicePosting(command(posting)),true);
});

const customer={...parent,balance:441,openingBalance:441,openingBalanceType:'debit'};
const paper=item('paper',3,1);
const drawers=[
  {id:'treasury-cash-main',isDefault:true,name:'Main',accountCode:'CASH-1101',type:'cash_box'},
  {id:'bank',name:'Bank',accountCode:'CASH-1103',type:'bank_account'}
].map(t=>({...t,status:'active',balance:0,currencyBalances:{ILS:0},transactions:[]}));
function accountSale(cash:number,bank:number){
  return builder({items:[{item:paper,quantity:1}],inventory:[snapshot('inventory',paper)],
    parties:[snapshot('parties',{...customer,openingBalance:0})],paymentMethod:bank?cash?'cash_bank':'bank_transfer':'cash',
    options:{subCustomerName:'',cashPaidAmount:cash,bankPaidAmount:bank,paidAmount:cash+bank,
      cashTreasuryCode:'CASH-1101',bankTreasuryCode:'CASH-1103',paymentNotes:'test-note'}});
}
for(const [cash,bank] of [[400,0],[0,400],[150,250]]){
 test('customer account payment '+cash+' cash / '+bank+' bank',()=>{
  const {posting,invoice}=accountSale(cash,bank);
  const cmd=command(posting);
  assert.equal(validateAtomicInvoicePosting(cmd),true);
  validateProposedInvoice(invoice);
  assert.equal(invoiceAmounts(invoice).outstanding,-39700);
  const wrongSplit=structuredClone(cmd);
  const altered=wrongSplit.changes.find(c=>c.entity==='invoices')!.value as any;
  altered.cashBaseAmount=200;
  altered.bankBaseAmount=200;
  assert.throws(()=>validateAtomicInvoicePosting(wrongSplit),/RECEIVABLE_MISMATCH/);
  assert.equal(invoice.remainingAmount,0);
  assert.equal(invoice.baseRemainingAmount,0);
  assert.equal(posting.partyChanges[0].value?.balance,44);
  assert.equal(authoritativeAtomicSaleEffect(cmd,posting.partyChanges[0],customer).balance,44);
  assert.throws(()=>authoritativeAtomicSaleEffect(cmd,posting.partyChanges[0],{...customer,code:'CUST-0001'}));
  assert.equal(cmd.changes.some(x=>x.entity==='vouchers'),false);
  invoice.invoiceNumber='INV-00000001';
  const statement=generateAccountStatement({party:customer as any,invoices:[invoice],purchases:[],vouchers:[],treasuries:drawers as any});
  assert.equal(statement.rows.length,2);
  assert.equal(statement.closingBalance,44);
  const row=statement.rows[1];
  assert.equal(row.credit,400);
  assert.equal(row.typeLabel,'دفعة ضمن فاتورة مبيعات');
  assert.equal(row.referenceNumber,invoice.invoiceNumber);
  const details=invoiceReceiptDetails(row.invoiceTenders!,row.voucherNotes);
  assert.deepEqual(details,cash&&bank?['الصندوق: Main   |   150.00 ₪','الصندوق: Bank   |   250.00 ₪','ملاحظة: test-note']:
    ['الصندوق: '+(cash?'Main':'Bank')+'   |   ملاحظة: test-note']);
  assert.throws(()=>validateAtomicInvoicePosting({...cmd,changes:cmd.changes.filter(c=>c.entity!=='parties')}));
 });
}

test('PostgreSQL: retrying a mixed account payment credits one customer and deposits each leg once',
 {skip:!process.env.TEST_DATABASE_URL},async()=>{
  const {createRequire}=await import('node:module');
  const pg=createRequire(new URL('../../local-server/package.json',import.meta.url))('pg');
  const {SyncService}=await import('../../local-server/sync-service.mjs');
  const pool=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL});
  try{
   await pool.query(await (await import('node:fs/promises')).readFile(new URL('../../local-server/schema.sql',import.meta.url),'utf8'));
   const workspace='ci-mixed-'+crypto.randomUUID();
   const svc=new SyncService(pool);
   const seed=(entity:string,value:any)=>({entity,id:value.id,expectedVersion:0,value});
   await svc.push(workspace,{id:'seed-account-payment',workspaceId:workspace,changes:[
    seed('parties',{...customer,openingBalance:0}),seed('inventory',paper),...drawers.map(t=>seed('treasuries',t)),
    ...['1101','1102','1201','4101','5101','1301'].map(code=>seed('accounts',{id:'account-'+code,code,
      name:'Test '+code,type:code==='4101'?'revenue':code==='5101'?'expense':'asset',balance:0}))
   ]});
   const cmd=JSON.parse(JSON.stringify(command(accountSale(150,250).posting)));
   cmd.workspaceId=workspace;
   for(const c of cmd.changes)if(c.entity==='parties')c.expectedVersion=1;
   const posted=await svc.push(workspace,cmd);
   assert.deepEqual(await svc.push(workspace,cmd),posted);
   const {records}=await svc.bootstrap(workspace);
   const find=(id:string)=>records.find(r=>r.id===id).value;
   assert.equal(find(customer.id).balance,44);
   assert.equal(find('account-4101').balance,3);
   assert.equal(find('account-1201').balance,-397);
   assert.equal(find('treasury-cash-main').balance,150);
   assert.equal(find('bank').balance,250);
   assert.equal(find('treasury-cash-main').transactions.length,1);
   assert.equal(find('bank').transactions.length,1);
   assert.equal(records.filter(r=>r.entity==='vouchers').length,0);
  }finally{await pool.end()}
 });
