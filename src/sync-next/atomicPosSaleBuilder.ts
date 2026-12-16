import {captureProductionSaleBasis,projectProductionMaterials} from './productionInvoicePosting';
export {appendProductionVersion} from './productionStandardCost';
export {captureProductionSaleBasis,projectProductionMaterials,preserveProductionRevisionBasis,projectProductionRevision,sameProductionEvidence,activeProductionVersion} from './productionInvoicePosting';
import type {Invoice,InventoryItem,Party,JournalEntry,StockMovement,PaymentVoucher,PaymentMethod,PosInvoiceWorkflowStatus} from '../types';
import type {LocalView,ProposedChange,JsonObject} from './types';
import type {AtomicInvoicePosting} from './accountingBundle';
import {findSubCustomerForSale,cleanSubCustomerName} from '../utils/subCustomerIdentity';
import {isInvoiceAccountingEligible,computeInvoicePaymentStatus} from '../utils/invoiceStatusUtils';
import {stablePosJournalId,stablePosStockMovementFromSale} from '../utils/posPostingIdentity';
import {canonicalPosSaleQuantity} from '../utils/posSaleQuantity';

type SaleLine = {
  item: InventoryItem; itemName?:string; quantity:number; unitPrice?:number;
  discount?:number; taxRate?:number; description?:string; notes?:string;
  hasDimensions?:boolean;length?:number;width?:number;count?:number;
  attachments?:Invoice['items'][number]['attachments'];imageThumbnail?:string;
  unit?:string;
};
type Options = {
  date?:string;invoiceNumber?:string;taxRate?:number;overallDiscount?:number;
  additionalCharges?:number;paidAmount?:number;currency?:string;currencySymbol?:string;
  exchangeRate?:number;cashPaidAmount?:number;bankPaidAmount?:number;
  cashExchangeRate?:number;bankExchangeRate?:number;cashCurrency?:string;bankCurrency?:string;cashTreasuryCode?:string;
  bankTreasuryCode?:string;treasuryAccountCode?:string;
  subCustomerId?:string;subCustomerName?:string;customCustomerText?:string;
  subCustomerPhone?:string;counterpartyType?:'customer'|'supplier'|'employee';
  counterpartyId?:string;workflowStatus?:PosInvoiceWorkflowStatus;
  representative?:string;branch?:string;branchId?:string;warehouse?:string;
  userId?:string;userName?:string;paymentNotes?:string;paymentStatus?:Invoice['paymentStatus'];
};
type Inputs = {
  invoiceId:string;commandId:string;createdAt?:string;items:SaleLine[];customerId?:string;
  customerName:string;paymentMethod:PaymentMethod;notes?:string;options?:Options;
  vatRate:number;inventory:LocalView[];parties:LocalView[];
};

const round=(n:number)=>Math.round((n+Number.EPSILON)*100)/100;
const safe=(value:unknown,label:string):number=>{
  if(typeof value!=='number'||!Number.isFinite(value))throw new Error('POS_INVALID_'+label);
  return value;
};
const positive=(value:unknown,label:string)=> {
  const n=safe(value,label);
  if(n<=0)throw new Error('POS_INVALID_'+label);
  return n;
};
const nonnegative=(value:unknown,label:string)=>{
  const n=safe(value,label);
  if(n<0)throw new Error('POS_INVALID_'+label);
  return n;
};
const money=(n:number,label:string)=>{
  const value=round(n);
  if(!Number.isSafeInteger(Math.round(value*100)) || value<0)
    throw new Error('POS_INVALID_MONEY_'+label);
  return value;
};
const change=(entity:ProposedChange['entity'],id:string,value:object):ProposedChange=>({
  entity,id,value:value as JsonObject
});
function isService(item:Pick<InventoryItem,'id'|'category'|'barcode'>):boolean {
  return item.category==='services'||item.category==='copy_scan'||
    item.id==='srv-delivery'||item.id==='srv-delivery-mobile'||item.barcode==='DELIVERY';
}
function isDelivery(item:Pick<InventoryItem,'id'|'barcode'>):boolean {
  return item.id==='srv-delivery'||item.id==='srv-delivery-mobile'||item.barcode==='DELIVERY';
}
/** A pure, deterministic-in-ID builder; no React state changes and no network or DB writes.
 * The complete bundle enters one IndexedDB outbox transaction, then one PostgreSQL tx.
 */
