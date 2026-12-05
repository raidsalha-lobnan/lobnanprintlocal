// Compatibility entrypoint: provision BOTH built-in cash identities atomically.
// Never allocate an arbitrary next supplier number to the permanent supplier.
import {ensurePermanentCashParties,CASH_SUPPLIER_ID} from './permanent-cash-parties.mjs';
export async function ensureCashSupplier(service,workspace){
 const result=await ensurePermanentCashParties(service,workspace);
 return {created:result.createdSupplier,code:result.supplierCode,id:CASH_SUPPLIER_ID,
   customerId:result.customerId,migrationRequired:result.migrationRequired};
}
