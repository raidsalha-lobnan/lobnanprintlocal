import {InputError} from './sync-domain.mjs';
const fail=(code)=>{throw new InputError(code,409)};
const precision=1000000;
const qty=(n)=>{
 if(typeof n!=='number'||!Number.isFinite(n)||Math.abs(n)>1e9||
    !Number.isSafeInteger(Math.round(n*precision))||
    Math.abs(n*precision-Math.round(n*precision))>0.00001)
   fail('INITIAL_POSTING_WAREHOUSE_QUANTITY_INVALID');
 return Math.round(n*precision);
};
const object=(o)=>o&&typeof o==='object'&&!Array.isArray(o);
const assertDirectory=warehouses=>{
 if(!Array.isArray(warehouses)||warehouses.length<2||warehouses.length>80)
   fail('INITIAL_POSTING_WAREHOUSE_DIRECTORY_INVALID');
 const ids=new Set(),names=new Set();
 for(const w of warehouses){
  if(!w?.id||!w.name||ids.has(w.id)||names.has(w.name)||
     String(w.id).trim()!==w.id||String(w.name).trim()!==w.name)
    fail('INITIAL_POSTING_WAREHOUSE_DIRECTORY_AMBIGUOUS');
  ids.add(w.id);names.add(w.name);
 }
};
export function resolveInitialSaleWarehouse(invoice,warehouses){
 assertDirectory(warehouses);
 const id=invoice?.warehouseId;
 const name=String(invoice?.warehouse||'').trim();
 if(!id&&!name)fail('INITIAL_POSTING_WAREHOUSE_NOT_SELECTED');
 const matches=warehouses.filter(w=>id?w.id===id:w.name===name);
 if(matches.length!==1)fail('INITIAL_POSTING_WAREHOUSE_MISSING_OR_AMBIGUOUS');
 const selected=matches[0];
 if(name&&name!==selected.name)fail('INITIAL_POSTING_WAREHOUSE_ID_NAME_MISMATCH');
 if(!invoice.branchId||!selected.branchId||
    invoice.branchId!==selected.branchId)
   fail('INITIAL_POSTING_WAREHOUSE_BRANCH_MISMATCH');
 if(selected.status&&selected.status!=='active')
   fail('INITIAL_POSTING_WAREHOUSE_INACTIVE');
 return selected;
}
const verifyMap=(map,keys)=>{
 if(!object(map))return null;
 const actual=Object.keys(map);
 if(actual.length!==keys.length || actual.some(k=>!keys.includes(k)))
   fail('INITIAL_POSTING_WAREHOUSE_MAP_INCOMPLETE');
 const cents=Object.fromEntries(keys.map(k=>[k,qty(map[k])]));
 return cents;
};
/**
 * Stock under multiple registered warehouses requires one exact, complete,
 * PostgreSQL-confirmed per-warehouse partition. The aggregate alone is not
 * evidence of where goods were stored. No implicit first-warehouse fallback.
 *
 * The same pure verifier runs once before bundling and again inside the
 * SQL workspace lock before each effect is written. It accepts negative
 * authorized stock (existing policy) but never guesses missing map keys.
 */
export function planInitialSaleWarehouseStock(invoice,warehouses,item,quantity){
 const selected=resolveInitialSaleWarehouse(invoice,warehouses);
 if(!item||typeof item!=='object')fail('INITIAL_POSTING_STOCK_NOT_FOUND');
 const debit=qty(quantity),oldTotal=qty(item.stockQuantity);
 if(debit<=0)fail('INITIAL_POSTING_WAREHOUSE_QTY_REQUIRED');
 const ids=warehouses.map(w=>w.id),names=warehouses.map(w=>w.name);
 const registered=verifyMap(item.warehouseStock,ids);
 const legacy=verifyMap(item.warehouseStocks,names);
 if(!registered&&!legacy)fail('INITIAL_POSTING_WAREHOUSE_STOCK_NOT_PROVEN');
 const total=values=>Object.values(values).reduce((a,b)=>a+b,0);
 if(registered&&total(registered)!==oldTotal ||
    legacy&&total(legacy)!==oldTotal)
   fail('INITIAL_POSTING_WAREHOUSE_AGGREGATE_MISMATCH');
 if(registered&&legacy&&warehouses.some(w=>registered[w.id]!==legacy[w.name]))
   fail('INITIAL_POSTING_WAREHOUSE_CACHE_DISAGREEMENT');
 const base=registered||Object.fromEntries(warehouses.map(w=>[w.id,legacy[w.name]]));
 const before=base[selected.id],after=before-debit,nextTotal=oldTotal-debit;
 if(!Number.isSafeInteger(after)||!Number.isSafeInteger(nextTotal))
   fail('INITIAL_POSTING_WAREHOUSE_QUANTITY_OVERFLOW');
 const nextById={...base,[selected.id]:after};
 const nextByName=Object.fromEntries(warehouses.map(w=>[w.name,nextById[w.id]]));
 if(total(nextById)!==nextTotal)fail('INITIAL_POSTING_WAREHOUSE_TOTAL_NOT_CONSERVED');
 const out=minor=>minor/precision;
 return {
  warehouseId:selected.id,warehouseName:selected.name,
  warehouseBalanceBefore:out(before),
  warehouseBalanceAfter:out(after),
  stockQuantity:out(nextTotal),
  warehouseStock:Object.fromEntries(Object.entries(nextById).map(([k,v])=>[k,out(v)])),
  warehouseStocks:Object.fromEntries(Object.entries(nextByName).map(([k,v])=>[k,out(v)]))
 };
}
