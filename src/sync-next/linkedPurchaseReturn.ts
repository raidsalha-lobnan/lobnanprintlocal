import {nativeBalances} from '../utils/treasuryCurrencyBook';
import {purchaseReturnInventoryLedger} from '../utils/inventoryLedger';
import type {Account,CurrencyInfo,InventoryItem,JournalEntry,Party,PurchaseInvoice,PurchaseReturn,Treasury,TreasuryTransaction} from '../types';
import type {Warehouse} from '../types/companyBranchUser';
import {purchaseWarehouseReceipt} from './purchaseWarehouseReceipt';
import {validateChanges,type ProposedChange,type EntityName} from './types';
import {ledgerAccountForTreasury} from '../utils/treasuryCodes';
const money=(n:number)=>{if(!Number.isFinite(n))throw Error('قيمة المرتجع غير صحيحة.');return Number(n.toFixed(2));};
const qty=(n:number)=>Number(n.toFixed(6));
type RequestLine={itemId:string;quantity:number};
export function calculateLinkedPurchaseReturn(original:PurchaseInvoice,previous:PurchaseReturn[],requested:RequestLine[]){
 const groups=new Map<string,{itemId:string;itemName:string;quantity:number;net:number;tax:number}>();
 for(const i of original.items){
  const q=Number(i.quantity),net=Number(i.total),tax=Number(i.tax??0);
  if(!i.itemId||!Number.isFinite(q)||q<=0||!Number.isFinite(net)||net<0||!Number.isFinite(tax)||tax<0)throw Error('بيانات الفاتورة الأصلية غير صالحة.');
  const row=groups.get(i.itemId)||{itemId:i.itemId,itemName:i.itemName,quantity:0,net:0,tax:0};
  row.quantity=qty(row.quantity+q);row.net=money(row.net+net);row.tax=money(row.tax+tax);groups.set(i.itemId,row);
 }
 const rows=[...groups.values()],netSum=rows.reduce((s,r)=>s+r.net,0),totalQty=rows.reduce((s,r)=>s+r.quantity,0);
 const originalNet=money(Number(original.subtotal)),originalTax=money(Number(original.taxAmount||0));
 if(!rows.length||originalNet<0||originalTax<0||Math.abs(originalNet+originalTax-Number(original.totalAmount))>.011||netSum>originalNet+.011)throw Error('قيم الفاتورة الأصلية غير متوازنة.');
 let allocatedNet=0,allocatedTax=0;
 const taxSum=rows.reduce((s,r)=>s+r.tax,0);
 rows.forEach((r,i)=>{
  const weight=netSum>0?r.net/netSum:r.quantity/totalQty;
  const net=i===rows.length-1?money(originalNet-allocatedNet):money(r.net+(originalNet-netSum)*weight);
  const tax=i===rows.length-1?money(originalTax-allocatedTax):money(originalTax*(taxSum>0?r.tax/taxSum:weight));
  r.net=net;r.tax=tax;allocatedNet=money(allocatedNet+net);allocatedTax=money(allocatedTax+tax);
 });
 const linked=previous.filter(r=>r.purchaseInvoiceId===original.id);
 const priorQty=new Map<string,number>();
 for(const r of linked)for(const i of r.items){
  if(!groups.has(i.itemId)||!Number.isFinite(i.quantity)||i.quantity<=0)throw Error('توجد مرتجعات قديمة غير قابلة للتسوية الآلية.');
  priorQty.set(i.itemId,qty((priorQty.get(i.itemId)||0)+i.quantity));
 }
 const selected=new Map<string,number>();
 for(const i of requested){
  if(!groups.has(i.itemId)||!Number.isFinite(i.quantity)||i.quantity<=0)throw Error('المرتجع يجب أن يحتوي أصنافًا وكميات من الفاتورة الأصلية.');
  selected.set(i.itemId,qty((selected.get(i.itemId)||0)+i.quantity));
 }
 const available=rows.map(r=>{
  const before=priorQty.get(r.itemId)||0;
  if(before>r.quantity+.000001)throw Error('مرتجعات سابقة تتجاوز الكمية الأصلية.');
  return {...r,remaining:qty(r.quantity-before),unitPrice:r.net/r.quantity};
 });
 const cumulative=(tax:boolean)=>money(rows.reduce((sum,r)=>sum+money((tax?r.tax:r.net)*(priorQty.get(r.itemId)||0)/r.quantity),0));
 // Old returns with arbitrary prices cannot be silently repriced.
 const priorNet=money(linked.reduce((s,r)=>s+r.subtotal,0)),priorTax=money(linked.reduce((s,r)=>s+r.taxAmount,0));
 if(Math.abs(priorNet-cumulative(false))>.011||Math.abs(priorTax-cumulative(true))>.011)throw Error('راجع قيمة المرتجعات السابقة قبل استكمال المرتجع.');
 let subtotal=0,taxAmount=0;
 const items=[...selected].map(([id,q])=>{
  const row=groups.get(id)!,before=priorQty.get(id)||0;
  if(qty(before+q)>row.quantity)throw Error('الكمية تتجاوز المتبقي القابل للإرجاع.');
  const net=money(money(row.net*(before+q)/row.quantity)-money(row.net*before/row.quantity));
  const tax=money(money(row.tax*(before+q)/row.quantity)-money(row.tax*before/row.quantity));
  subtotal=money(subtotal+net);taxAmount=money(taxAmount+tax);
  return {itemId:id,itemName:row.itemName,quantity:q,unitPrice:net/q,total:net};
 });
 const totalAmount=money(subtotal+taxAmount);
 const rate=Number(original.exchangeRate||1);
 if(!Number.isFinite(rate)||rate<=0)throw Error('سعر صرف الفاتورة الأصلية غير صالح.');
 const baseSubtotal=money(money((priorNet+subtotal)*rate)-money(priorNet*rate));
 const baseTotalAmount=money(money((priorNet+priorTax+totalAmount)*rate)-money((priorNet+priorTax)*rate));
 const baseTaxAmount=money(baseTotalAmount-baseSubtotal);
 if(items.length&&(totalAmount<=0||baseTotalAmount<=0||baseTaxAmount<0))throw Error('قيمة المرتجع بعد التقريب غير صالحة.');
 return {items,available,subtotal,taxAmount,totalAmount,baseSubtotal,baseTotalAmount,baseTaxAmount};
}
interface Input {
 original:PurchaseInvoice;newReturn:PurchaseReturn;previous:PurchaseReturn[];inventory:InventoryItem[];warehouses:Warehouse[];
 accounts:Account[];accountIds:Map<string,string>;parties:Party[];treasury?:Treasury;currencies:CurrencyInfo[];now:string;
}
export function buildLinkedPurchaseReturn(input:Input):ProposedChange[]{
 const {original,newReturn:r,previous,inventory,warehouses,accounts,accountIds,parties,treasury,currencies,now}=input;
 if(Number(original.paymentVoucherTotalBase||0)>0)throw Error('PURCHASE_RETURN_LINKED_FX_SETTLEMENT_REVIEW_REQUIRED');
 const calc=calculateLinkedPurchaseReturn(original,previous,r.items);
 const {baseTotalAmount,baseSubtotal,baseTaxAmount}=calc;
 if(!r.warehouseId||!r.branchId||!calc.items.length)throw Error('يلزم تحديد الفاتورة والمستودع الأصلي.');
 const type=r.counterpartyType||'supplier',partyId=r.counterpartyId||r.supplierId;
 const ledger=type==='customer'?'1201':type==='employee'?'1104':'2101';
 const changes:ProposedChange[]=[];
 const add=(entity:EntityName,id:string,value:unknown)=>changes.push({entity,id,value:JSON.parse(JSON.stringify(value))});
 add('purchaseReturns',r.id,{...r,...{items:calc.items,subtotal:calc.subtotal,taxAmount:calc.taxAmount,totalAmount:calc.totalAmount,baseTotalAmount}});
 let allocated=0;
 for(const [index,line] of calc.items.entries()){
  const item=inventory.find(i=>i.id===line.itemId);
  if(!item)throw Error('الصنف غير موجود في المخزون.');
  const movement=purchaseWarehouseReceipt(item,r.warehouseId,-line.quantity,warehouses,true);
  const after=qty(item.stockQuantity-line.quantity);
  if(after<0||movement.after<0)throw Error('الكمية غير متوفرة في المستودع الأصلي.');
  const value=index===calc.items.length-1?money(baseSubtotal-allocated):money(line.total*Number(r.exchangeRate||1));
  allocated=money(allocated+value);
  add('inventory',item.id,{...item,...movement.patch,stockQuantity:after,lastMovementDate:r.date});
  add('stockMovements','sm-'+r.id+'-'+item.id,{id:'sm-'+r.id+'-'+item.id,itemId:item.id,itemCode:item.code,itemName:item.name,category:item.category,date:r.date,time:now.slice(11,16),type:'out_return',quantity:line.quantity,balanceBefore:item.stockQuantity,balanceAfter:after,unitPrice:value/line.quantity,totalValue:value,referenceType:'return',referenceNumber:r.returnNumber,reason:'مردودات مشتريات '+r.returnNumber,performedBy:'قسم المشتريات',branchId:r.branchId,warehouseId:r.warehouseId,warehouseName:r.warehouseName,warehouseBalanceBefore:movement.before,warehouseBalanceAfter:movement.after});
 }
 const lines:JournalEntry['lines']=[];
 const post=(code:string,debit:number,credit:number)=>{
  if(!debit&&!credit)return;
  const account=accounts.find(a=>a.code===code);if(!account)throw Error('الحساب المحاسبي غير معرف: '+code);
  lines.push({accountCode:code,accountName:account.name,debit,credit,description:'مردودات مشتريات '+r.returnNumber});
 };
 if(r.settlementType==='credit_balance'){
  post(ledger,baseTotalAmount,0);
  if(type!=='employee'){
   const party=parties.find(p=>p.id===partyId);if(!party)throw Error('الطرف غير موجود.');
   add('parties',party.id,{...party,balance:money(Number(party.balance||0)+baseTotalAmount)});
  }
 }else{
  if(!treasury||treasury.status!=='active')throw Error('حدد خزينة الاسترداد.');
  const currency=r.currency||'ILS',rate=Number(r.exchangeRate||1);
  const balances=nativeBalances(treasury);
  balances[currency]=money(Number(balances[currency]||0)+calc.totalAmount);
  const balance=money(Number(treasury.balance)+baseTotalAmount);
  const tx:TreasuryTransaction={id:'tx-'+r.id,treasuryId:treasury.id,treasuryName:treasury.name,date:r.date,type:'deposit',amount:calc.totalAmount,currency,currencySymbol:r.currencySymbol||currency,exchangeRate:rate,baseCurrency:'ILS',baseAmount:baseTotalAmount,balanceAfter:balance,balanceAfterCurrency:balances[currency],partyName:r.supplierName,description:'استرداد مرتجع '+r.returnNumber,referenceType:'purchase_return',referenceId:r.id,voucherNumber:r.returnNumber};
  add('treasuries',treasury.id,{...treasury,balance,currencyBalances:balances,transactions:[tx,...(treasury.transactions||[])]});
  post(ledgerAccountForTreasury(treasury.type==='cash_box'?'cash':'noncash'),baseTotalAmount,0);
 }
 post(purchaseReturnInventoryLedger(original),0,baseSubtotal);post('2103',0,baseTaxAmount);
 if(money(lines.reduce((n,l)=>n+l.debit-l.credit,0))!==0)throw Error('قيد المرتجع غير متوازن.');
 const journalId='je-'+r.id;
 add('journalEntries',journalId,{id:journalId,entryNumber:'JE-'+r.returnNumber,date:r.date,createdAt:now,description:'مردودات مشتريات '+r.returnNumber,referenceType:'purchase_return',referenceId:r.id,branchId:r.branchId,lines});
 const accountUpdates=new Map<string,Account>();
 for(const line of lines){
  const a=accountUpdates.get(line.accountCode)||accounts.find(a=>a.code===line.accountCode)!;
  accountUpdates.set(a.code,{...a,balance:money(Number(a.balance||0)+(['asset','expense'].includes(a.type)?line.debit-line.credit:line.credit-line.debit))});
 }
 for(const [code,a] of accountUpdates)add('accounts',accountIds.get(code)||code,a);
 validateChanges(changes);return changes;
}
