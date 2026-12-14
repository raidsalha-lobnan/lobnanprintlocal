import type {InventoryItem,Invoice,Party} from '../types';
import type {MultiItemDraftInvoice} from './liveSheetService';
import {isCashCustomerParty} from '../utils/partyUtils';

type PriceQuote={price:number;isSpecialPrice:boolean};
export type ResolveDraftCustomerPrice=(
  item:InventoryItem,customerId?:string,
  tier?:'price1'|'price2'|'price3'|'retail'|'wholesale'|'special'
)=>PriceQuote;

/** Mirrors the sales POS price priority: registered customer special price,
 * optionally last non-zero sale price, then the chosen selling-price tier.
 * A supplier or employee is never passed as a sales customer ID. */
export function resolveExcelDraftCashierPrice(
  item:InventoryItem,
  draft:Pick<MultiItemDraftInvoice,
    'counterpartyType'|'customerId'|'pricingTier'|'useLastCustomerPrice'>,
  resolvePrice:ResolveDraftCustomerPrice,
  parties:ReadonlyArray<Party>,
  invoices:ReadonlyArray<Invoice>
):PriceQuote{
  const type=draft.counterpartyType||'customer';
  const customerId=type==='customer'?draft.customerId:undefined;
  const party=parties.find(p=>p.id===customerId&&
    (p.type==='customer'||p.type==='both'));
  const cash=customerId&&isCashCustomerParty(party||customerId);
  const quote=resolvePrice(item,cash?undefined:party?.id,
    draft.pricingTier||'price1');
  if(quote.isSpecialPrice||!draft.useLastCustomerPrice||!party||cash)
    return quote;
  const key=party.name.trim().toLowerCase();
  // Invoices are ordered newest-first in the same accounting source as POS.
  for(const invoice of invoices){
    if(['deleted','cancelled'].includes(String(invoice.status)))continue;
    const same=(invoice.customerId===party.id||
      invoice.counterpartyId===party.id||
      invoice.customerName?.trim().toLowerCase()===key);
    if(!same)continue;
    const line=invoice.items?.find(row=>
      row.itemId===item.id||('inventoryItemId' in row&&row.inventoryItemId===item.id));
    if(line&&Number.isFinite(line.unitPrice)&&line.unitPrice>0)
      return {price:line.unitPrice,isSpecialPrice:false};
  }
  return quote;
}
