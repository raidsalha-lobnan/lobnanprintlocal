import {nativeBalances} from '../utils/treasuryCurrencyBook';
import {INVENTORY_LEDGER} from '../utils/inventoryLedger';
import type {Account,CurrencyInfo,InventoryItem,JournalEntry,Party,PaymentVoucher,PurchaseInvoice,Treasury,TreasuryTransaction} from '../types';
import type {EntityName,ProposedChange} from './types';
import {validateChanges} from './types';
import {ledgerAccountForTreasury} from '../utils/treasuryCodes';
import type {Warehouse} from '../types/companyBranchUser';
import {purchaseWarehouseReceipt} from './purchaseWarehouseReceipt';

export interface PurchasePostingInput {
 newPur:PurchaseInvoice;
 groupedItems:Map<string,{quantity:number;netCost:number}>;
 stockValuesBase:Map<string,number>;
 inventory:InventoryItem[];
 parties:Party[];
 accounts:Account[];
 accountIds:Map<string,string>;
 currencies:CurrencyInfo[];
 verifiedPayments:Array<{kind:'cash'|'bank';amount:number;rate:number;currency:string;treasuryCode:string;base:number;treasury:Treasury}>;
 baseTotalAmount:number;
 baseSubtotal:number;
 baseTaxAmount:number;
 unpaidBase:number;
 now:string;
 warehouses?:Warehouse[];
}
export function buildPurchasePostingChanges(input:PurchasePostingInput):ProposedChange[]{
 const {newPur,groupedItems,stockValuesBase,inventory,parties,accounts,accountIds,currencies,verifiedPayments,baseTotalAmount,baseSubtotal,baseTaxAmount,unpaidBase,now}=input;
 const {id,invoiceNumber}=newPur;
 const counterpartyType=newPur.counterpartyType||'supplier';
 const counterpartyId=newPur.counterpartyId||newPur.supplierId;
 const counterpartyLedger=counterpartyType==='customer'?'1201':counterpartyType==='employee'?'1104':'2101';
    // One durable command for the entire purchase, not independent optimistic writes.
    if(baseTotalAmount<=0)throw Error('إجمالي فاتورة المشتريات يجب أن يكون أكبر من صفر.');
    const changes:ProposedChange[]=[];
    const add=(entity:EntityName,id:string,value:unknown)=>{
      changes.push({entity,id,value:JSON.parse(JSON.stringify(value))});
    };
    add('purchases',id,{...newPur,inventoryLedgerAccountCode:INVENTORY_LEDGER});
    const money=(n:number)=>{if(!Number.isFinite(n))throw Error('INVALID_PURCHASE_AMOUNT');return Number(n.toFixed(2));};
    const createdAt=now;
    for(const [itemId,match] of groupedItems){
      const item=inventory.find(i=>i.id===itemId)!;
      const oldQty=Number(item.stockQuantity);
      if(!Number.isFinite(oldQty))throw Error('رصيد الصنف غير صالح.');
      const totalValue=stockValuesBase.get(itemId)||0;
      const unitPrice=Number((totalValue/match.quantity).toFixed(6));
      const newQty=Number((oldQty+match.quantity).toFixed(6));
      const warehouseReceipt=newPur.warehouseId?purchaseWarehouseReceipt(item,newPur.warehouseId,match.quantity,input.warehouses||[]):null;
      add('inventory',itemId,{...item,...warehouseReceipt?.patch,stockQuantity:newQty,purchasePrice:unitPrice,lastMovementDate:newPur.date});
      const moveId='sm-'+id+'-'+itemId;
      add('stockMovements',moveId,{
        id:moveId,itemId,itemCode:item.code,itemName:item.name,category:item.category,
        date:newPur.date,time:createdAt.slice(11,16),type:'in_purchase',
        quantity:match.quantity,balanceBefore:oldQty,balanceAfter:newQty,unitPrice,totalValue,
        branchId:newPur.branchId,warehouseId:newPur.warehouseId,warehouseName:newPur.warehouseName,
        ...(warehouseReceipt?{warehouseBalanceBefore:warehouseReceipt.before,warehouseBalanceAfter:warehouseReceipt.after}:{}),
        referenceType:'purchase',referenceNumber:invoiceNumber,referenceId:id,sourcePurchaseId:id,
        reason:'توريد مشتريات من '+newPur.supplierName,performedBy:'قسم المشتريات'
      });
    }
    const journalLines:JournalEntry['lines']=[];
    const post=(code:string,debit:number,credit:number,description:string)=>{
      if(!debit&&!credit)return;
      const account=accounts.find(a=>a.code===code);
      if(!account)throw Error('الحساب المحاسبي غير معرّف: '+code);
      journalLines.push({accountCode:code,accountName:account.name,debit,credit,description});
    };
    post(INVENTORY_LEDGER,baseSubtotal,0,'شراء خامات ومستلزمات');
    post('2103',baseTaxAmount,0,'ضريبة مدخلات مشتريات');
    for(const leg of verifiedPayments){
      const t=leg.treasury;
      const code=ledgerAccountForTreasury(leg.kind==='cash'?'cash':'noncash');
      post(code,0,leg.base,'سداد فاتورة مشتريات '+invoiceNumber);
      const held=nativeBalances(t);
      const oldBalance=Number(held[leg.currency]??0);
      if(!Number.isFinite(oldBalance))throw Error('رصيد الخزينة غير صالح.');
      if(leg.currency!=='ILS'&&oldBalance<leg.amount)throw Error('FX_INSUFFICIENT_NATIVE_BALANCE');
      const newBalance=money(oldBalance-leg.amount);
      const balances={...held,[leg.currency]:newBalance};
      const baseBalance=money(Number(t.balance)-leg.base);
      const txId='tx-'+id+'-'+leg.kind;
      const voucherId='vch-'+id+'-'+leg.kind;
      const voucherNumber='PAY-'+invoiceNumber+'-'+(leg.kind==='cash'?'C':'B');
      const description='سداد مشتريات '+invoiceNumber+(newPur.paymentReceiptNote?' — '+newPur.paymentReceiptNote:'');
      const tx:TreasuryTransaction={id:txId,treasuryId:t.id,treasuryName:t.name,date:newPur.date,
        type:'withdrawal',amount:leg.amount,currency:leg.currency,
        currencySymbol:currencies.find(c=>c.code===leg.currency)?.symbol||leg.currency,
        exchangeRate:leg.rate,baseCurrency:'ILS',baseAmount:-leg.base,balanceAfter:baseBalance,
        balanceAfterCurrency:newBalance,partyName:newPur.supplierName,voucherNumber,
        description,referenceType:'purchase',referenceId:id};
      add('treasuries',t.id,{...t,balance:baseBalance,currencyBalances:balances,transactions:[tx,...(t.transactions||[])]});
      const voucher:PaymentVoucher={id:voucherId,voucherNumber,type:'payment',date:newPur.date,
        partyId:counterpartyId,partyName:newPur.supplierName,partyType:counterpartyType,employeeId:counterpartyType==='employee'?counterpartyId:undefined,amount:leg.amount,
        paymentMethod:leg.kind==='cash'?'cash':'bank_transfer',accountCode:counterpartyLedger,
        treasuryAccountCode:leg.treasuryCode,currency:leg.currency,exchangeRate:leg.rate,currencySymbol:currencies.find(c=>c.code===leg.currency)?.symbol||leg.currency,baseAmount:leg.base,
        relatedDocType:'purchase',relatedDocId:id,description};
      add('vouchers',voucherId,{...voucher,branchId:newPur.branchId});
    }
    if(unpaidBase>0){
      post(counterpartyLedger,0,unpaidBase,'مستحق للطرف '+newPur.supplierName);
      if(counterpartyType!=='employee'){
        const party=parties.find(p=>p.id===counterpartyId);
        if(!party)throw Error('PURCHASE_COUNTERPARTY_NOT_FOUND');
        add('parties',party.id,{...party,balance:money(Number(party.balance||0)-unpaidBase)});
      }
    }
    const debit=money(journalLines.reduce((n,l)=>n+l.debit,0));
    const credit=money(journalLines.reduce((n,l)=>n+l.credit,0));
    if(debit<=0||debit!==credit||journalLines.length<2)throw Error('قيد المشتريات غير متوازن.');
    const journalId='je-'+id;
    add('journalEntries',journalId,{id:journalId,entryNumber:'JE-'+invoiceNumber,date:newPur.date,
      description:'فاتورة مشتريات '+invoiceNumber+' من '+newPur.supplierName,
      referenceType:'purchase',referenceId:id,createdAt,branchId:newPur.branchId,lines:journalLines});
    const updatedAccounts=new Map<string,Account>();
    for(const line of journalLines){
      const original=accounts.find(a=>a.code===line.accountCode)!;
      const current=updatedAccounts.get(original.code)||original;
      const delta=['asset','expense'].includes(current.type)?line.debit-line.credit:line.credit-line.debit;
      updatedAccounts.set(current.code,{...current,balance:money(Number(current.balance||0)+delta)});
    }
    for(const [accountId,account] of updatedAccounts)add('accounts',accountIds.get(accountId)||accountId,account);
    validateChanges(changes);
    return changes;
}
