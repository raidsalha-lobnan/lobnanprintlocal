import {InputError} from './sync-domain.mjs';
import {buildAtomicLinkedSalesReturn,buildLinkedPurchaseReturn,calculateLinkedPurchaseReturn} from './atomic-return-builder.compiled.mjs';
const fail=(code,detail)=>{throw new InputError(code,409,detail);};
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const equal=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const key=(entity,id)=>entity+'\u001f'+id;
export async function buildReturnEffectsFromSnapshot(client,workspace,c){
 const doc=c.value,sale=c.entity==='salesReturns';
 // The workspace lock is held by SyncService. Never accept calculations or
 // balances from a device as authoritative, even if the journal balances.
 const rows=(await client.query("SELECT entity,record_id,version,value FROM sync_records WHERE workspace=$1 AND entity=ANY($2::text[]) AND value IS NOT NULL",[workspace,['invoices','purchases','salesReturns','purchaseReturns','inventory','stockMovements','warehouses','branches','accounts','parties','treasuries','settings','employees']])).rows.filter(r=>r.value&&r.value._deleted!==true);
 const byKey=new Map(rows.map(r=>[key(r.entity,r.record_id),r]));
 const values=e=>rows.filter(r=>r.entity===e).map(r=>r.value);
 const source=byKey.get(key(sale?'invoices':'purchases',sale?doc.invoiceId:doc.purchaseInvoiceId))?.value;
 if(!source||source.deletedAt||String(source.invoiceNumber||'').startsWith('TEMP-'))fail('RETURN_SOURCE_NOT_POSTED');
 const currencies=byKey.get(key('settings','global'))?.value?.currencies||byKey.get(key('settings','workspace-settings'))?.value?.currencies||[];
 const accountIds=new Map(rows.filter(r=>r.entity==='accounts').map(r=>[r.value.code,r.record_id]));
 const branches=values('branches').filter(b=>b.status==='active');
 let expected;
 try{
  if(sale){
   expected=buildAtomicLinkedSalesReturn({original:source,previous:values('salesReturns'),movements:values('stockMovements'),inventory:values('inventory'),warehouses:values('warehouses'),accounts:values('accounts'),accountIds,parties:values('parties'),treasuries:values('treasuries'),currencies,allowedBranchIds:branches.map(b=>b.id),id:c.id,date:doc.date,now:doc.createdAt,items:doc.items,settlementType:doc.settlementType,treasuryAccountCode:doc.treasuryAccountCode,notes:doc.notes}).changes;
  }else{
   const calc=calculateLinkedPurchaseReturn(source,values('purchaseReturns'),doc.items);
   const warehouses=values('warehouses');
   const wh=warehouses.find(w=>w.id===source.warehouseId)||(!source.warehouseId&&warehouses.length===1?warehouses[0]:undefined);
   const branch=branches.find(b=>b.id===wh?.branchId);
   if(!wh||wh.status!=='active'||!branch||source.branchId&&source.branchId!==branch.id||doc.date<source.date)fail('RETURN_WAREHOUSE_INVALID');
   const type=source.counterpartyType||'supplier',partyId=source.counterpartyId||source.supplierId;
   if(!['credit_balance','cash_refund','bank_refund'].includes(doc.settlementType))fail('RETURN_SETTLEMENT_INVALID');
   const treasury=doc.settlementType==='credit_balance'?undefined:values('treasuries').find(t=>t.accountCode===doc.treasuryAccountCode&&t.status==='active');
   if(doc.settlementType!=='credit_balance'&&(!treasury||(doc.settlementType==='cash_refund')!==(treasury.type==='cash_box')||doc.settlementType==='cash_refund'&&treasury.accountCode!=='CASH-1101'))fail('RETURN_TREASURY_INVALID');
   if(type==='employee'&&!values('employees').some(e=>e.id===partyId))fail('RETURN_EMPLOYEE_NOT_FOUND');
   const r={id:c.id,returnNumber:'TEMP-PRN-'+c.id,date:doc.date,createdAt:doc.createdAt,purchaseInvoiceId:source.id,purchaseInvoiceNumber:source.invoiceNumber,supplierId:type==='supplier'?partyId:'',supplierName:source.counterpartyName||source.supplierName,counterpartyType:type,counterpartyId:partyId,employeeId:type==='employee'?partyId:undefined,branchId:branch.id,branchName:branch.name,warehouseId:wh.id,warehouseName:wh.name,currency:source.currency||'ILS',currencySymbol:source.currencySymbol||'₪',exchangeRate:source.exchangeRate||1,items:calc.items,subtotal:calc.subtotal,taxRate:source.taxRate,taxAmount:calc.taxAmount,totalAmount:calc.totalAmount,baseTotalAmount:calc.baseTotalAmount,settlementType:doc.settlementType,treasuryAccountCode:treasury?.accountCode,notes:doc.notes,postingVersion:2};
   expected=buildLinkedPurchaseReturn({original:source,newReturn:r,previous:values('purchaseReturns'),inventory:values('inventory'),warehouses,accounts:values('accounts'),accountIds,parties:values('parties'),treasury,currencies,now:doc.createdAt});
  }
 }catch(e){fail('RETURN_RECALCULATION_FAILED',{reason:String(e.message||e)});}
 return {expected,byKey};
}
export async function validateAtomicReturnFromSnapshot(client,workspace,command){
 const docs=command.changes.filter(c=>['salesReturns','purchaseReturns'].includes(c.entity)&&c.expectedVersion===0&&c.value?.postingVersion===2);
 if(!docs.length)return;
 if(docs.length!==1)fail('RETURN_SINGLE_DOCUMENT_REQUIRED');
 const {expected,byKey}=await buildReturnEffectsFromSnapshot(client,workspace,docs[0]);
 if(expected.length!==command.changes.length)fail('RETURN_UNEXPECTED_EFFECT_COUNT');
 for(const effect of expected){
  const actual=command.changes.find(x=>x.entity===effect.entity&&x.id===effect.id);
  const version=Number(byKey.get(key(effect.entity,effect.id))?.version||0);
  if(!actual||actual.expectedVersion!==version||!equal(actual.value,effect.value))fail('RETURN_EFFECT_MISMATCH',{entity:effect.entity,id:effect.id});
 }
}
