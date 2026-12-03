/** One inventory control account for all new receipts/issues in the registered warehouse.
 * The old ledger remains available for returns against un-reclassified legacy receipts.
 * Do not infer a migration or rewrite historical postings from an item category. */
export const INVENTORY_LEDGER='1301' as const;
export const LEGACY_PURCHASE_LEDGER='1302' as const;
export function purchaseReturnInventoryLedger(original:{inventoryLedgerAccountCode?:'1301'|'1302'}){
 const code=original.inventoryLedgerAccountCode??LEGACY_PURCHASE_LEDGER;
 if(code!==INVENTORY_LEDGER&&code!==LEGACY_PURCHASE_LEDGER)throw Error('PURCHASE_INVENTORY_LEDGER_UNKNOWN');
 return code;
}
