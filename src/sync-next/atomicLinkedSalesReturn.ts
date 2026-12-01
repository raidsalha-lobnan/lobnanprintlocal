import type {Account,CurrencyInfo,Invoice,InventoryItem,JournalEntry,Party,SalesReturn,StockMovement,Treasury,TreasuryTransaction} from '../types';
import type {Warehouse} from '../types/companyBranchUser';
import {quoteLinkedSalesReturn} from './linkedSalesReturnQuote';
import {purchaseWarehouseReceipt} from './purchaseWarehouseReceipt';
import {ledgerAccountForTreasury,requiredTreasury} from '../utils/treasuryCodes';
import {validateChanges,type ProposedChange,type EntityName} from './types';

const money=(n:number)=>{if(!Number.isFinite(n))throw Error('SALE_RETURN_AMOUNT_INVALID');return Number(n.toFixed(2));};
const qty=(n:number)=>Number(n.toFixed(6));
type ReturnInput={
 original:Invoice;previous:SalesReturn[];movements:StockMovement[];inventory:InventoryItem[];
 warehouses:Warehouse[];accounts:Account[];accountIds:Map<string,string>;parties:Party[];
 treasuries:Treasury[];currencies:CurrencyInfo[];allowedBranchIds:string[];
 id:string;date:string;now:string;items:{itemId:string;quantity:number}[];
 settlementType:SalesReturn['settlementType'];treasuryAccountCode?:string;notes?:string;
};
export function buildAtomicLinkedSalesReturn(input:ReturnInput){
 const {original,previous,movements,inventory,warehouses,accounts,accountIds,parties,treasuries,currencies,id,date,now}=input;
 if(!/^srn-[a-zA-Z0-9-]+$/.test(id)||id.length>85)throw Error('SALE_RETURN_ID_INVALID');
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||date<original.date)throw Error('SALE_RETURN_DATE_INVALID');
 if(original.counterpartyType&&original.counterpartyType!=='customer')throw Error('SALE_RETURN_COUNTERPARTY_REVIEW');
 const customerId=original.counterpartyId||original.customerId;
 const party=parties.find(p=>p.id===customerId&&(p.type==='customer'||p.type==='both'));
 if(!party)throw Error('SALE_RETURN_CUSTOMER_NOT_FOUND');
 const calc=quoteLinkedSalesReturn(original,previous,movements,input.items);
 if(!calc.items.length||calc.totalAmount<=0||calc.baseTotalAmount<=0)throw Error('SALE_RETURN_EMPTY');
 if(!['credit_balance','cash_refund','bank_refund'].includes(input.settlementType))throw Error('SALE_RETURN_SETTLEMENT_INVALID');
 if(input.settlementType==='credit_balance'&&(party.code==='CUST-0001'||original.subCustomerId))throw Error('SALE_RETURN_CASH_OR_SUBCUSTOMER_REVIEW');
 const branchId=original.branchId;
 if(!branchId||!input.allowedBranchIds.includes(branchId))throw Error('SALE_RETURN_BRANCH_NOT_ALLOWED');
 const sourceMovements=movements.filter(m=>m.sourceInvoiceId===original.id&&m.type==='out_sale'&&m.referenceType==='pos_invoice');
 const sourceWarehouses=new Set(sourceMovements.map(m=>m.warehouseId).filter(Boolean));
 if(sourceWarehouses.size>1||sourceWarehouses.size===1&&sourceMovements.some(m=>!m.warehouseId))throw Error('SALE_RETURN_WAREHOUSE_REVIEW');
 const warehouse=sourceWarehouses.size===1?warehouses.find(w=>w.id===[...sourceWarehouses][0]):warehouses.length===1?warehouses[0]:undefined;
 if(!warehouse||warehouse.status!=='active'||warehouse.branchId!==branchId||sourceMovements.some(m=>m.branchId&&m.branchId!==branchId))throw Error('SALE_RETURN_WAREHOUSE_NOT_VERIFIED');
 const currency=original.currency||'ILS',rate=original.exchangeRate??1;
 if(currency==='ILS'&&rate!==1)throw Error('SALE_RETURN_RATE_INVALID');
 const prior=previous.filter(r=>r.invoiceId===original.id);
 const priorNet=money(prior.reduce((s,r)=>s+r.subtotal,0));
 const baseSubtotal=money(money((priorNet+calc.subtotal)*rate)-money(priorNet*rate));
 const baseTax=money(calc.baseTotalAmount-baseSubtotal);
 if(baseTax<0)throw Error('SALE_RETURN_TAX_INVALID');
 const returnNumber='TEMP-SRN-'+id;
 const r:SalesReturn={id,returnNumber,date,createdAt:now,invoiceId:original.id,invoiceNumber:original.invoiceNumber,customerId:party.id,customerName:original.customerName||party.name,items:calc.items,subtotal:calc.subtotal,taxRate:original.taxRate,taxAmount:calc.taxAmount,totalAmount:calc.totalAmount,settlementType:input.settlementType,treasuryAccountCode:input.settlementType==='credit_balance'?undefined:input.treasuryAccountCode,notes:input.notes,currency,currencySymbol:original.currencySymbol||currency,exchangeRate:rate,branchId};
 const changes:ProposedChange[]=[];
 const add=(entity:EntityName,id:string,value:unknown)=>changes.push({entity,id,value:JSON.parse(JSON.stringify(value))});
 const lines:JournalEntry['lines']=[];
 const post=(code:string,debit:number,credit:number)=>{
  if(!debit&&!credit)return;
  const account=accounts.find(a=>a.code===code);if(!account)throw Error('SALE_RETURN_ACCOUNT_MISSING '+code);
  lines.push({accountCode:code,accountName:account.name,debit,credit,description:'مرتجع مبيعات '+returnNumber});
 };
 const document={...r,postingVersion:2 as const,warehouseId:warehouse.id,baseTotalAmount:calc.baseTotalAmount,originalCost:calc.originalCost};
 add('salesReturns',id,document);
 for(const line of calc.items){
  const item=inventory.find(i=>i.id===line.itemId);if(!item)throw Error('SALE_RETURN_ITEM_MISSING');
  const movement=purchaseWarehouseReceipt(item,warehouse.id,line.quantity,warehouses);
  const after=qty(item.stockQuantity+line.quantity);
  add('inventory',item.id,{...item,...movement.patch,stockQuantity:after,lastMovementDate:date});
  const movementId='sm-'+id+'-'+item.id;
  add('stockMovements',movementId,{id:movementId,itemId:item.id,itemCode:item.code,itemName:item.name,category:item.category,date,time:now.slice(11,19),type:'in_return',quantity:line.quantity,balanceBefore:item.stockQuantity,balanceAfter:after,unitPrice:line.originalCost/line.quantity,totalValue:line.originalCost,referenceType:'return',referenceId:id,referenceNumber:returnNumber,branchId,warehouseId:warehouse.id,warehouseName:warehouse.name,warehouseBalanceBefore:movement.before,warehouseBalanceAfter:movement.after});
 }
 post('4101',baseSubtotal,0);post('2103',baseTax,0);
 post('1301',calc.originalCost,0);post('5101',0,calc.originalCost);
 if(r.settlementType==='credit_balance'){
  post('1201',0,calc.baseTotalAmount);
  add('parties',party.id,{...party,balance:money(Number(party.balance||0)-calc.baseTotalAmount)});
 }else{
  const kind=r.settlementType==='cash_refund'?'cash':'noncash';
  const treasury=requiredTreasury(treasuries,kind,input.treasuryAccountCode);
  if(treasury.accountCode!==input.treasuryAccountCode)throw Error('SALE_RETURN_TREASURY_EXPLICIT_REQUIRED');
  const balances={...(treasury.currencyBalances||{ILS:treasury.balance||0})};
  if(!Number.isFinite(Number(balances[currency]??0))||Number(balances[currency]??0)<calc.totalAmount)throw Error('SALE_RETURN_INSUFFICIENT_TREASURY');
  balances[currency]=money(Number(balances[currency]||0)-calc.totalAmount);
  const balance=money(Object.entries(balances).reduce((sum,[code,value])=>{
   const currentRate=code==='ILS'?1:currencies.find(c=>c.code===code)?.rateAgainstBase;
   if(!currentRate||!Number.isFinite(currentRate)||currentRate<=0)throw Error('SALE_RETURN_TREASURY_RATE_MISSING');
   return sum+Number(value)*currentRate;
  },0));
  const tx:TreasuryTransaction={id:'tx-'+id,treasuryId:treasury.id,treasuryName:treasury.name,date,type:'withdrawal',amount:calc.totalAmount,currency,currencySymbol:r.currencySymbol||currency,exchangeRate:rate,baseCurrency:'ILS',baseAmount:-calc.baseTotalAmount,balanceAfter:balance,balanceAfterCurrency:balances[currency],partyName:r.customerName,description:'استرداد مرتجع '+returnNumber,referenceType:'sales_return',referenceId:id,voucherNumber:returnNumber};
  add('treasuries',treasury.id,{...treasury,balance,currencyBalances:balances,transactions:[tx,...(treasury.transactions||[])]});
  post(ledgerAccountForTreasury(kind),0,calc.baseTotalAmount);
 }
 if(money(lines.reduce((sum,line)=>sum+line.debit-line.credit,0))!==0)throw Error('SALE_RETURN_JOURNAL_UNBALANCED');
 const journalId='je-'+id;
 add('journalEntries',journalId,{id:journalId,entryNumber:'JE-'+returnNumber,date,createdAt:now,description:'مرتجع مبيعات '+returnNumber,referenceType:'sales_return',referenceId:id,branchId,lines});
 const updated=new Map<string,Account>();
 for(const line of lines){
  const account=updated.get(line.accountCode)||accounts.find(a=>a.code===line.accountCode)!;
  updated.set(account.code,{...account,balance:money(Number(account.balance||0)+(['asset','expense'].includes(account.type)?line.debit-line.credit:line.credit-line.debit))});
 }
 for(const [code,account] of updated)add('accounts',accountIds.get(code)||code,account);
 validateChanges(changes);
 return {document,changes};
}