export function buildNewAtomicPosSale(input:Inputs):{posting:AtomicInvoicePosting;invoice:Invoice}{
  const {invoiceId,commandId,items,notes,options={}}=input;
  if(!invoiceId.startsWith('inv-pos-')||!commandId||!Array.isArray(items)||!items.length)
    throw new Error('POS_ATOMIC_INVOICE_ID_OR_LINES_REQUIRED');
  const now=input.createdAt||new Date().toISOString();
  const date=options.date||now.slice(0,10);
  const partyViews=input.parties.filter(r=>r.value);
  const parties=partyViews.map(r=>r.value as unknown as Party);
  const inventoryById=new Map(input.inventory.filter(v=>v.value)
    .map(v=>[v.id,v.value as unknown as InventoryItem]));
  const type=options.counterpartyType||'customer';
  let customerId=options.counterpartyId||input.customerId;
  if(!customerId && type==='customer')
    customerId=parties.find(p=>p.code==='CUST-0001')?.id;
  if(!customerId)throw new Error('POS_CUSTOMER_ID_REQUIRED');
  if(type==='customer'||type==='supplier'){
    const party=parties.find(p=>p.id===customerId);
    if(!party||!([type,'both'] as string[]).includes(party.type)||party.isSubCustomer)
      throw new Error('POS_COUNTERPARTY_NOT_IN_LOCAL_SNAPSHOT');
  }
  const fx=positive(Number(options.exchangeRate??1),'EXCHANGE_RATE');
  const vat=nonnegative(Number(options.taxRate??input.vatRate??0),'TAX_RATE');
  const extraDiscount=nonnegative(Number(options.overallDiscount??0),'OVERALL_DISCOUNT');
  const charges=nonnegative(Number(options.additionalCharges??0),'ADDITIONAL_CHARGES');
  let subtotal=0,lineDiscounts=0,deliveryBase=0,cogsBase=0;
  const sold=new Map<string,{qty:number;item:InventoryItem}>();
  const invoiceItems:Invoice['items']=[];
  for(const line of items){
    const item=line?.item;
    if(!item?.id)throw new Error('POS_LINE_HAS_NO_IMMUTABLE_ITEM_ID');
    const {quantity:qty,hasDimensions:dimensional,length,width,count}=
      canonicalPosSaleQuantity(line);
    // The same checked qty is used for the invoice line, stock issue,
    // valued COGS and receivable in this single atomic commit.
    const price=nonnegative(Number(line.unitPrice??item.sellingPrice??0),'UNIT_PRICE');
    const discount=money(nonnegative(Number(line.discount??0),'LINE_DISCOUNT'),'LINE_DISCOUNT');
    const gross=money(qty*price,'LINE_GROSS');
    if(discount>gross)throw new Error('POS_DISCOUNT_EXCEEDS_LINE');
    subtotal+=gross;lineDiscounts+=discount;
    const net=gross-discount;
    const lineTax=money(net*vat/100,'LINE_TAX');
    if(isDelivery(item))deliveryBase+=net;
    if(!isService(item)){
      const stock=inventoryById.get(item.id);
      if(!stock)throw new Error('POS_STOCK_ITEM_MISSING_IN_LOCAL_SNAPSHOT');
      const prev=sold.get(item.id);
      sold.set(item.id,{item:stock,qty:(prev?.qty||0)+qty});
      cogsBase+=qty*nonnegative(Number(stock.purchasePrice||0),'COST');
    }
    invoiceItems.push({
      itemId:item.id,itemCode:item.code,itemName:line.itemName||item.name,
      category:item.category,quantity:qty,unitPrice:price,discount,
      tax:lineTax,taxRate:vat,total:money(net+lineTax,'LINE_TOTAL'),
      description:line.description||'',notes:line.notes||'',
      hasDimensions:dimensional,length,width,count,
      unit:line.unit||item.unit,attachments:line.attachments,
      imageThumbnail:line.imageThumbnail,barcode:item.barcode
    });
  }
  subtotal=money(subtotal,'SUBTOTAL');
  const discountTotal=money(lineDiscounts+extraDiscount,'TOTAL_DISCOUNT');
  if(discountTotal>subtotal)throw new Error('POS_TOTAL_DISCOUNT_EXCEEDS_SUBTOTAL');
  const net=round(subtotal-discountTotal);
  const tax=money(net*vat/100,'VAT');
  const total=money(net+tax+charges,'TOTAL');
  const baseTotal=money(total*fx,'BASE_TOTAL');
  const baseTax=money(tax*fx,'BASE_VAT');
  const baseDelivery=money(deliveryBase*fx,'BASE_DELIVERY');
  const baseRevenue=round(baseTotal-baseTax-baseDelivery);
  if(baseRevenue<0)throw new Error('POS_DELIVERY_OR_TAX_EXCEEDS_TOTAL');
  const wf=options.workflowStatus||'new';
  const posted=isInvoiceAccountingEligible(wf);
  const productionCostBasis=posted?captureProductionSaleBasis(invoiceItems,[...inventoryById.values()],now):undefined;
  const productionPlan=productionCostBasis?projectProductionMaterials(invoiceItems,productionCostBasis):undefined;
  if(posted&&!productionPlan)for(const {item} of sold.values()){
    if(!Number.isFinite(Number(item.purchasePrice))||Number(item.purchasePrice)<=0)
      throw new Error('POS_PURCHASE_COST_REQUIRED: يرجى تحديد تكلفة شراء الصنف قبل اعتماد الفاتورة: '+item.name);
  }
  const quote=wf==='quotation';
  const cash=money(nonnegative(Number(options.cashPaidAmount??0),'CASH_PAID'),'CASH_PAID');
  const bank=money(nonnegative(Number(options.bankPaidAmount??0),'BANK_PAID'),'BANK_PAID');
  const invoiceCurrency=options.currency||'ILS';
  const cashCurrency=options.cashCurrency||invoiceCurrency;
  const bankCurrency=options.bankCurrency||invoiceCurrency;
  const cashRate=positive(Number(options.cashExchangeRate??(cashCurrency==='ILS'?1:fx)),'CASH_RATE');
  const bankRate=positive(Number(options.bankExchangeRate??(bankCurrency==='ILS'?1:fx)),'BANK_RATE');
  if((invoiceCurrency==='ILS'&&fx!==1)||(cash>0&&cashCurrency==='ILS'&&cashRate!==1)||(bank>0&&bankCurrency==='ILS'&&bankRate!==1))
    throw new Error('POS_BASE_CURRENCY_RATE_MUST_BE_ONE');
  const cashBase=money(cash*cashRate,'BASE_CASH');
  const bankBase=money(bank*bankRate,'BASE_BANK');
  const explicit=round(cashBase+bankBase);
  if(quote&&explicit>0)throw new Error('POS_QUOTATION_CANNOT_HAVE_PAYMENT');
  const declared=quote?0:money(nonnegative(Number(options.paidAmount??
    (explicit>0?round(explicit/fx):input.paymentMethod==='credit'?0:total)),'PAID_AMOUNT'),'PAID_AMOUNT');
  const paid=explicit>0?round(explicit/fx):declared;
  if(explicit>0&&paid<=0)throw new Error('POS_TENDER_BELOW_INVOICE_MINOR_UNIT');
  if(explicit>0&&Math.abs(declared-paid)>0.001)
    throw new Error('POS_PAYMENT_SPLIT_DOES_NOT_MATCH_PAID_AMOUNT');
  const paidBase=money(paid*fx,'BASE_PAID');
  const selectedPayment=explicit>0?explicit:paidBase;
  // A customer can settle earlier debt in the same tender. Only the
  // party and receivable carry the signed delta, never the invoice due.
  if((selectedPayment>baseTotal||paid>total)&&(type!=='customer'||!explicit||!posted))
    throw new Error('POS_OVERPAYMENT_REQUIRES_CUSTOMER_AND_TENDER');
  const remaining=Math.max(0,round(total-paid));
  const baseOutstanding=round(baseTotal-selectedPayment);
  const requestedSubName=cleanSubCustomerName(options.subCustomerName||
    options.customCustomerText||'');
  const partyChanges:ProposedChange[]=[];
  let subCustomerId:string|undefined,subCustomerName:string|undefined;
  if(type==='customer' && requestedSubName){
    const sub=findSubCustomerForSale(parties,customerId,requestedSubName,options.subCustomerId);
    if(!sub&&baseOutstanding<0)throw new Error('POS_OVERPAYMENT_REQUIRES_EXISTING_SUBCUSTOMER');
    subCustomerId=sub?.id||(posted&&baseOutstanding>0?'pt-sub-'+invoiceId:undefined);
    subCustomerName=sub?.name||requestedSubName;
    if(!sub && posted && baseOutstanding>0){
      partyChanges.push(change('parties',subCustomerId,{
        id:subCustomerId,code:'SUB-0001',_serverAutoCode:true,
        type:'customer',name:requestedSubName,phone:options.subCustomerPhone||'',
        parentPartyId:customerId,isSubCustomer:true,balance:baseOutstanding,openingBalance:0
      }));
    }
  }else if(options.subCustomerId&&type==='customer'){
    const selected=parties.find(p=>p.id===options.subCustomerId);
    if(!selected||selected.isSubCustomer!==true||selected.parentPartyId!==customerId)
      throw new Error('POS_SUBCUSTOMER_NOT_OWNED_BY_PARENT');
    subCustomerId=selected.id;subCustomerName=selected.name;
  }
  const invoice:Invoice={
    id:invoiceId,invoiceNumber:'TEMP-'+invoiceId,type:'pos',date,
    ...(productionCostBasis?{productionCostBasis}:{}),
    customerId,counterpartyType:type,counterpartyId:customerId,
    employeeId:type==='employee'?customerId:undefined,
    customerName:input.customerName,items:invoiceItems,subtotal,discountTotal,
    taxRate:vat,taxAmount:tax,totalAmount:total,paidAmount:paid,
    remainingAmount:remaining,paymentMethod:input.paymentMethod,
    status:baseOutstanding<=0?'paid':selectedPayment>0?'partial':'unpaid',
    paymentStatus:computeInvoicePaymentStatus({
      paymentMethod:input.paymentMethod,totalAmount:baseTotal,paidAmount:selectedPayment,
      remainingAmount:Math.max(0,baseOutstanding),cashPaidAmount:cashBase,bankPaidAmount:bankBase,
      explicitPaymentStatus:options.paymentStatus
    }),workflowStatus:wf,notes:notes||'',
    additionalCharges:charges,representative:options.representative,
    branch:options.branch,branchId:options.branchId,warehouse:options.warehouse,
    userId:options.userId,userName:options.userName,
    currency:options.currency||'ILS',currencySymbol:options.currencySymbol||'₪',
    exchangeRate:fx,baseTotalAmount:baseTotal,basePaidAmount:selectedPayment,
    cashPaidAmount:cash,bankPaidAmount:bank,
    ...(explicit>0?{cashCurrency,bankCurrency,cashExchangeRate:cashRate,bankExchangeRate:bankRate,cashBaseAmount:cashBase,bankBaseAmount:bankBase}:{}),
    baseRemainingAmount:Math.max(0,baseOutstanding),
    cashTreasuryCode:options.cashTreasuryCode,bankTreasuryCode:options.bankTreasuryCode,
    treasuryAccountCode:options.treasuryAccountCode,
    subCustomerId,subCustomerName,subCustomerPhone:options.subCustomerPhone,
    customCustomerText:options.customCustomerText,paymentNotes:options.paymentNotes,
    isAccountingPosted:posted,postedAt:posted?now:undefined,createdAt:now,updatedAt:now,
    statusHistory:[{id:'st-init-'+invoiceId,userName:options.userName||'POS',
      userId:options.userId,date,time:now.slice(11,19),
      previousStatus:wf,newStatus:wf,createdAt:now}]
  };
  const stockMovements:ProposedChange[]=[];
  const inventoryChanges:ProposedChange[]=[];
  const journals:ProposedChange[]=[];
  if(posted){
    if(baseTotal<=0)throw new Error('POS_ZERO_VALUE_POSTING_REQUIRES_MANUAL_REVIEW');
    const time=now.slice(11,19);
    const stockPlan=productionPlan?productionPlan.rows.map(row=>{const item=inventoryById.get(row.itemId);if(!item)throw Error('PRODUCTION_POSTING_RAW_MATERIAL_MISSING');return {itemId:row.itemId,item,qty:row.quantity,cost:row.totalCost,price:row.unitPrice};}):[...sold].map(([itemId,{item,qty}])=>({itemId,item,qty,cost:money(qty*Number(item.purchasePrice||0),'LINE_COST'),price:Number(item.purchasePrice||0)}));
    for(const {itemId,item,qty,cost,price} of stockPlan){
      // Stock may already be negative: this workspace explicitly allows sales below zero.
      // Validate the previous balance as a finite number, not as a nonnegative quantity.
      const previous=safe(Number(item.stockQuantity??0),'PREVIOUS_STOCK');
      const after=Number((previous-qty).toFixed(6)); // Negative inventory is allowed.
      const id=stablePosStockMovementFromSale({sourceInvoiceId:invoiceId,referenceNumber:invoice.invoiceNumber,itemId});
      const movement:StockMovement={
        id,itemId,itemCode:item.code,itemName:item.name,category:item.category,
        date,time,type:'out_sale',quantity:qty,balanceBefore:previous,
        balanceAfter:after,unitPrice:price,
        totalValue:cost,referenceType:'pos_invoice',sourceInvoiceId:invoiceId,
        referenceNumber:invoice.invoiceNumber
      };
      stockMovements.push(change('stockMovements',id,movement));
      inventoryChanges.push(change('inventory',itemId,{...item,stockQuantity:after,lastMovementDate:date}));
    }
    const debitLines:JournalEntry['lines']=[];
    if(cashBase)debitLines.push({
      accountCode:'1101',accountName:'Cash',
      debit:cashBase,credit:0
    });
    if(bankBase)debitLines.push({
      accountCode:'1102',accountName:'Bank',
      debit:bankBase,credit:0
    });
    if(!explicit&&paidBase){
      debitLines.push({
        accountCode:['card','bank_transfer'].includes(input.paymentMethod)?'1102':'1101',
        accountName:'Payment collected',debit:paidBase,credit:0
      });
    }
    // Credit sales belong to the counterparty's own subledger:
    // customers -> AR, employees -> employee receivables,
    // suppliers -> debit AP (reduces our payable to that supplier).
    const debtorAccount=type==='employee'?'1104':type==='supplier'?'2101':'1201';
    if(baseOutstanding)debitLines.push({
      accountCode:debtorAccount,
      accountName:type==='employee'?'Employee receivable':
        type==='supplier'?'Supplier settlement':'Accounts receivable',
      debit:Math.max(0,baseOutstanding),credit:Math.max(0,-baseOutstanding)
    });
    const credits:JournalEntry['lines']=[];
    if(baseRevenue)credits.push({accountCode:'4101',accountName:'Sales revenue',debit:0,credit:baseRevenue});
    if(baseDelivery)credits.push({accountCode:'2104',accountName:'Courier payable',debit:0,credit:baseDelivery});
    if(baseTax)credits.push({accountCode:'2103',accountName:'VAT payable',debit:0,credit:baseTax});
    const journal:JournalEntry={
      id:stablePosJournalId('pos_invoice',invoiceId),
      entryNumber:'JE-POS-'+invoiceId,date,createdAt:now,
      referenceType:'pos_invoice',referenceId:invoiceId,
      description:'POS sale '+invoice.invoiceNumber+' - '+input.customerName,
      lines:[...debitLines,...credits]
    };
    journals.push(change('journalEntries',journal.id,journal));
    const cogs=money(stockMovements.reduce((s,m)=>s+Number((m.value as JsonObject)?.totalValue||0),0),'TOTAL_COGS');
    // Every new posted sale records whether COGS is positive, truly zero,
    // or inapplicable to services. Do not fabricate zero-value journal lines.
    invoice.costPostingEvidence={
      version:1,
      kind:cogs>0?'posted_cogs':stockPlan.length>0?'verified_zero_cost':'non_stock_service',
      physicalItemCount:stockPlan.length,totalCost:cogs,
      source:'atomic_pos_stock_movements'
    };
    if(cogs>0){
      const cogsId=stablePosJournalId('cogs',invoiceId);
      const cogsJournal:JournalEntry={
        id:cogsId,entryNumber:'JE-COGS-'+invoiceId,date,createdAt:now,
        referenceType:'cogs',referenceId:invoiceId,
        description:'POS cost '+invoice.invoiceNumber,
        lines:[
          {accountCode:'5101',accountName:'Cost of goods sold',debit:cogs,credit:0},
          {accountCode:'1301',accountName:'Inventory',debit:0,credit:cogs}
        ]
      };
      journals.push(change('journalEntries',cogsId,cogsJournal));
    }
    if(baseOutstanding!==0&&type!=='employee'){
      const debtor=subCustomerId||customerId;
      if(!partyChanges.some(p=>p.id===debtor)){
        const current=parties.find(p=>p.id===debtor);
        if(!current)throw new Error('POS_DEBTOR_ID_NOT_FOUND');
        if(current.code==='CUST-0001')throw new Error('POS_CASH_CUSTOMER_CREDIT_NEEDS_SUBCUSTOMER');
        partyChanges.push(change('parties',debtor,{
          ...current,balance:round(safe(Number(current.balance||0),'DEBTOR_BALANCE')+baseOutstanding)
        }));
      }
    }
  }else if(paid>0){
    throw new Error('POS_UNPOSTED_PAYMENT_REQUIRES_DEPOSIT_WORKFLOW');
  }
  const posting:AtomicInvoicePosting={
    invoiceId,commandId,invoice:change('invoices',invoiceId,invoice),
    journals,stockMovements,partyChanges,inventoryChanges
  };
  return {posting,invoice};
}
