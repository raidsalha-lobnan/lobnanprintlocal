import {buildPurchasePostingChanges} from './purchase-revision-core.compiled.mjs';
import {TRANSFER_ACCOUNTS} from './account-transfer-plan.mjs';
import {CASH_SUPPLIER_ID} from './cash-supplier.mjs';
import {expenseCategoryDefinition,isCustomExpenseCategoryId} from './expense-posting-builder.compiled.mjs';
import {nativeBalances} from './treasury-currency-book.compiled.mjs';
// Server-only Telegram mini purchase/expense posting. All values are computed
// from authoritative SQL records and become one atomic sync command.
import {validateCommand,validateJournal,InputError} from './sync-domain.mjs';

const fail=code=>{throw new InputError(code,422);};
const cents=value=>{
 if(!Number.isFinite(value)||value<0||value>1e12)fail('MINI_FINANCIAL_AMOUNT_INVALID');
 return Math.round((value+Number.EPSILON)*100);
};
const money=minor=>Number((minor/100).toFixed(2));
const qty3=n=>Number(n.toFixed(3));
const validNonNegative=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0;

export const MINI_EXPENSE_CATEGORIES=Object.freeze({
 maintenance:'صيانة وإصلاح',rent:'إيجارات',utilities:'خدمات ومرافق',
 marketing:'تسويق وإعلان',hospitality:'ضيافة',supplies:'مستلزمات',other:'مصروفات أخرى'
});

export function miniPurchaseAmounts(body,stockById,vatRate){
 if(!Number.isFinite(vatRate)||vatRate<0||vatRate>100)
  fail('MINI_PURCHASE_TAX_RATE_INVALID');
 if(!Array.isArray(body.items)||body.items.length===0||body.items.length>25)
  fail('MINI_PURCHASE_ITEMS_INVALID');
 const source=body.items.map(line=>{
  const stock=stockById.get(line.itemId);
  if(!stock||!stock.value)fail('MINI_PURCHASE_ITEM_NOT_FOUND');
  if(line.itemId==='srv-delivery'&&body.documentType==='purchase')
   fail('MINI_PURCHASE_SERVICE_USE_EXPENSE');
  const item=stock.value;
  const quantity=line.hasDimensions
   ?qty3(line.length*(item.unitCalculationType==='linear'?1:line.width)*line.count)
   :Number(line.quantity);
  if(!Number.isFinite(quantity)||quantity<=0||quantity>1e6)
   fail('MINI_PURCHASE_ITEM_QUANTITY_INVALID');
  const gross=cents(Number((quantity*line.unitPrice).toFixed(2)));
  return {line,item,quantity,gross};
 });
 const gross=source.reduce((n,s)=>n+s.gross,0);
 const discount=cents(Number(body.overallDiscount||0));
 if(discount>gross)fail('MINI_PURCHASE_DISCOUNT_EXCEEDS_GROSS');
 const subtotal=gross-discount;
 const tax=Math.round((subtotal*vatRate+Number.EPSILON)/100);
 const total=subtotal+tax;
 if(total<=0)fail('MINI_PURCHASE_TOTAL_MUST_BE_POSITIVE');
 const paid=cents(Number(body.paidAmount||0));
 if(body.financialContract!==2&&paid>total)fail('MINI_PURCHASE_PAYMENT_EXCEEDS_TOTAL');
 let allocatedNet=0,allocatedTax=0;
 const items=source.map((r,index)=>{
  const last=index===source.length-1;
  const net=last?subtotal-allocatedNet:
   Math.round(subtotal*r.gross/gross);
  const vat=last?tax-allocatedTax:
   Math.round(tax*r.gross/gross);
  allocatedNet+=net;allocatedTax+=vat;
  return {itemId:r.line.itemId,itemCode:r.item.code,itemName:r.item.name,
   barcode:r.item.barcode||'',unit:r.item.unit||'',
   unitCalculationType:r.item.unitCalculationType||'unit',
   notes:r.line.notes,hasDimensions:r.line.hasDimensions,
   length:r.line.hasDimensions?r.line.length:0,
   width:r.line.hasDimensions?r.line.width:0,
   count:r.line.hasDimensions?r.line.count:1,
   quantity:r.quantity,unitPrice:r.line.unitPrice,
   discount:money(r.gross-net),tax:money(vat),
   total:money(net),totalAfterTax:money(net+vat)};
 });
 if(items.some(row=>row.total<0||row.tax<0))fail('MINI_PURCHASE_LINE_ALLOCATION_INVALID');
 return {items,subtotal:money(subtotal),taxAmount:money(tax),
  totalAmount:money(total),paidAmount:money(paid),
  remainingAmount:money(Math.max(0,total-paid)),overallDiscount:money(discount),
  taxRate:vatRate};
}

