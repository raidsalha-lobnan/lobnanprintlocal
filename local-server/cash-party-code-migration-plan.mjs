import {CASH_CUSTOMER_CODE,CASH_SUPPLIER_ID,CASH_SUPPLIER_CODE} from './permanent-cash-parties.mjs';
const normalize=v=>String(v||'').trim().toUpperCase();
const cashOk=r=>r&&r.value?.id===r.record_id&&r.value?.type==='supplier'&&
  r.value?.name==='مورد نقدي'&&!r.value?.isSubCustomer&&!r.value?.parentPartyId&&
  !r.value?._deleted&&Number(r.value?.balance)===0&&Number(r.value?.openingBalance||0)===0;
export function planCashSupplierSerialMigration(rows){
 if(!Array.isArray(rows))throw Error('CASH_SERIAL_MIGRATION_ROWS_REQUIRED');
 const codeOwners=code=>rows.filter(r=>normalize(r.value?.code)===code);
 const cash=rows.find(r=>r.record_id===CASH_SUPPLIER_ID);
 const customer=codeOwners(CASH_CUSTOMER_CODE);
 if(customer.length!==1||customer[0].value?.type!=='customer'||customer[0].value?.isSubCustomer)
  throw Error('CASH_CUSTOMER_REVIEW_REQUIRED');
 if(!cashOk(cash))throw Error('CASH_SUPPLIER_REVIEW_REQUIRED');
 const first=codeOwners(CASH_SUPPLIER_CODE),second=codeOwners('SUPP-0002');
 if(first.length!==1||second.length>1)throw Error('SUPPLIER_1_2_DUPLICATE_OR_MISSING');
 if(first[0].record_id===CASH_SUPPLIER_ID){
  if(second[0]?.record_id===CASH_SUPPLIER_ID)throw Error('SUPPLIER_SERIAL_DUPLICATED');
  return {alreadyApplied:true,changes:[],customerId:customer[0].record_id};
 }
 if(second[0].record_id!==CASH_SUPPLIER_ID)
  throw Error('LEGACY_CASH_SUPPLIER_NOT_NUMBER_2');
 if(!['supplier','both'].includes(first[0].value?.type)||first[0].value?.isSubCustomer||
    first[0].value?._deleted||first[0].value?.id!==first[0].record_id)
  throw Error('ORIGINAL_SUPPLIER_REVIEW_REQUIRED');
 return {alreadyApplied:false,customerId:customer[0].record_id,changes:[
  {id:first[0].record_id,from:CASH_SUPPLIER_CODE,to:'SUPP-0002',row:first[0]},
  {id:CASH_SUPPLIER_ID,from:'SUPP-0002',to:CASH_SUPPLIER_CODE,row:cash}
 ]};
}
