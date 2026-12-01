import type {InventoryItem} from '../types';
import type {Warehouse} from '../types/companyBranchUser';

type StockItem=InventoryItem&{warehouseStocks?:Record<string,number>};
const qty=(n:number)=>{if(!Number.isFinite(n))throw Error('INVALID_WAREHOUSE_QUANTITY');return Number(n.toFixed(6));};
const same=(a:number,b:number)=>Math.abs(a-b)<0.000001;
export function purchaseWarehouseReceipt(item:StockItem,warehouseId:string,quantity:number,warehouses:readonly Warehouse[],allowWithdrawal=false){
 const warehouse=warehouses.find(w=>w.id===warehouseId&&w.status==='active');
 if(!warehouse||!Number.isFinite(quantity)||quantity===0||(!allowWithdrawal&&quantity<0))throw Error('INVALID_PURCHASE_WAREHOUSE');
 const oldTotal=qty(Number(item.stockQuantity));
 const registered=new Map(warehouses.map(w=>[w.id,w]));
 const stock={...(item.warehouseStock||{})};
 const legacy={...(item.warehouseStocks||{})};
 const keys=Object.keys(stock);
 if(keys.some(id=>!registered.has(id)))throw Error('راجع أرصدة المستودعات القديمة قبل التوريد لهذا الصنف.');
 const sum=Object.values(stock).reduce((a,b)=>a+qty(Number(b)),0);
 if(!keys.length){
  if(warehouses.length===1)stock[warehouseId]=oldTotal;
  else if(!same(oldTotal,0)){
   // Existing positive or negative stock without a verified allocation must not be guessed.
   throw Error('رصيد الصنف غير موزع على المستودعات. اعتمد توزيع الرصيد السابق أولًا.');
  }
 }else if(!same(sum,oldTotal)){
  if(warehouses.length===1&&keys[0]===warehouseId)stock[warehouseId]=oldTotal;
  else throw Error('رصيد الصنف الإجمالي لا يطابق مجموع أرصدة المستودعات.');
 }
 const before=qty(Number(stock[warehouseId]??0));
 const after=qty(before+quantity);
 if(allowWithdrawal&&after<0)throw Error("الكمية غير متوفرة في المستودع الأصلي.");
 stock[warehouseId]=after;
 const patch:Partial<StockItem>={warehouseStock:stock};
 const legacyKeys=Object.keys(legacy);
 if(legacyKeys.length){
  const names=new Map<string,string>();
  for(const w of warehouses){
   if(names.has(w.name))throw Error('أسماء المستودعات مكررة؛ راجع التوزيع القديم.');
   names.set(w.name,w.id);
  }
  const aliases=warehouses.length===1&&['المخزن الرئيسي','المستودع الرئيسي'].includes(warehouse.name)&&legacyKeys.every(k=>['المخزن الرئيسي','المستودع الرئيسي'].includes(k));
  if(!aliases&&legacyKeys.some(k=>!names.has(k)))throw Error('توجد أسماء مستودعات قديمة غير معرّفة.');
  if(aliases){
   // Preserve known aliases until the central single-warehouse normalizer reconciles them.
   patch.warehouseStocks=Object.fromEntries([...new Set([...legacyKeys,warehouse.name])].map(k=>[k,after]));
  }else{
   if(warehouses.length>1&&legacyKeys.some(k=>!same(qty(Number(legacy[k])),k===warehouse.name?before:qty(Number(stock[names.get(k)!]??0)))))
    throw Error('توزيع المخزون القديم غير متطابق مع سجل المستودعات.');
   patch.warehouseStocks={...legacy,[warehouse.name]:after};
  }
 }
 return {before,after,patch};
}