export function miniFinancialChanges(input){
 const {body,draftId,createdAt,documentNumber,supplierRow,stockRows,treasuryRows,
  accountRows,warehouseId,warehouseName,vatRate,actor,employeeRow,currencies=[],warehouses=[],expenseCategoryRegistry}=input;
 const type=body.documentType;
 if(!['purchase','expense'].includes(type))fail('MINI_FINANCIAL_TYPE_INVALID');
 const id=(type==='purchase'?'pur-mini-':'exp-mini-')+draftId;
 const stock=new Map(stockRows.map(row=>[row.record_id,row]));
 const amount=miniPurchaseAmounts(body,stock,vatRate);
 const counterparty=employeeRow?.value||supplierRow?.value;
 if(!counterparty)fail('MINI_FINANCIAL_COUNTERPARTY_MISSING');
 const counterpartyName=counterparty.name;
 const fx=body.exchangeRate||1,currency=body.currency||'ILS';
 const cashBase=cents((body.cashPaidAmount||0)*(body.cashExchangeRate||1)),bankBase=cents((body.bankPaidAmount||0)*(body.bankExchangeRate||1));
 const paidMinor=body.financialContract===2?cashBase+bankBase:cents(amount.paidAmount);
 const totalBase=cents(amount.totalAmount*fx),remainingMinor=totalBase-paidMinor;
 if(remainingMinor<0)fail('MINI_PURCHASE_PAYMENT_EXCEEDS_TOTAL');
 const symbol=c=>currencies.find(x=>x.code===c)?.symbol||(c==='ILS'?'₪':c);
 const kind=body.counterpartyKind;
 if(!['supplier','customer','employee'].includes(kind)||
    (kind==='employee'?employeeRow?.record_id!==body.customerId:supplierRow?.record_id!==body.customerId||![kind,'both'].includes(supplierRow?.value?.type)))
  fail('MINI_FINANCIAL_COUNTERPARTY_MISSING');
 if(kind==='supplier'&&body.customerId===CASH_SUPPLIER_ID&&remainingMinor>0)
  fail('CASH_SUPPLIER_REQUIRES_FULL_PAYMENT');
 if(kind==='customer'&&(counterparty.code==='CUST-0001'||['pt-cust-1','cust-0001','c-0001','1'].includes(body.customerId.toLowerCase())))
  fail('MINI_FINANCIAL_CASH_CUSTOMER_INVALID');
 const counterpartyLedger=TRANSFER_ACCOUNTS[kind].code;
 const accountByCode=new Map(accountRows.map(row=>[row.value?.code,row]));
 const expAccount=type==='expense'?accountByCode.get(body.expenseAccountCode):null;
 if(type==='expense'&&(!expAccount||!['expense'].includes(expAccount.value.type)||
   !String(expAccount.value.code).startsWith('5')))
  fail('MINI_FINANCIAL_EXPENSE_ACCOUNT_INVALID');
 const customCategory=type==='expense'&&isCustomExpenseCategoryId(body.expenseCategory)?expenseCategoryDefinition(expenseCategoryRegistry,body.expenseCategory):null;
 if(type==='expense'&&!Object.hasOwn(MINI_EXPENSE_CATEGORIES,body.expenseCategory)&&!customCategory?.active)
  fail('MINI_FINANCIAL_EXPENSE_CATEGORY_INVALID');
 if(customCategory&&(!customCategory.active||expAccount.value.code!==customCategory.code))fail('MINI_FINANCIAL_EXPENSE_CATEGORY_ACCOUNT_MISMATCH');
 if(type==='purchase'&&!warehouseId)fail('MINI_FINANCIAL_WAREHOUSE_MISSING');
 const legConfigs=[
  {kind:'cash',amount:body.cashPaidAmount||0,code:body.cashTreasuryCode},
  {kind:'bank',amount:body.bankPaidAmount||0,code:body.bankTreasuryCode}
 ];
 const treasuries=new Map(treasuryRows.map(row=>[row.value?.accountCode,row]));
 const legs=legConfigs.filter(leg=>leg.amount>0).map(leg=>{
  const row=treasuries.get(leg.code);
  if(!row||row.value.status!=='active')fail('MINI_FINANCIAL_TREASURY_NOT_FOUND');
  if(leg.kind==='cash'&&row.value.type!=='cash_box')
   fail('MINI_FINANCIAL_CASH_TREASURY_TYPE');
  if(leg.kind==='bank'&&row.value.type==='cash_box')
   fail('MINI_FINANCIAL_BANK_TREASURY_TYPE');
  const currency=body[leg.kind+'Currency']||'ILS',rate=body[leg.kind+'ExchangeRate']||1;
  if(leg.kind==='bank'&&(row.value.currency||'ILS')!==currency)fail('MINI_FINANCIAL_BANK_CURRENCY_MISMATCH');
  return {...leg,row,currency,rate,base:money(cents(leg.amount*rate))};
 });
 const legTotal=legs.reduce((s,leg)=>s+cents(leg.base),0);
 if(legTotal!==paidMinor)fail('MINI_FINANCIAL_SETTLEMENT_MISMATCH');
 const accountingChanges=[];
 const value={
  id,source:'telegram-mini',
  counterpartyType:body.counterpartyKind,
  counterpartyId:body.customerId,counterpartyName,
  ...(employeeRow?{employeeId:employeeRow.record_id}:{}),
  date:body.date||createdAt.slice(0,10),
  notes:body.notes,items:amount.items,overallDiscountAmount:amount.overallDiscount,
  currency,currencySymbol:symbol(currency),exchangeRate:fx,
  subtotal:amount.subtotal,taxRate:amount.taxRate,taxAmount:amount.taxAmount,
  totalAmount:amount.totalAmount,paidAmount:amount.paidAmount,
  baseTotalAmount:money(totalBase),basePaidAmount:money(paidMinor),
  remainingAmount:amount.remainingAmount,paymentMethod:body.paymentMethod,
  status:remainingMinor===0?'paid':paidMinor>0?'partial':'unpaid',
  cashPaidAmount:body.cashPaidAmount||0,bankPaidAmount:body.bankPaidAmount||0,
  cashPaymentCurrency:body.cashCurrency||'ILS',bankPaymentCurrency:body.bankCurrency||'ILS',
  cashPaymentExchangeRate:body.cashExchangeRate||1,bankPaymentExchangeRate:body.bankExchangeRate||1,
  cashTreasuryAccountCode:body.cashTreasuryCode||'',
  bankTreasuryAccountCode:body.bankTreasuryCode||'',
  cashBasePaidAmount:money(cashBase),bankBasePaidAmount:money(bankBase),
  paymentReceiptNote:body.paymentNotes,createdAt,
  ...(legs.length===1?{treasuryAccountCode:legs[0].code}:{}),
  ...(actor.branchId?{branchId:actor.branchId}:{})
 };
 const journalId='je-mini-'+draftId;
 if(type==='purchase'){
  Object.assign(value,{invoiceNumber:documentNumber,inventoryLedgerAccountCode:'1301',
   supplierId:body.counterpartyKind==='supplier'?supplierRow?.record_id:undefined,
   customerId:body.counterpartyKind==='customer'?supplierRow?.record_id:undefined,
   supplierName:counterpartyName,warehouse:warehouseName,
   supplierInvoiceNumber:body.supplierInvoiceNumber||undefined});
  if(body.financialContract===2){
   Object.assign(value,{warehouseId,warehouseName,financialContract:2});
   const groupedItems=new Map(),stockValuesBase=new Map();
   for(const line of amount.items){
    const prior=groupedItems.get(line.itemId)||{quantity:0,net:0};
    groupedItems.set(line.itemId,{quantity:qty3(prior.quantity+line.quantity),net:prior.net+cents(line.total)});
   }
   let allocated=0,index=0;
   for(const [itemId,g] of groupedItems){
    const subtotal=cents(amount.subtotal*fx);
    const cost=++index===groupedItems.size?subtotal-allocated:Math.round(g.net*fx);
    if(cost<0)fail('MINI_PURCHASE_LINE_ALLOCATION_INVALID');
    allocated+=cost;stockValuesBase.set(itemId,money(cost));
   }
   const versionMap=new Map([...stockRows,...accountRows,...treasuryRows,...(supplierRow?[supplierRow]:[])].map(r=>[r.record_id,Number(r.version)]));
   const changes=buildPurchasePostingChanges({newPur:value,groupedItems,stockValuesBase,inventory:stockRows.map(r=>({...r.value,id:r.record_id})),parties:supplierRow?[{...supplierRow.value,id:supplierRow.record_id}]:[],accounts:accountRows.map(r=>r.value),accountIds:new Map(accountRows.map(r=>[r.value.code,r.record_id])),currencies,warehouses,verifiedPayments:legs.map(l=>({...l,treasuryCode:l.code,treasury:{...l.row.value,id:l.row.record_id}})),baseTotalAmount:money(totalBase),baseSubtotal:money(cents(amount.subtotal*fx)),baseTaxAmount:money(totalBase-cents(amount.subtotal*fx)),unpaidBase:money(remainingMinor),now:createdAt}).map(c=>({...c,expectedVersion:versionMap.get(c.id)||0}));
   // The desktop receipt builder treats an absent registered stock key as
   // zero only after proving the aggregate. Materialize those zero entries so
   // a subsequent strict, server-verified multi-warehouse sale can use the
   // newly received item without asking the user to reconcile it again.
   if(warehouses.length>1)for(const c of changes.filter(x=>x.entity==='inventory')){
    const map=c.value.warehouseStock;
    if(!map||Math.abs(Object.values(map).reduce((n,v)=>n+Number(v),0)-c.value.stockQuantity)>0.000001)fail('MINI_PURCHASE_WAREHOUSE_AGGREGATE_MISMATCH');
    c.value.warehouseStock=Object.fromEntries(warehouses.map(w=>[w.id,map[w.id]??0]));
    c.value.warehouseStocks=Object.fromEntries(warehouses.map(w=>[w.name,c.value.warehouseStock[w.id]]));
   }
   const command={id:draftId,workspaceId:input.workspace,actorId:actor.id,createdAt:Date.parse(createdAt),attempts:0,retryAt:0,status:'pending',changes};
   validateCommand(command,input.workspace);
   return {command,id,documentNumber,amount,partyName:counterpartyName};
  }
  accountingChanges.push({entity:'purchases',id,expectedVersion:0,value});
 }else{
  Object.assign(value,{
   invoiceNumber:documentNumber,expenseInvoiceNumber:documentNumber,
   documentType:'purchase_invoice',source:'telegram-mini',
   supplierId:body.counterpartyKind==='supplier'?supplierRow?.record_id:undefined,
   customerId:body.counterpartyKind==='customer'?supplierRow?.record_id:undefined,
   employeeId:employeeRow?.record_id,
   supplierName:counterpartyName,beneficiary:counterpartyName,
   expenseAccountCode:expAccount.value.code,
   expenseAccountName:expAccount.value.name,
   category:body.expenseCategory,
   categoryName:customCategory?.label||MINI_EXPENSE_CATEGORIES[body.expenseCategory],
   amount:amount.totalAmount,
   treasuryAccountCode:legs.length===1?legs[0].code:'',
   treasuryName:legs.map(l=>l.row.value.name).join(' + ')||'آجل',
   taxInvoiceNumber:body.supplierInvoiceNumber||documentNumber,
   journalEntryId:journalId
  });
  accountingChanges.push({entity:'expenses',id,expectedVersion:0,value});
 }
 const journal=[];
 const push=(code,debit,credit,description)=>{
  if(debit===0&&credit===0)return;
  const account=accountByCode.get(code);
  if(!account)fail('MINI_FINANCIAL_ACCOUNT_NOT_CONFIGURED_'+code);
  journal.push({accountCode:code,accountName:account.value.name,
   debit:money(debit),credit:money(credit),description});
 };
 const subtotal=cents(amount.subtotal*fx),tax=totalBase-subtotal;
 push(type==='purchase'?'1301':expAccount.value.code,subtotal,0,
  type==='purchase'?'مشتريات مخزنية':'فاتورة مصروف');
 if(tax>0)push('2103',tax,0,'ضريبة مدخلات');
 for(const leg of legs)push(leg.kind==='cash'?'1101':'1102',0,cents(leg.base),
  leg.kind==='cash'?'سداد نقدي':'سداد بنكي أو محفظة');
 if(remainingMinor>0){
  push(counterpartyLedger,0,remainingMinor,'تسوية ذمة الطرف — '+counterpartyName);
  Object.assign(journal.at(-1),{counterpartyType:kind,counterpartyId:body.customerId});
 }
 const jvalue={id:journalId,
  entryNumber:'JE-'+documentNumber,date:value.date,
  description:(type==='purchase'?'فاتورة شراء ':'فاتورة مصروف ')+documentNumber+
   ' — '+counterpartyName,
  referenceType:type==='purchase'?'purchase':'expense',referenceId:id,lines:journal,createdAt,
  ...(type==='expense'?{miniExpenseCounterpartyVersion:1}:{})};
 validateJournal(jvalue);
 accountingChanges.push({entity:'journalEntries',id:journalId,expectedVersion:0,value:jvalue});
 if(type==='purchase'){
  const grouped=new Map();
  for(const line of amount.items){
   const previous=grouped.get(line.itemId)||{quantity:0,cost:0};
   previous.quantity=Number((previous.quantity+line.quantity).toFixed(3));
   previous.cost=money(cents(previous.cost)+cents(line.total));
   grouped.set(line.itemId,previous);
  }
  for(const [itemId,qty] of grouped){
   const row=stock.get(itemId),item=row.value;
   const oldStock=Number(item.stockQuantity);
   if(!Number.isFinite(oldStock)||!Number.isFinite(qty.quantity))
    fail('MINI_FINANCIAL_STOCK_INVALID');
   const newStock=Number((oldStock+qty.quantity).toFixed(6));
   const unitCost=Number((qty.cost/qty.quantity).toFixed(6));
   const updatedItem={...item,stockQuantity:newStock,
    purchasePrice:unitCost,lastMovementDate:value.date};
   // Registered warehouse mirrors are normalized inside the central sync service.
   accountingChanges.push({entity:'inventory',id:itemId,expectedVersion:Number(row.version),value:updatedItem});
   const moveId='sm-mini-'+draftId+'-'+itemId;
   accountingChanges.push({entity:'stockMovements',id:moveId,expectedVersion:0,
    value:{id:moveId,itemId,itemCode:item.code,itemName:item.name,category:item.category,
     type:'in_purchase',quantity:qty.quantity,balanceBefore:oldStock,
     balanceAfter:newStock,date:value.date,time:createdAt.slice(11,16),
     unitPrice:unitCost,totalValue:qty.cost,
     referenceType:'purchase',referenceNumber:documentNumber,referenceId:id,sourcePurchaseId:id,
     warehouseId,warehouseName,performedBy:actor.name||'Telegram'}
   });
  }
 }
 if(remainingMinor>0&&supplierRow&&kind!=='employee'){
  const old=Number(supplierRow.value.balance||0);
  if(!Number.isFinite(old))fail('MINI_FINANCIAL_PARTY_BALANCE_INVALID');
  accountingChanges.push({entity:'parties',id:supplierRow.record_id,
   expectedVersion:Number(supplierRow.version),
   value:{...supplierRow.value,balance:money(cents(Math.abs(old))*(old<0?-1:1)-remainingMinor)}});
 }
 for(const leg of legs){
  const row=leg.row,t=row.value;
  const paid=cents(leg.amount);
  const balances=nativeBalances(t);
  if(leg.kind==='bank'&&t.currency&&t.currency!==leg.currency)fail('MINI_FINANCIAL_TREASURY_BALANCE_INVALID');
  const original=Number(balances[leg.currency]??0);
  const base=Number(t.balance||0);
  if(!Number.isFinite(original)||!Number.isFinite(base))
   fail('MINI_FINANCIAL_TREASURY_BALANCE_INVALID');
  if(leg.currency!=='ILS'&&original<leg.amount)fail('FX_INSUFFICIENT_NATIVE_BALANCE');
  const balance=money(cents(Math.abs(base))*(base<0?-1:1)-cents(leg.base));
  const currencyBalance=money(cents(Math.abs(original))*(original<0?-1:1)-paid);
  const txId='tx-mini-'+draftId+'-'+leg.kind;
  const voucherId='vch-mini-'+draftId+'-'+leg.kind;
  const voucherNumber='PAY-'+documentNumber+'-'+leg.kind.toUpperCase();
  const tx={id:txId,treasuryId:t.id,treasuryName:t.name,date:value.date,
   type:'withdrawal',amount:leg.amount,currency:leg.currency,currencySymbol:symbol(leg.currency),
   exchangeRate:leg.rate,baseCurrency:'ILS',baseAmount:-leg.base,
   balanceAfter:balance,balanceAfterCurrency:currencyBalance,
   partyName:counterpartyName,description:documentNumber+' — '+(body.paymentNotes||'سداد'),
   referenceType:type,referenceId:type==='expense'?voucherId:id,voucherNumber};
  accountingChanges.push({entity:'treasuries',id:row.record_id,
   expectedVersion:Number(row.version),
   value:{...t,balance,currencyBalances:{...balances,[leg.currency]:currencyBalance},
    transactions:[tx,...(Array.isArray(t.transactions)?t.transactions:[])]}});
  accountingChanges.push({entity:'vouchers',id:voucherId,expectedVersion:0,value:{
   id:voucherId,voucherNumber,
   type:'payment',date:value.date,partyId:employeeRow?.record_id||supplierRow.record_id,
   partyName:counterpartyName,partyType:kind,...(employeeRow?{employeeId:employeeRow.record_id}:{}),amount:leg.amount,paymentMethod:leg.kind==='cash'?'cash':'bank_transfer',
   accountCode:type==='purchase'?counterpartyLedger:expAccount.value.code,
   ...(type==='expense'?{expensePaymentOrigin:'initial'}:{}),
   treasuryAccountCode:leg.code,currency:leg.currency,
   currencySymbol:symbol(leg.currency),baseAmount:leg.base,...(body.financialContract===2?{exchangeRate:leg.rate}:{}),relatedDocType:type,
   relatedDocId:id,description:documentNumber+' — '+(body.paymentNotes||'سداد')
  }});
 }
 // Consistency with AccountingContext: account balances are materialized along
 // with the journal entry, so account, treasury and invoice screens agree.
 const updatedAccounts=new Map();
 for(const row of journal){
  const account=accountByCode.get(row.accountCode);
  const prior=updatedAccounts.get(row.accountCode)||account.value;
  const sign=['asset','expense'].includes(prior.type)?1:-1;
  const opening=Number(prior.balance||0);
  if(!Number.isFinite(opening))fail('MINI_FINANCIAL_ACCOUNT_BALANCE_INVALID');
  updatedAccounts.set(row.accountCode,{
   ...prior,balance:money(Math.round(opening*100)+sign*(cents(row.debit)-cents(row.credit)))
  });
 }
 for(const [code,value] of updatedAccounts){
  const row=accountByCode.get(code);
  accountingChanges.push({entity:'accounts',id:row.record_id,
   expectedVersion:Number(row.version),value});
 }
 const command={id:draftId,workspaceId:input.workspace,actorId:actor.id,
  createdAt:Date.parse(createdAt),attempts:0,retryAt:0,status:'pending',
  changes:accountingChanges};
 validateCommand(command,input.workspace);
 return {command,id,documentNumber,amount,partyName:counterpartyName};
}
